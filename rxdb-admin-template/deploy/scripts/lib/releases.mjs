/**
 * 发布目录与切换（ADMIN-US-217 AC#2 / AC#8）：每次发布一个不可变的 `releases/<发布 ID>/` 目录（三端产物、函数产物与清单
 * `release.json`），在线版本由 `site/` 下的三个相对符号链接决定——
 * - `current`：三端当前版本（静态站点 4510～4512 每个请求按它解析）；
 * - `staged`：正在发布的预览（4513～4515），健康检查对它进行；
 * - `functions`：函数容器挂载的函数目录（`releases/<发布 ID>/functions`）。
 * 切换先建一个临时链接再 `rename` 覆盖旧链接：POSIX 保证 rename 是原子的，读者要么看到旧版本、要么看到新版本，不会看到半成品。
 * 历史发布保留（默认最近 5 个，当前与上一个在线的发布从不删除），回滚只是把链接换回去。
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, lstat, mkdir, readdir, readFile, readlink, rename, rm, symlink } from 'node:fs/promises';
import path from 'node:path';

/** 发布 ID：`r<日期>-<时刻>-<提交前 7 位>`（UTC），按字典序即按时间排序。 */
export function releaseId(now, commit) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `r${stamp}-${commit.slice(0, 7)}`;
}
/** 发布 ID 的格式：只允许这些字符，可以安全地拼进路径与容器环境变量。 */
export const releasePattern = /^r\d{8}-\d{6}-[0-9a-f]{7}$/;

/** 一个链接当前指向的发布 ID；链接不存在或指向别处（如空函数目录）时为 null。 */
export async function linkedRelease(site, name) {
  let target;
  try {
    target = await readlink(path.join(site, name));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const match = /^releases\/([^/]+)(?:\/functions)?$/.exec(target);
  return match && releasePattern.test(match[1]) ? match[1] : null;
}

/** 原子地把 `site/<name>` 指向 `target`（相对 `site` 的路径）：先建临时链接，再 rename 覆盖。 */
export async function pointLink(site, name, target) {
  const temporary = path.join(site, `.${name}.${randomBytes(4).toString('hex')}`);
  await symlink(target, temporary);
  try {
    await rename(temporary, path.join(site, name));
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
/** 把链接指向某个发布：`current` / `staged` 指向发布目录，`functions` 指向发布里的函数目录。 */
export async function pointToRelease(site, name, id) {
  if (!releasePattern.test(id)) throw new Error(`发布 ID 格式不对：${id}`);
  await pointLink(site, name, name === 'functions' ? `releases/${id}/functions` : `releases/${id}`);
}
/** 删除一个链接（不存在也算成功），只删链接本身，不碰它指向的目录。 */
export async function removeLink(site, name) {
  const file = path.join(site, name);
  const info = await lstat(file).catch(() => undefined);
  if (info && !info.isSymbolicLink()) throw new Error(`${file} 不是符号链接，拒绝删除`);
  await rm(file, { force: true });
}

/**
 * 失败的发布之后，线上是否回到了发布前的状态：current 与函数链接都与发布前一致（补偿全部成功才会如此）。
 * 补偿失败时为 false：发布记录与报错据此如实说明线上不是上一个发布，不沿用「线上仍是上一个发布」的说法。
 * @param {{ current: string | null, functions: string | null }} before
 * @param {{ current: string | null, functions: string | null }} after
 */
export const onlineRestored = (before, after) =>
  before.current === after.current && before.functions === after.functions;

/** 把链接换回切换前指向的发布；`previous` 为 null 表示原来没有这个链接，撤掉它。 */
export async function restoreLink(site, name, previous) {
  if (previous) await pointToRelease(site, name, previous);
  else await removeLink(site, name);
}

/**
 * 发布流水线第 8 步的核心：原子切换 current，核对三端（与它们子路径下的用户端）送出的是新发布，再撤掉 staged 预览链接。
 *
 * 失败的两种情形：
 * - 切换之前（注入点 `checkpoint()`）：什么都没改，没有登记补偿；
 * - 切换开始之后（rename 本身、核对三端、撤 staged 任一件失败，含 `switched` 注入点）：切换前先登记的补偿
 *   把 current 换回切换前的发布。补偿按登记的相反顺序执行，所以它先于第 6 步（撤 staged）与第 3 步（函数换回上一份产物）
 *   的补偿，三者做完线上整体回到上一个发布，不会停在「新网页 + 旧函数」。
 * @param {{ checkpoint: (point?: string) => Promise<void>, onRollback: (name: string, undo: () => Promise<void>) => void }} context 流水线给每一步的上下文
 * @param {{ site: string, id: string, previous: string | null, verify: () => Promise<void> }} options
 *   `previous` 是切换前在线的发布（没有时为 null）；`verify` 核对三端当前版本送出的就是新发布，不符就抛错
 */
export async function switchCurrent(context, { site, id, previous, verify }) {
  await context.checkpoint();
  // 先登记再切换：补偿只是把 current 指回切换前的发布，切换没发生时重复执行也无害，所以 rename 之后无论哪一步失败都不会漏掉它
  context.onRollback(`current 换回切换前的发布（${previous ?? '无'}）`, () => restoreLink(site, 'current', previous));
  await pointToRelease(site, 'current', id);
  await context.checkpoint('switched');
  await verify();
  await removeLink(site, 'staged');
}

/** 一棵目录树的摘要：按相对路径排序后逐个文件计入路径与内容，返回 sha256 与文件数、字节数。 */
export async function treeDigest(root) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = entries
    .filter(entry => entry.isFile())
    .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)))
    .sort();
  const hash = createHash('sha256');
  let bytes = 0;
  for (const file of files) {
    const content = await readFile(path.join(root, file));
    bytes += content.length;
    hash.update(file).update('\0').update(content).update('\0');
  }
  return { sha256: hash.digest('hex'), files: files.length, bytes };
}

