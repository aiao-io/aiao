import { randomUUID } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { browsableName } from './files-index.mjs';

/** 写操作确认卡的等待上限，与提问、文件授权的 60 秒口径一致；超时视为拒绝。 */
export const FILES_CONFIRM_MS = 60_000;

const REQUEST_ID = /^[\w-]{1,64}$/u;
const PROGRESS_STEP = 1024 * 1024;

/** 局域网验收的起算点（US-219 AC#14）：确认卡发出前一刻，只带操作名，不带路径或内容。 */
export const FILES_CONFIRM_CHANNEL = 'aiao.desktop.gateway.files-confirm';
const confirmed = channel(FILES_CONFIRM_CHANNEL);

/** 上传块解码后的上限：入站帧限 32 KiB，base64 膨胀三分之一后仍要放得下。 */
export const FILES_UPLOAD_CHUNK = 24 * 1024;

/** 上传途中两块之间最长的空档；桌面停住不发也不断开时按过期放弃，释放写锁。 */
const UPLOAD_IDLE_MS = 60_000;

const codeOf = error => (typeof error?.code === 'string' && /^[a-z_]+$/u.test(error.code) ? error.code : 'unavailable');
const failure = code => Object.assign(new Error(`Remote files request failed: ${code}`), { code });
const text = value => typeof value === 'string';
const optionalText = value => value === undefined || text(value);

/**
 * 配对连接里的远程文件通道（ADESK-US-219，D-35）：帧前缀 `files_`，与 `shell_` 同构。
 * 读族（索引、详情、读取）不经确认；写族先发 `files_confirm`，桌面以 `files_decision` 回答，超时视为拒绝。
 * 同一连接一次只处理一个读取和一个写操作，免得大帧堆满发送缓冲。
 */
