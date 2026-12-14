import { channel as diagnosticChannel } from 'node:diagnostics_channel';
import { addAbortListener } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import { filesChannel } from './files-channel.mjs';
import { overlayChannel } from './overlay-channel.mjs';
import { shellChannel } from './shell-channel.mjs';
import { turnChannel } from './turn-channel.mjs';

function decode(bytes, binary) {
  if (binary) return null;
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    return typeof value?.kind === 'string' ? value : null;
  } catch {
    return null;
  }
}

const HOST_FRAMES = ['overlay_pull', 'overlay_read', 'overlay_ack'];
export const OVERLAY_HOST_SEND_CHANNEL = 'aiao.desktop.gateway.overlay-host-change-sent';
const hostChangeSent = diagnosticChannel(OVERLAY_HOST_SEND_CHANNEL);

function codingCapabilities(config) {
  return {
    ...(config.capture && { overlaySync: true }),
    ...(config.worktree?.sync && { worktreeSync: true }),
    ...(config.worktree && { taskWorktree: true, worktreeReview: true, worktreeFiles: true }),
    ...(config.readRepository && { repositoryInspection: true })
  };
}

/**
 * 接受一次认证帧；失去配对、关闭窗口或撤销后，挂起的问题与模型请求一起终止。
 * 宿主页连接走独立的 `auth_host` 票据：只被允许 overlay 帧，不占用桌面单写者席位，也不受回合生命周期影响。
 */
