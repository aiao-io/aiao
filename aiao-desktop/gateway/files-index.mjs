import { createHash, randomUUID } from 'node:crypto';
import { constants, watch } from 'node:fs';
import { link, lstat, mkdir, open, opendir, realpath, rename, rm, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { sensitiveFileName } from './workspace-path.mjs';

/** 远程文件（ADESK-US-219）：单次读取的上限，与回显通道的 64 KiB 口径一致。 */
export const FILES_READ_LIMIT = 64 * 1024;

/** 单个上传文件的上限，与桌面导入、复制到本地的 256 MiB 一致。 */
export const FILES_UPLOAD_LIMIT = 256 * 1024 * 1024;

/** 上传时按摘要找同内容文件最多核对的候选数（同大小的文件才算候选），免得一次上传把整个授权目录都算一遍摘要。 */
const DEDUPE_CANDIDATES = 32;
const HASH = /^[\da-f]{64}$/u;

const PROTECTED = new Set(['.git', '.ssh', '.aws', '.gnupg', '.docker', '.kube', '.azure', '.gcloud', '.netrc']);
const device = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu;
const COPY_CHUNK = 256 * 1024;
const TEMPORARY = '.aiao-copy-';

const unsafeCharacter = char =>
  char === '/' || char === '\\' || char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f;

/** 浏览范围里的名字：受保护目录、敏感名、设备名、控制字符与路径分隔符一律不出现。 */
export function browsableName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 255 &&
    name !== '.' &&
    name !== '..' &&
    ![...name].some(unsafeCharacter) &&
    !PROTECTED.has(name.toLowerCase()) &&
    !name.startsWith(TEMPORARY) &&
    !sensitiveFileName(name) &&
    !device.test(name)
  );
}