/** 读一个发布的清单；不存在时为 null。 */
export async function readManifest(releases, id) {
  try {
    return JSON.parse(await readFile(path.join(releases, id, 'release.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** 发布记录：每次发布、失败与回滚追加一行 JSON（不含任何密钥）。 */
export async function appendRecord(file, record) {
  await mkdir(path.dirname(file), { recursive: true });
  // 发布记录只写入本机私有状态目录，内容用于后续回滚与离线取证。
  // codeql[js/http-to-file-access]
  await appendFile(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
}
/** 读全部发布记录（按写入顺序）。 */
export async function readRecords(file) {
  try {
    return (await readFile(file, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
/**
 * 回滚目标：在线发布（`current`）之前最近一次成功上线的发布。按记录倒序找，跳过当前发布与失败的发布；
 * 回滚记录里的目标也算上线过。没有就返回 null。
 */
export function previousRelease(records, current) {
  const online = records
    .filter(record => record.result === 'released' || record.result === 'rolled_back')
    .map(record => (record.result === 'released' ? record.release : record.to));
  for (let index = online.length - 1; index >= 0; index -= 1) if (online[index] !== current) return online[index];
  return null;
}

/**
 * 清理旧发布：没上线过的（失败的）发布目录全部删除，上线过的按 ID 倒序保留最近 `keep` 个；`protect` 里的（当前、上一个在线、
 * 函数正在用的）无论多旧都保留。返回删除的 ID。
 * @param {string} releases
 * @param {{ keep: number, released: Iterable<string>, protect: (string | null)[] }} options
 */
export async function pruneReleases(releases, options) {
  const released = new Set(options.released);
  const ids = (await readdir(releases).catch(() => []))
    .filter(id => releasePattern.test(id))
    .sort()
    .reverse();
  const live = ids.filter(id => released.has(id));
  const removed = [...ids.filter(id => !released.has(id)), ...live.slice(options.keep)].filter(
    id => !options.protect.includes(id)
  );
  for (const id of removed) await rm(path.join(releases, id), { recursive: true, force: true });
  return removed.sort();
}