function connect(socket, authorize, config, writer, terminal) {
  let lease;
  let shell;
  let files;
  let listener;
  let host;
  let hostLease;
  let context = config.projects ? undefined : config;
  let projectId;
  let selecting = false;
  let listing;
  let codingLifetime = new AbortController();
  function send(event) {
    if (socket.readyState !== WebSocket.OPEN || lease?.aborted || hostLease?.aborted) return;
    if (socket.bufferedAmount > 128 * 1024) return stop(1013);
    const payload = JSON.stringify(event);
    const trace =
      hostLease &&
      event.kind === 'overlay_changes' &&
      !event.full &&
      event.rows.length &&
      hostChangeSent.hasSubscribers;
    const at = trace ? Date.now() : undefined;
    socket.send(payload);
    if (at !== undefined) hostChangeSent.publish({ at, rows: event.rows });
  }
  function createChannel(scope) {
    const lifetime = codingLifetime.signal;
    const next = turnChannel(
      {
        ...scope,
        mintHostTicket: origin =>
          config.hostTickets?.mint(AbortSignal.any([lease, lifetime]), origin, config.projects ? scope : undefined)
      },
      event => {
        if (channel === next) send(event);
      }
    );
    return next;
  }
  let channel = !config.codingDisabled && context ? createChannel(context) : undefined;
  const retiring = new Set();
  const cancel = recover => Promise.all([channel?.cancel(), shell?.disconnect(recover), ...retiring]);
  function swapCoding(next) {
    const previous = channel;
    codingLifetime.abort();
    codingLifetime = new AbortController();
    context = next;
    channel = next ? createChannel(next) : undefined;
    const done = previous?.cancel();
    if (!done) return;
    retiring.add(done);
    void done.then(
      () => retiring.delete(done),
      () => retiring.delete(done)
    );
  }
  function listProjects() {
    listing ??= config.projects
      .list()
      .then(
        rows => send({ kind: 'projects', rows }),
        () => send({ kind: 'projects', error: 'unavailable' })
      )
      .finally(() => {
        listing = undefined;
      });
  }
  async function selectProject({ id, requestId }) {
    const reply = result => send({ kind: 'project_selected', requestId, ...result });
    if (selecting || retiring.size || (channel && !channel.canSwitch())) return reply({ error: 'busy' });
    const lifetime = codingLifetime.signal;
    selecting = true;
    try {
      const next = await config.projects.open(id);
      if (lifetime.aborted || lease.aborted) return;
      if (context !== next) swapCoding(next);
      projectId = id;
      reply({ id, ...codingCapabilities(next), settings: channel.settings() });
    } catch {
      reply({ error: 'unavailable' });
    } finally {
      selecting = false;
    }
  }
  function stop(code = 1008) {
    codingLifetime.abort();
    if (writer.socket === socket) writer.socket = null;
    void cancel(false);
    socket.close(code);
  }
  function stopHost() {
    socket.close(1008);
  }
  const timeout = setTimeout(stop, 5000).unref();
  async function acceptHost(token) {
    const granted = config.authorizeHost?.(token);
    const scope = granted?.context ?? config;
    if (!granted || scope.capture === undefined || scope.readRepository === undefined) return socket.close(1008);
    host = overlayChannel(scope.capture, send);
    hostLease = granted.lease;
    listener = addAbortListener(hostLease, stopHost);
    try {
      const identity = await scope.readRepository();
      send({ kind: 'ready', overlayHost: true, workbenchOrigin: granted.origin, repository: identity ?? null });
    } catch {
      stopHost();
    }
  }
  socket.on('message', (bytes, binary) => {
    const frame = decode(bytes, binary);
    if (!frame || socket.readyState !== WebSocket.OPEN) return stop();
    if (lease?.aborted) return stop();
    if (hostLease?.aborted) return stopHost();
    if (host) {
      if (HOST_FRAMES.includes(frame.kind)) return void host(frame);
      return stopHost();
    }
    if (frame.kind === 'auth_host') {
      clearTimeout(timeout);
      return void acceptHost(frame.token);
    }
    if (lease) {
      if (shell.command(frame)) return;
      if (frame.kind.startsWith('files_')) {
        if (!files) send({ kind: 'files_error', requestId: frame.requestId ?? null, error: 'disabled' });
        else files.command(frame);
        return;
      }
      if (frame.kind === 'coding_detach') {
        projectId = undefined;
        return swapCoding(config.projects || config.codingDisabled ? undefined : config);
      }
      if (config.projects && frame.kind === 'projects') return listProjects();
      if (config.projects && frame.kind === 'project_select') return void selectProject(frame);
      if (selecting || retiring.size) return send({ kind: 'error', reason: 'turn_active' });
      if (!channel) return send({ kind: 'error', reason: config.projects ? 'project_required' : 'coding_disabled' });
      if (config.projects && frame.project !== projectId) return send({ kind: 'error', reason: 'project_required' });
      channel.command(frame);
      return;
    }
    lease = frame.kind === 'auth' && authorize(frame.token);
    if (!lease) return stop();
    if (writer.socket) {
      socket.send(JSON.stringify({ kind: 'error', reason: 'writer_busy' }));
      return stop(1013);
    }
    writer.socket = socket;
    shell = terminal.connect(send, lease);
    files = config.files && filesChannel(config.files, send);
    clearTimeout(timeout);
    listener = addAbortListener(lease, () => stop());
    socket.send(
      JSON.stringify({
        kind: 'ready',
        ...(!config.codingDisabled && { sessionRename: true, sessionSearch: true, sessionHistoryTail: true }),
        ...codingCapabilities(config),
        ...(config.projects && { projectSelection: true }),
        ...(config.historyRetained && { historyRetained: true }),
        ...(config.shellRuntime && { isolatedShell: true }),
        ...(config.files && { files: true }),
        ...(config.codingDisabled && { codingDisabled: true }),
        ...(channel && { settings: channel.settings() }),
        ...(config.worktreePath && { worktreePath: config.worktreePath })
      })
    );
  });
  socket.on('error', () => socket.terminate());
  return new Promise(resolve =>
    socket.once('close', async code => {
      clearTimeout(timeout);
      listener?.[Symbol.dispose]();
      files?.close();
      if (host) return resolve();
      codingLifetime.abort();
      if (writer.socket === socket) writer.socket = null;
      await cancel(code === 1006);
      resolve();
    })
  );
}

export function attachChat(server, allowed, authorize, config) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024, perMessageDeflate: false });
  const writer = { socket: null };
  const shell = shellChannel(config?.shellRuntime);
  const clients = new Set();
  server.on('upgrade', (req, socket, head) => {
    if (
      !config ||
      req.url !== '/chat' ||
      !allowed(req) ||
      req.headers['sec-websocket-protocol'] ||
      sockets.clients.size >= 8
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(req, socket, head, client => {
      const closed = connect(client, authorize, config, writer, shell);
      clients.add(closed);
      void closed.finally(() => clients.delete(closed));
    });
  });
  return async () => {
    for (const socket of sockets.clients) socket.terminate();
    sockets.close();
    await Promise.all([shell.close(), ...clients]);
  };
}