export function filesChannel(index, send, { confirmMs = FILES_CONFIRM_MS } = {}) {
  const confirmations = new Map();
  let unsubscribe;
  let reading = false;
  let writing;
  let closed = false;
  const fail = (requestId, error) => send({ kind: 'files_error', requestId: requestId ?? null, error });

  function watchIndex() {
    unsubscribe ??= index.subscribe(cursor => send({ kind: 'files_changed', cursor }));
  }

  async function listIndex({ requestId, since, limit }) {
    if ((since !== undefined && typeof since !== 'string') || (limit !== undefined && !(limit >= 1 && limit <= 1000)))
      return fail(requestId, 'invalid');
    watchIndex();
    send({ kind: 'files_index', requestId, ...(await index.changes(since, limit)) });
  }

  async function readFile({ requestId, root, path, version, offset = 0, length }) {
    if (reading) return fail(requestId, 'busy');
    reading = true;
    try {
      const chunk = await index.read(root, path, version, offset, length);
      send({
        kind: 'files_read',
        requestId,
        offset,
        eof: chunk.eof,
        size: chunk.size,
        data: chunk.bytes.toString('base64')
      });
    } finally {
      reading = false;
    }
  }

  function confirm(requestId, card) {
    const id = randomUUID();
    const { promise, resolve } = Promise.withResolvers();
    const timer = setTimeout(() => resolve('expired'), confirmMs);
    timer.unref?.();
    confirmations.set(id, { requestId, resolve });
    if (confirmed.hasSubscribers) confirmed.publish({ operation: card.operation });
    send({ kind: 'files_confirm', id, requestId, ...card });
    return promise.finally(() => {
      clearTimeout(timer);
      confirmations.delete(id);
    });
  }

  /**
   * 同一连接一次只做一个写操作；拿不到写锁回 busy。结果帧（或抛出的结构化错误）在释放写锁之后才发出，
   * 桌面收到结果就能立刻发下一个写请求。
   */
  async function exclusive(requestId, work) {
    if (writing) return fail(requestId, 'busy');
    const controller = new AbortController();
    writing = { requestId, controller };
    let result;
    try {
      result = await work(controller);
    } finally {
      if (writing?.requestId === requestId) writing = undefined;
    }
    send(result);
  }

  /** 发确认卡并等用户回答；没有放行时抛出结构化原因（denied / expired / cancelled）。 */
  async function approve(requestId, card) {
    const decision = await confirm(requestId, card);
    if (decision !== 'allow') throw failure(decision);
  }

  async function copy({ requestId, root, path, version, destination }) {
    if (!text(destination)) return fail(requestId, 'invalid');
    await exclusive(requestId, async controller => {
      const source = await index.stat(root, path);
      if (source.version !== version) throw failure('conflict');
      await index.directory(root, destination);
      await approve(requestId, { operation: 'copy', root, path, destination, size: source.size });
      let reported = 0;
      const copied = await index.copy(root, path, version, destination, {
        signal: controller.signal,
        progress: ({ done, total }) => {
          if (done !== total && done - reported < PROGRESS_STEP) return;
          reported = done;
          send({ kind: 'files_progress', requestId, done, total });
        }
      });
      return { kind: 'files_copied', requestId, path: copied.path };
    });
  }

  async function makeDirectory({ requestId, root, parent, name }) {
    if (!text(parent) || !text(name)) return fail(requestId, 'invalid');
    if (!browsableName(name)) return fail(requestId, 'refused');
    await exclusive(requestId, async () => {
      await index.directory(root, parent);
      await approve(requestId, { operation: 'mkdir', root, path: parent, name });
      return { kind: 'files_done', requestId, path: (await index.mkdir(root, parent, name)).path };
    });
  }

  async function renameEntry({ requestId, root, path, version, name }) {
    if (!text(path) || !text(name) || !optionalText(version)) return fail(requestId, 'invalid');
    if (!browsableName(name)) return fail(requestId, 'refused');
    await exclusive(requestId, async () => {
      await index.check(root, path, version);
      await approve(requestId, { operation: 'rename', root, path, name });
      return { kind: 'files_done', requestId, path: (await index.rename(root, path, version, name)).path };
    });
  }

  async function moveEntry({ requestId, root, path, version, destination }) {
    if (!text(path) || !text(destination) || !optionalText(version)) return fail(requestId, 'invalid');
    await exclusive(requestId, async () => {
      await index.check(root, path, version);
      await index.directory(root, destination);
      await approve(requestId, { operation: 'move', root, path, destination });
      return { kind: 'files_done', requestId, path: (await index.move(root, path, version, destination)).path };
    });
  }

  /** 删除的确认卡带上文件大小或文件夹里的条目数，桌面据此强调不可逆。 */
  async function deleteEntry({ requestId, root, path, version }) {
    if (!text(path) || !optionalText(version)) return fail(requestId, 'invalid');
    await exclusive(requestId, async () => {
      const found = await index.inspect(root, path);
      if (found.kind === 'file' && found.version !== version) throw failure('conflict');
      const facts = found.kind === 'file' ? { size: found.size } : { items: found.items };
      await approve(requestId, { operation: 'delete', root, path, entry: found.kind, ...facts });
      return { kind: 'files_done', requestId, path: (await index.remove(root, path, version)).path };
    });
  }

  /** 收上传块：按偏移顺序写入并逐块回执；收满后交回，取消、乱序、超时都放弃。 */
  function receive(requestId, upload, size, signal) {
    const { promise, resolve, reject } = Promise.withResolvers();
    if (size === 0) return Promise.resolve();
    let queue = Promise.resolve();
    let timer;
    const stop = error => {
      clearTimeout(timer);
      if (writing?.requestId === requestId) writing.chunk = undefined;
      reject(error);
    };
    const idle = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop(failure('expired')), UPLOAD_IDLE_MS);
      timer.unref?.();
    };
    signal.addEventListener('abort', () => stop(failure('cancelled')), { once: true });
    writing.chunk = ({ offset, data }) => {
      queue = queue
        .then(async () => {
          const bytes = text(data) ? Buffer.from(data, 'base64') : Buffer.alloc(0);
          if (!Number.isSafeInteger(offset) || !bytes.length || bytes.length > FILES_UPLOAD_CHUNK)
            throw failure('invalid');
          await upload.write(offset, bytes);
          send({ kind: 'files_upload_ack', requestId, written: upload.written });
          if (upload.written < size) return idle();
          clearTimeout(timer);
          writing.chunk = undefined;
          resolve();
        })
        .catch(stop);
    };
    idle();
    send({ kind: 'files_upload_ready', requestId });
    return promise;
  }

  /** 上传：先在网关核对目标与内容协商，再发确认卡；协商命中时不收块，直接从授权目录里的同内容文件复制。 */
  async function uploadFile({ requestId, root, destination, name, size, hash, replace }) {
    if (!text(destination) || !text(name) || !optionalText(replace)) return fail(requestId, 'invalid');
    await exclusive(requestId, async controller => {
      const upload = await index.upload(root, destination, name, { size, hash, replace });
      try {
        await approve(requestId, {
          operation: 'upload',
          root,
          path: destination,
          name,
          size,
          replace: replace !== undefined
        });
        if (!upload.source) await receive(requestId, upload, size, controller.signal);
        const done = await upload.finish();
        return { kind: 'files_uploaded', requestId, path: done.path, deduped: done.deduped };
      } finally {
        await upload.abort();
      }
    });
  }

  function decide({ id, allow }) {
    confirmations.get(id)?.resolve(allow === true ? 'allow' : 'denied');
  }

  function cancel({ requestId }) {
    for (const pending of confirmations.values()) if (pending.requestId === requestId) pending.resolve('cancelled');
    if (writing?.requestId === requestId) writing.controller.abort();
  }

  const handlers = {
    files_index: listIndex,
    files_stat: stat,
    files_read: readFile,
    files_copy: copy,
    files_mkdir: makeDirectory,
    files_rename: renameEntry,
    files_move: moveEntry,
    files_delete: deleteEntry,
    files_upload: uploadFile
  };

  async function stat({ requestId, root, path }) {
    send({ kind: 'files_stat', requestId, entry: await index.stat(root, path) });
  }

  return {
    /** 是 `files_` 帧就处理并返回 true；其余交还给其他通道。 */
    command(frame) {
      if (typeof frame.kind !== 'string' || !frame.kind.startsWith('files_')) return false;
      if (closed) return true;
      if (frame.kind === 'files_decision') return (decide(frame), true);
      if (frame.kind === 'files_cancel') return (cancel(frame), true);
      if (frame.kind === 'files_upload_chunk') {
        if (writing?.chunk && writing.requestId === frame.requestId) writing.chunk(frame);
        return true;
      }
      const { requestId } = frame;
      if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) return (fail(null, 'invalid'), true);
      const handler = handlers[frame.kind];
      if (!handler) return (fail(requestId, 'unsupported'), true);
      void handler(frame).catch(error => fail(requestId, codeOf(error)));
      return true;
    },
    close() {
      closed = true;
      unsubscribe?.();
      for (const pending of confirmations.values()) pending.resolve('cancelled');
      writing?.controller.abort();
    }
  };
}
