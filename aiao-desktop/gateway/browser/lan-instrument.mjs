import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Transform } from 'node:stream';
import { OVERLAY_HOST_SEND_CHANNEL } from '../chat-socket.mjs';
import { connectDockerShell } from '../docker-shell-runtime.mjs';
import { FILES_CONFIRM_CHANNEL } from '../files-channel.mjs';
import { filesIndex, filesRoots } from '../files-index.mjs';
import { startGateway } from '../loopback.mjs';
import { operatorWorkspace } from '../operator-workspace.mjs';
import { modelBase } from '../operator.mjs';
import { overlayCapture } from '../overlay-capture.mjs';
import { readOverlayRepository } from '../overlay-repository.mjs';
import { tlsListenerOptions } from '../tls-listener.mjs';

/**
 * B 机局域网验收网关（插桩版）：operator-cli.mjs 的超集，环境变量完全一致，
 * 另开一个时间戳 SSE 端点与 overlay 编辑驱动，供 A 机的 lan-latency.mjs 采样。
 *
 * 额外环境变量：
 *   LAN_TS_PORT    时间戳端点端口（默认 4601，随网关监听 B 机指定接口，仅内网验收使用）
 *   LAN_EDIT_FILE  编辑驱动写入的工作树文件名（默认 edit.txt）
 *   AIAO_FILES_ROOTS 远程文件的授权目录（逗号分隔，默认回显工作树），US-219 AC#14 的确认卡延迟段用
 * 端点：
 *   GET  /events    SSE，每行一个 JSON 事件（B 机时间戳）
 *   POST /edit      {"text":"..."} 覆写工作树里的 LAN_EDIT_FILE
 */

const now = () => Date.now();
const EDITOR_SEND_EVENT = 'overlay-host-change-sent';

/** 事件集线器：网关进程内的诊断通道与插桩时间戳统一从 /events 流出。 */
function eventHub() {
  const clients = new Set();
  return {
    publish(event) {
      const line = `data: ${JSON.stringify(event)}\n\n`;
      for (const response of clients) response.write(line);
    },
    attach(response) {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*'
      });
      response.flushHeaders();
      clients.add(response);
      response.on('close', () => clients.delete(response));
    }
  };
}

/** 捕获心跳插桩：某路径首次观察到新版本时发布 B 机时间戳（US-214 AC#11 的起算点）。 */
function instrumentCapture(capture, publish) {
  const seen = new Map();
  return {
    async snapshot() {
      const snapshot = await capture.snapshot();
      for (const row of snapshot.rows) {
        if (seen.get(row.path) !== row.version) {
          seen.set(row.path, row.version);
          publish({
            kind: 'overlay-captured',
            path: row.path,
            version: row.version,
            capturedAt: row.capturedAt,
            at: now()
          });
        }
      }
      return snapshot;
    },
    content: capture.content
  };
}

/** 终端运行时插桩：单键写入与 LATENCY-OUT-xx 输出行打 B 机时间戳（US-215 AC#7 的起算点）。 */
function instrumentShell(runtime, publish) {
  const keys = 'abcdefghijklmnopqrstuvwxyz0123';
  return {
    ...runtime,
    async open(size) {
      const shell = await runtime.open(size);
      let tail = '';
      let recordKeys = false;
      const output = shell.output.pipe(
        new Transform({
          transform(bytes, _encoding, callback) {
            const text = tail + bytes.toString('ascii');
            const phase = /LATENCY-(KEY:|READY)/gu;
            for (const match of text.matchAll(phase)) {
              if (match.index + match[0].length > tail.length) recordKeys = match[1] === 'KEY:';
            }
            for (const match of text.matchAll(/LATENCY-OUT-(\d{2})\r?\n/gu)) {
              if (match.index + match[0].length > tail.length) publish({ kind: 'pty-output', id: match[1], at: now() });
            }
            tail = text.slice(-24);
            callback(null, bytes);
          }
        })
      );
      return {
        ...shell,
        output,
        write(data) {
          if (recordKeys && data.length === 1 && keys.includes(data))
            publish({ kind: 'pty-input', key: data, at: now() });
          return shell.write(data);
        }
      };
    }
  };
}

/** 只信任私有接口与内网验收场景；时间戳不携带凭据与文件内容。 */
async function startTimestampServer(hub, { overlayRoot, editFile, host }) {
  const server = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.method === 'GET' && new URL(req.url, 'http://localhost').pathname === '/events') return hub.attach(res);
    if (req.method === 'POST' && new URL(req.url, 'http://localhost').pathname === '/edit') {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      return void req.on('end', async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString());
          if (typeof body?.text !== 'string' || body.text.length > 1024 * 1024) throw new Error('Invalid text');
          const path = body.path ?? editFile;
          if (typeof path !== 'string' || !/^[\w.-]+$/u.test(path)) throw new Error('Invalid path');
          await writeFile(join(overlayRoot, path), body.text);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ written: true }));
        } catch (error) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ written: false, error: error.message }));
        }
      });
    }
    return res.writeHead(404).end();
  });
  server.listen(Number(process.env.LAN_TS_PORT ?? 4601), host);
  await once(server, 'listening');
  return server;
}