/** 同名时在扩展名前追加序号，大小写不敏感判重，与桌面 Finder 的 `uniqueName` 同口径。 */
export function uniqueCopyName(existing, name) {
  const taken = new Set(existing.map(item => item.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let index = 2;
  while (taken.has(`${stem} ${index}${extension}`.toLowerCase())) index++;
  return `${stem} ${index}${extension}`;
}

function failure(code) {
  return Object.assign(new Error(`Remote files request failed: ${code}`), { code });
}

/** 操作者授权的目录：必须是已存在的绝对目录，按真实路径去重，只把目录名告诉桌面。 */
export async function filesRoots(paths) {
  if (!paths.length) throw new Error('Authorize at least one directory for remote files.');
  const roots = [];
  for (const path of paths) {
    if (!isAbsolute(path)) throw new Error('Remote file roots must be absolute paths.');
    const real = await realpath(path);
    if (!(await lstat(real)).isDirectory()) throw new Error('Remote file roots must be directories.');
    if (!roots.some(root => root.path === real))
      roots.push({ id: `r${roots.length}`, path: real, name: basename(real) });
  }
  return roots;
}

const versionOf = info => `${info.size}:${Math.round(info.mtimeMs)}`;

function describe(root, path, info) {
  const entry = { root, path };
  if (info.isSymbolicLink()) return { ...entry, kind: 'link' };
  if (info.isDirectory()) return { ...entry, kind: 'directory' };
  if (!info.isFile()) return { ...entry, kind: 'other' };
  return {
    ...entry,
    kind: 'file',
    size: info.size,
    mtime: Math.round(info.mtimeMs),
    version: versionOf(info),
    ...(info.nlink !== 1 && { linked: true })
  };
}

const same = (a, b) =>
  a.kind === b.kind && a.version === b.version && Boolean(a.linked) === Boolean(b.linked) && a.size === b.size;

/**
 * 授权目录的索引快照与单调游标（D-35：网关协议 + 本地 RxDB，不在网关运行 RxDB）。
 * 每个条目带最后一次变化的 `rev`，删除留墓碑；游标 = 进程纪元 + rev，换了进程或墓碑已被清理时要求整份重来。
 */
export async function filesIndex(
  roots,
  { maxEntries = 20_000, retainRemovals = 5_000, debounceMs = 250, pollMs = 10_000 } = {}
) {
  const epoch = randomUUID().slice(0, 8);
  const entries = new Map();
  const removals = new Map();
  const hashes = new Map();
  const listeners = new Set();
  let revision = 0;
  let floor = 0;
  let truncated = false;
  let scanning;
  let watchers = [];
  let timer;
  let poll;
  let announced = 0;
  const keyOf = (root, path) => `${root}\u0000${path}`;
  const rootOf = id => roots.find(root => root.id === id);

  async function walk() {
    const found = new Map();
    let cut = false;
    for (const root of roots) {
      const pending = [''];
      while (pending.length && !cut) {
        const relative = pending.shift();
        let directory;
        try {
          directory = await opendir(join(root.path, relative));
        } catch {
          continue;
        }
        const names = [];
        for await (const item of directory) if (browsableName(item.name)) names.push(item.name);
        names.sort();
        for (const name of names) {
          if (found.size >= maxEntries) {
            cut = true;
            break;
          }
          const path = relative ? `${relative}/${name}` : name;
          const info = await lstat(join(root.path, path)).catch(() => null);
          if (!info) continue;
          const entry = describe(root.id, path, info);
          found.set(keyOf(root.id, path), entry);
          if (entry.kind === 'directory') pending.push(path);
        }
      }
    }
    return { found, cut };
  }

  function prune() {
    while (removals.size > retainRemovals) {
      const [key, removed] = removals.entries().next().value;
      removals.delete(key);
      floor = Math.max(floor, removed.rev);
    }
  }

  async function scan() {
    const { found, cut } = await walk();
    let changed = false;
    for (const [key, entry] of found) {
      const previous = entries.get(key);
      if (previous && same(previous, entry)) continue;
      entries.set(key, { ...entry, rev: ++revision });
      removals.delete(key);
      changed = true;
    }
    for (const [key, entry] of entries) {
      if (found.has(key)) continue;
      entries.delete(key);
      hashes.delete(key);
      removals.set(key, { root: entry.root, path: entry.path, rev: ++revision });
      changed = true;
    }
    truncated = cut;
    prune();
    return changed;
  }

  function refresh() {
    scanning ??= scan().finally(() => {
      scanning = undefined;
    });
    return scanning;
  }

  const cursorOf = rev => `${epoch}:${rev}`;

  function sinceRev(cursor) {
    const match = typeof cursor === 'string' ? /^([\da-f]{8}):(\d+)$/u.exec(cursor) : null;
    if (!match || match[1] !== epoch) return null;
    const rev = Number(match[2]);
    return rev > revision || rev < floor ? null : rev;
  }

  /** 给出 `since` 之后的变化，最多 `limit` 条；`reset` 表示桌面要先清掉这个网关的旧索引。 */
  async function changes(since, limit = 500) {
    await refresh();
    const from = sinceRev(since);
    const reset = from === null;
    const start = reset ? 0 : from;
    const updates = [...entries.values()].filter(entry => entry.rev > start);
    const gone = reset ? [] : [...removals.values()].filter(entry => entry.rev > start);
    const ordered = [...updates, ...gone].sort((a, b) => a.rev - b.rev);
    const page = ordered.slice(0, Math.max(1, limit));
    const more = ordered.length > page.length;
    const upto = more ? page.at(-1).rev : revision;
    return {
      cursor: cursorOf(upto),
      reset,
      more,
      truncated,
      roots: roots.map(({ id, name }) => ({ id, name })),
      upserts: page.filter(entry => entry.kind),
      removals: page.filter(entry => !entry.kind).map(({ root, path }) => ({ root, path }))
    };
  }

  /** 逐段校验相对路径：不得越界、不得经过受保护或敏感的名字，每一段都不能是链接。 */
  async function resolve(rootId, path) {
    const root = rootOf(rootId);
    if (!root || typeof path !== 'string' || !path || path.length > 4096) throw failure('refused');
    const parts = path.split('/');
    if (!parts.every(browsableName)) throw failure('refused');
    let current = root.path;
    for (const [position, part] of parts.entries()) {
      current = join(current, part);
      const info = await lstat(current).catch(error => {
        if (error.code === 'ENOENT') throw failure('missing');
        throw failure('unavailable');
      });
      if (info.isSymbolicLink()) throw failure('refused');
      if (position < parts.length - 1 && !info.isDirectory()) throw failure('refused');
    }
    return current;
  }

  async function openFile(rootId, path, version) {
    const absolute = await resolve(rootId, path);
    let handle;
    try {
      handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
      throw failure(error.code === 'ENOENT' ? 'missing' : 'refused');
    }
    const info = await handle.stat();
    const real = await realpath(absolute).catch(() => '');
    const root = rootOf(rootId).path;
    if (!info.isFile() || info.nlink !== 1 || !real.startsWith(root + sep)) {
      await handle.close();
      throw failure('refused');
    }
    if (version !== undefined && versionOf(info) !== version) {
      await handle.close();
      throw failure('conflict');
    }
    return { handle, info };
  }

  async function read(rootId, path, version, offset = 0, length = FILES_READ_LIMIT) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1)
      throw failure('refused');
    if (length > FILES_READ_LIMIT) throw failure('too_large');
    const { handle, info } = await openFile(rootId, path, version);
    try {
      const buffer = Buffer.alloc(Math.min(length, Math.max(0, info.size - offset)));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      return { bytes: buffer.subarray(0, bytesRead), eof: offset + bytesRead >= info.size, size: info.size };
    } finally {
      await handle.close();
    }
  }

  async function digest(handle) {
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({ autoClose: false, highWaterMark: COPY_CHUNK }))
      hash.update(chunk);
    return hash.digest('hex');
  }

  async function stat(rootId, path) {
    const { handle, info } = await openFile(rootId, path);
    try {
      const version = versionOf(info);
      const key = keyOf(rootId, path);
      let hash = hashes.get(key)?.version === version ? hashes.get(key).hash : undefined;
      if (!hash) {
        hash = await digest(handle);
        hashes.set(key, { version, hash });
      }
      return { root: rootId, path, kind: 'file', size: info.size, mtime: Math.round(info.mtimeMs), version, hash };
    } finally {
      await handle.close();
    }
  }

  async function namesIn(directory) {
    const names = [];
    for await (const item of await opendir(directory)) names.push(item.name);
    return names;
  }

  /** 在同一授权目录内复制：先写临时文件，再用硬链接占住不重名的目标名，绝不覆盖已有文件。 */
  /** 复制的目标目录：空串表示授权目录本身；不存在、越界或不是目录都拒绝。 */
  async function directory(rootId, destination) {
    if (typeof destination !== 'string') throw failure('refused');
    const target = destination === '' ? rootOf(rootId)?.path : await resolve(rootId, destination);
    if (!target || !(await lstat(target)).isDirectory()) throw failure('refused');
    return target;
  }

  async function copy(rootId, path, version, destination, { signal, progress } = {}) {
    const target = await directory(rootId, destination);
    const { handle, info } = await openFile(rootId, path, version);
    const name = path.split('/').at(-1);
    const temporary = join(target, `${TEMPORARY}${randomUUID()}`);
    try {
      const output = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
      try {
        let done = 0;
        const buffer = Buffer.alloc(COPY_CHUNK);
        for (;;) {
          if (signal?.aborted) throw failure('cancelled');
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, done);
          if (!bytesRead) break;
          await output.write(buffer, 0, bytesRead);
          done += bytesRead;
          progress?.({ done, total: info.size });
        }
        await output.chmod(info.mode & 0o777);
        await output.sync();
      } finally {
        await output.close();
      }
      if (signal?.aborted) throw failure('cancelled');
      for (let attempt = 0; attempt < 5; attempt++) {
        const chosen = uniqueCopyName(await namesIn(target), name);
        try {
          await link(temporary, join(target, chosen));
          const relative = destination === '' ? chosen : `${destination}/${chosen}`;
          void refresh();
          return { root: rootId, path: relative };
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        }
      }
      throw failure('conflict');
    } finally {
      await handle.close();
      await unlink(temporary).catch(() => undefined);
    }
  }

  const relativeOf = (parent, name) => (parent === '' ? name : `${parent}/${name}`);
  const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));

  /** 新名字与浏览范围同一口径：受保护、敏感、临时前缀与带分隔符的名字一律拒绝。 */
  function newName(name) {
    if (!browsableName(name)) throw failure('refused');
    return name;
  }

  /** 写之前重新核对：文件要普通、没有别的硬链接、版本与桌面读到的一致；目录不带版本；链接与特殊文件不可操作。 */
  async function existing(rootId, path, version) {
    const absolute = await resolve(rootId, path);
    const info = await lstat(absolute);
    if (info.isDirectory()) return { absolute, info, directory: true };
    if (!info.isFile() || info.nlink !== 1) throw failure('refused');
    if (versionOf(info) !== version) throw failure('conflict');
    return { absolute, info, directory: false };
  }

  /** 文件夹的子树都在浏览范围内才可操作（删除前先数清楚）：里面藏着受保护或敏感的名字就整个拒绝。 */
  async function subtree(absolute) {
    let items = 0;
    const pending = [absolute];
    while (pending.length) {
      for await (const item of await opendir(pending.pop())) {
        if (!browsableName(item.name)) throw failure('refused');
        items++;
        if (item.isDirectory()) pending.push(join(item.parentPath, item.name));
      }
    }
    return items;
  }

  /** 改名、移动前的核对：条目可操作、文件版本与桌面读到的一致；不展开子树（文件夹里的隐藏内容随文件夹一起走）。 */
  async function check(rootId, path, version) {
    const found = await existing(rootId, path, version);
    return found.directory ? { kind: 'directory' } : { kind: 'file', size: found.info.size };
  }

  /** 删除确认卡要展示的事实：文件的大小与版本，文件夹里的条目数。 */
  async function inspect(rootId, path) {
    const absolute = await resolve(rootId, path);
    const info = await lstat(absolute);
    if (info.isDirectory()) return { kind: 'directory', items: await subtree(absolute) };
    if (!info.isFile() || info.nlink !== 1) throw failure('refused');
    return { kind: 'file', size: info.size, version: versionOf(info) };
  }

  /**
   * 不覆盖地把条目挪到新名字：文件先用硬链接占住新名字再删旧名（新名字已存在时链接失败，绝不覆盖）；
   * 目录先确认新名字空着再改名。新名字指向同一个节点（大小写不敏感的卷上只改大小写）时直接改名。
   */
  async function place(source, target) {
    const there = await lstat(target).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw failure('unavailable');
    });
    if (there && there.ino !== source.info.ino) throw failure('exists');
    if (there || source.directory) await rename(source.absolute, target);
    else {
      try {
        await link(source.absolute, target);
      } catch (error) {
        throw failure(error.code === 'EEXIST' ? 'exists' : 'unavailable');
      }
      await unlink(source.absolute);
    }
    void refresh();
  }

  async function makeDirectory(rootId, parent, name) {
    const target = join(await directory(rootId, parent), newName(name));
    await mkdir(target).catch(error => {
      throw failure(error.code === 'EEXIST' ? 'exists' : 'unavailable');
    });
    void refresh();
    return { root: rootId, path: relativeOf(parent, name) };
  }

  async function renameEntry(rootId, path, version, name) {
    const source = await existing(rootId, path, version);
    await place(source, join(dirname(source.absolute), newName(name)));
    return { root: rootId, path: relativeOf(parentOf(path), name) };
  }

  async function moveEntry(rootId, path, version, destination) {
    const source = await existing(rootId, path, version);
    const into = await directory(rootId, destination);
    if (source.directory && (into === source.absolute || into.startsWith(source.absolute + sep)))
      throw failure('refused');
    const name = path.split('/').at(-1);
    await place(source, join(into, name));
    return { root: rootId, path: relativeOf(destination, name) };
  }

  /** 直接删除（D-35：不建回收站）：文件核对版本后删除，文件夹核对子树后整个删除；不跟随链接。 */
  async function removeEntry(rootId, path, version) {
    const source = await existing(rootId, path, version);
    if (source.directory) {
      await subtree(source.absolute);
      await rm(source.absolute, { recursive: true });
    } else await unlink(source.absolute);
    void refresh();
    return { root: rootId, path };
  }

  /** 上传的内容协商：授权目录里同大小、同摘要的普通文件（摘要惰性计算、有缓存）。 */
  async function sameContent(size, hash) {
    let checked = 0;
    for (const entry of entries.values()) {
      if (entry.kind !== 'file' || entry.linked || entry.size !== size) continue;
      if (++checked > DEDUPE_CANDIDATES) break;
      const found = await stat(entry.root, entry.path).catch(() => null);
      if (found?.hash === hash) return found;
    }
    return null;
  }

  /** 把写好、校验过的临时文件放到目标：新建按 Finder 规则改名、绝不覆盖；覆盖时再核对一次版本后原子替换。 */
  async function commit({ rootId, temporary, target, destination, name, replace }) {
    if (replace !== undefined) {
      const path = relativeOf(destination, name);
      const current = await existing(rootId, path, replace);
      if (current.directory) throw failure('refused');
      await rename(temporary, current.absolute);
      return path;
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const chosen = uniqueCopyName(await namesIn(target), name);
      try {
        await link(temporary, join(target, chosen));
        return relativeOf(destination, chosen);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    throw failure('conflict');
  }

  /**
   * 开始一次上传（本地 → 远程）：先核对目标目录、名字与覆盖版本，再按大小与摘要协商内容。返回的对象按顺序收块（`write`），
   * `finish` 校验长度与摘要后落盘；协商命中（`source` 非空）时不收块，`finish` 直接从授权目录里的同内容文件复制。
   * 先写进目标目录里的临时文件，校验通过才放到目标名字上，失败或放弃都删掉临时文件。
   */
  async function upload(rootId, destination, name, { size, hash, replace } = {}) {
    if (!Number.isSafeInteger(size) || size < 0 || typeof hash !== 'string' || !HASH.test(hash))
      throw failure('invalid');
    if (replace !== undefined && typeof replace !== 'string') throw failure('invalid');
    if (size > FILES_UPLOAD_LIMIT) throw failure('too_large');
    const target = await directory(rootId, destination);
    newName(name);
    let mode = 0o644;
    if (replace !== undefined) {
      const current = await existing(rootId, relativeOf(destination, name), replace);
      if (current.directory) throw failure('refused');
      mode = current.info.mode & 0o777;
    }
    const source = await sameContent(size, hash);
    const temporary = join(target, `${TEMPORARY}${randomUUID()}`);
    const output = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    const digest = createHash('sha256');
    let written = 0;
    let closed = false;
    let ended = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await output.close().catch(() => undefined);
    };
    const discard = async () => {
      ended = true;
      await close();
      await unlink(temporary).catch(() => undefined);
    };
    async function append(bytes) {
      await output.write(bytes, 0, bytes.length, written);
      digest.update(bytes);
      written += bytes.length;
    }
    async function copyFrom(found) {
      const { handle } = await openFile(found.root, found.path, found.version);
      try {
        const buffer = Buffer.alloc(COPY_CHUNK);
        for (;;) {
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, written);
          if (!bytesRead) break;
          await append(buffer.subarray(0, bytesRead));
        }
      } finally {
        await handle.close();
      }
    }
    return {
      source,
      get written() {
        return written;
      },
      async write(offset, bytes) {
        if (ended || source || offset !== written || written + bytes.length > size) throw failure('invalid');
        await append(bytes);
      },
      async finish() {
        if (ended) throw failure('invalid');
        ended = true;
        try {
          if (source) await copyFrom(source);
          if (written !== size || digest.digest('hex') !== hash) throw failure('conflict');
          await output.chmod(mode);
          await output.sync();
          await close();
          const path = await commit({ rootId, temporary, target, destination, name, replace });
          void refresh();
          return { root: rootId, path, deduped: source !== null };
        } finally {
          await discard();
        }
      },
      abort: discard
    };
  }

  /**
   * 去抖后重扫，游标比上次通知时前进了就告诉订阅者。不以「这次重扫有没有变化」为准：某个客户端先拉增量
   * （`changes` 会先重扫）时变化已经记进快照，其余客户端仍要收到通知。
   */
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await refresh().catch(() => false);
      if (revision === announced) return;
      announced = revision;
      for (const listener of listeners) listener(cursorOf(revision));
    }, debounceMs);
    timer.unref?.();
  }

  /** 监听可能漏事件（FSEvents 合并、inotify 上限），再按固定间隔比对一次快照兜底。 */
  function startWatching() {
    watchers = roots.map(root => {
      const watcher = watch(root.path, { recursive: true }, schedule);
      watcher.on('error', schedule);
      return watcher;
    });
    poll = setInterval(schedule, pollMs);
    poll.unref?.();
  }

  function stopWatching() {
    clearTimeout(timer);
    clearInterval(poll);
    for (const watcher of watchers) watcher.close();
    watchers = [];
  }

  /** 有订阅者时才监听磁盘；变化按短窗口合并后推进游标，再把新游标告诉订阅者。 */
  function subscribe(listener) {
    if (!listeners.size) startWatching();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) stopWatching();
    };
  }

  function close() {
    listeners.clear();
    stopWatching();
  }

  await refresh();
  announced = revision;
  return {
    changes,
    refresh,
    read,
    stat,
    copy,
    check,
    inspect,
    mkdir: makeDirectory,
    rename: renameEntry,
    move: moveEntry,
    remove: removeEntry,
    upload,
    directory,
    subscribe,
    close,
    roots: () => roots.map(({ id, name }) => ({ id, name }))
  };
}