async function main() {
  const origin = process.env.AIAO_DESKTOP_ORIGIN ?? 'http://127.0.0.1:4411';
  const historyRoot = process.env.AIAO_CODING_HISTORY_ROOT;
  const tls = tlsListenerOptions(process.env);
  const overlayRoot = process.env.AIAO_OVERLAY_WORKTREE;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const endpoint = apiKey ? modelBase(process.env.ANTHROPIC_BASE_URL) : undefined;
  const socketPath = process.env.AIAO_SHELL_DOCKER_SOCKET;
  const imageId = process.env.AIAO_SHELL_IMAGE_ID;
  const shell = socketPath || imageId ? { socketPath, imageId } : undefined;
  const { stdin: input, stdout: output } = process;
  if (!input.isTTY || !output.isTTY) throw new Error('Run the gateway in an interactive terminal without redirects.');
  if (!overlayRoot) throw new Error('Set AIAO_OVERLAY_WORKTREE for the LAN acceptance kit.');
  const roots = process.env.AIAO_FILES_ROOTS?.split(',')
    .map(path => path.trim())
    .filter(Boolean) ?? [overlayRoot];
  const files = await filesIndex(await filesRoots(roots));
  /* 没有模型凭据也没有隔离 shell 时只开远程文件：A 机只能跑 files 段，其余段会报 coding_disabled。 */

  const hub = eventHub();
  const editFile = process.env.LAN_EDIT_FILE ?? 'edit.txt';
  channel(OVERLAY_HOST_SEND_CHANNEL).subscribe(({ at, rows }) => {
    for (const { path, oid } of rows) {
      if (path === editFile && oid) hub.publish({ kind: EDITOR_SEND_EVENT, oid, at });
    }
  });
  channel('aiao.desktop.gateway.text-delta').subscribe(event => hub.publish({ kind: 'text-delta', at: now(), event }));
  channel('aiao.desktop.gateway.file-permission').subscribe(event =>
    hub.publish({ kind: 'file-permission', at: now(), event })
  );
  channel(FILES_CONFIRM_CHANNEL).subscribe(event => hub.publish({ kind: 'files-confirm', at: now(), event }));
  const shellRuntime = shell && instrumentShell(await connectDockerShell(shell), hub.publish);

  let gateway;
  let workspace;
  if (!apiKey) {
    gateway = await startGateway(origin, { shellRuntime, files, codingDisabled: true }, tls);
  } else {
    workspace = await operatorWorkspace(origin, historyRoot);
    const { directory } = workspace;
    try {
      const env = {
        PATH: process.env.PATH,
        HOME: directory,
        USERPROFILE: directory,
        CLAUDE_CONFIG_DIR: join(directory, '.claude'),
        ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot, TEMP: directory, TMP: directory }),
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        ANTHROPIC_API_KEY: apiKey,
        ...(endpoint && { ANTHROPIC_BASE_URL: endpoint })
      };
      const readRepository = overlayRoot ? () => readOverlayRepository(overlayRoot) : undefined;
      const capture = overlayRoot ? instrumentCapture(overlayCapture(overlayRoot), hub.publish) : undefined;
      const started = await startGateway(
        origin,
        {
          cwd: directory,
          env,
          readRepository,
          capture,
          shellRuntime,
          files,
          historyRetained: historyRoot !== undefined
        },
        tls
      );
      let closing;
      gateway = { ...started, directory, close: () => (closing ??= started.close().finally(workspace.close)) };
    } catch (error) {
      await workspace.close();
      throw error;
    }
  }
  const timestamps = await startTimestampServer(hub, {
    overlayRoot,
    editFile,
    host: tls?.host ?? '127.0.0.1'
  });

  const address = tls ? `Gateway address: ${gateway.url}` : `Gateway port: ${new URL(gateway.url).port}`;
  const terminal = createInterface({ input, output, terminal: false });
  const quit = () => terminal.close();
  try {
    output.write(
      `Desktop origin: ${origin}\n${address}\nTimestamps: http://${timestamps.address().address}:${timestamps.address().port}/events\n` +
        'Enter = replace code; revoke = disconnect; quit = stop.\n'
    );
    if (historyRoot && gateway.directory) output.write(`Session history: ${gateway.directory} (retained after quit)\n`);
    const issue = () => output.write(`One-time code (60s): ${gateway.issue()}\n`);
    issue();
    /* stdin 的 EOF 不退出：自动化冒烟里 pty 常带着关闭的 stdin，网关必须继续服务；
       退出只经 quit 行或 SIGINT/SIGTERM（readline 在 EOF 时同样发 'close'，不能拿它当退出信号）。 */
    await new Promise(resolve => {
      for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => resolve(quit()));
      terminal.once('SIGINT', () => resolve(quit()));
      terminal.on('line', line => {
        if (line.trim() === 'quit') return resolve(quit());
        if (line.trim() === 'revoke') gateway.revoke();
        issue();
      });
    });
  } finally {
    for (const event of ['SIGINT', 'SIGTERM']) process.off(event, quit);
    terminal.close();
    input.pause();
    await gateway.close();
    files.close();
    await timestamps[Symbol.asyncDispose]();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
