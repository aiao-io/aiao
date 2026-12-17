/**
 * 把 stdio 测试宿主进程包装成 Tauri 的 `invoke` / `listen` 形状。
 *
 * @remarks
 * 一致性测试要证明的是「**Rust 引擎**与 Electron / wasm 后端行为一致」，所以被测对象
 * 必须是真的 Rust 进程，不能是 in-process 的替身。但 `tauri::App` 需要一个窗口和事件循环，
 * 在 Vitest 里跑不起来——于是走 `rust/src/bin/rx_host_stdio.rs`：同一份
 * `aiao_rx_tauri::session::Host`，只是把 `invoke` 换成了 stdin、把 `emit` 换成了 stdout。
 *
 * 换掉的只有最外层那根管子，且**连传输层都不换**：本模块产出的 `invoke` / `listen`
 * 直接喂给包里的 `createTauriHostTransport`，因此标签编解码、事件扇出、退订这些
 * 生产代码同样在套件覆盖之下。
 *
 * @module conformance/rust-host-transport
 */

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { platform, env as processEnv } from 'node:process';
import { createTauriHostTransport, type DesktopHostTransport } from '../src/index.js';

/**
 * 测试宿主二进制的位置，由 Nx 的 `build-test-host` target 产出。
 *
 * @remarks
 * Windows 上 cargo 产出的是 `.exe`。少了后缀，套件在那儿只会报「二进制不存在，去跑
 * build-test-host」——而那条命令刚刚才成功跑完，提示指向的是一个不存在的问题。
 *
 * `CARGO_TARGET_DIR` 同理：设了它，`build-test-host` 的产物就不在 `rust/target/` 下，
 * 写死那条路径会得到同一句指向不存在问题的提示。相对值按 cwd 解析，与 cargo 自己一致。
 */
const HOST_BINARY = resolve(
  processEnv.CARGO_TARGET_DIR !== undefined && processEnv.CARGO_TARGET_DIR !== '' ?
    processEnv.CARGO_TARGET_DIR
  : resolve(import.meta.dirname, '..', 'rust', 'target'),
  'debug',
  `rx_host_stdio${platform === 'win32' ? '.exe' : ''}`
);

/**
 * 宿主进程记账用的窗口 label，经 `--owner` 传给二进制。
 *
 * @remarks
 * 生产路径上这个值来自 `window.label()`：会话按它记账，变更事件按它 `emit_to`。
 * stdio 路径上没有真窗口，但这条链路必须照走——`handle_owned` 与 `session_owner`
 * 就是 Tauri 特有的那一层，不走它，`track` / 无主丢弃 / 定向投递任一回归都不会让套件变红。
 */
export const RUST_HOST_WINDOW_LABEL = 'main';

interface PendingRequest {
  readonly resolve: (payload: unknown) => void;
  readonly reject: (error: Error) => void;
}

/** 一个已启动的 stdio 宿主进程。 */
export interface RustHostProcess {
  /** Tauri `invoke` 的替身，把请求写进子进程的 stdin。 */
  readonly invoke: (command: string, args: Record<string, unknown>) => Promise<unknown>;
  /**
   * Tauri `listen` 的替身，把子进程推来的变更事件转成 `{ payload }`。
   *
   * @remarks
   * 与真 `listen` 一样**异步落定**，且按 `options.target` 过滤——两条性质都是生产语义，
   * 见 {@link startRustHostProcess}。
   */
  readonly listen: (
    event: string,
    handler: (event: { payload: unknown }) => void,
    options?: { readonly target?: string }
  ) => Promise<() => void>;
  /** 子进程写到 stderr 的全部内容；正常情况下应为空。 */
  readonly stderr: () => string;
  /** 关掉子进程并让所有在途请求失败。 */
  readonly stop: () => void;
  /**
   * 以 SIGKILL 强杀子进程并等它退出：宿主来不及回滚事务、关连接或删临时文件，与用户进程被系统杀掉一样。
   *
   * @remarks
   * 返回时在途请求都已失败，此后的请求也立刻失败，调用方再也碰不到库文件。已经退出时直接返回。
   */
  readonly kill: () => Promise<void>;
  /**
   * 宿主进程自启动以来的峰值常驻内存（US-217 AC#9），见 `rust/src/bin/rx_host_stdio.rs` 的探针一节。
   *
   * @returns 字节数
   */
  readonly peakRss: () => Promise<number>;
}

const requireBinary = (): string => {
  if (existsSync(HOST_BINARY)) return HOST_BINARY;
  throw new Error(
    `the conformance host binary is missing at ${HOST_BINARY}; ` +
      `run \`pnpm nx run rx-adapter-tauri:build-test-host\` (the test-conformance target does this for you)`
  );
};

/**
 * 启动 stdio 宿主进程。
 *
 * @param root - 数据库根目录，宿主会在其下建 `rx-data/`
 * @param env - 追加到宿主进程的环境变量，用于打开宿主自己的测试开关
 *   （目前只有 `RX_HOST_STDIO_PROTOCOL_VERSION`，见 `rust/src/bin/rx_host_stdio.rs`）。
 *   省略即完全继承当前进程的环境。
 * @returns 进程句柄与两个 Tauri API 替身
 */
export function startRustHostProcess(root: string, env?: Readonly<Record<string, string>>): RustHostProcess {
  const child: ChildProcessWithoutNullStreams = spawn(requireBinary(), [root, '--owner', RUST_HOST_WINDOW_LABEL], {
    stdio: 'pipe',
    env: env ? { ...processEnv, ...env } : processEnv
  });
  const pending = new Map<number, PendingRequest>();
  const eventHandlers = new Set<{ readonly handler: (event: { payload: unknown }) => void; readonly target: string }>();
  let nextId = 1;
  let buffer = '';
  let stderr = '';
  let exit: Error | undefined;

  const failAll = (error: Error): void => {
    exit ??= error;
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };

  const dispatch = (line: string): void => {
    const message = JSON.parse(line) as { id?: number; payload?: unknown; event?: unknown; target?: string };
    if (message.event !== undefined) {
      // 按 target 收件，与 tauri 的 `filter_target` 同规则：`emit_to(owner)` 只落到
      // 带同一个 label 的监听者身上。不过滤的话，宿主把事件投给谁就都收得到，
      // 而定向投递恰恰是这条路径上最容易悄悄退化的性质。
      for (const entry of eventHandlers) {
        if (entry.target === message.target) entry.handler({ payload: message.event });
      }
      return;
    }
    const request = typeof message.id === 'number' ? pending.get(message.id) : undefined;
    // 没有对应 promise 的应答说明协议对不上，静默丢弃只会让故障以超时的形式出现在别处。
    if (!request) throw new Error(`the conformance host answered an unknown request: ${line}`);
    pending.delete(message.id as number);
    request.resolve(message.payload);
  };

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    try {
      for (const line of lines) if (line.trim()) dispatch(line);
    } catch (error) {
      // 这里是 stream 的 'data' 回调，异常逃出去就是 uncaught exception：Vitest worker 整个崩掉，
      // 报出来的是一句与协议无关的进程死亡。改成让在途请求带着真实原因失败，
      // 等着它的那条测试就能读到「宿主答了个不认识的 id」这类可诊断的话。
      failAll(error instanceof Error ? error : new Error(String(error)));
      child.kill();
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  // stdin 上的写失败（典型情形：`stop()` 关掉管子之后还有请求在路上，比如
  // `StorageFilesystem.dispose()` 排在微任务里的那条 `file.close`）默认会以
  // `ERR_STREAM_WRITE_AFTER_END` 的形式变成 uncaught exception —— Vitest worker 整个崩掉，
  // 报出来的是一句与被测代码无关的话。与上面 stdout 的处理同理：让在途请求带着真实原因失败。
  child.stdin.on('error', error => failAll(error));
  child.on('exit', code => failAll(new Error(`the conformance host exited with code ${String(code)}: ${stderr}`)));
  child.on('error', error => failAll(error));

  const send = (message: Record<string, unknown>): Promise<unknown> =>
    new Promise((resolveRequest, rejectRequest) => {
      if (exit) {
        rejectRequest(exit);
        return;
      }
      // 管子已关但进程还没报 exit 的那个窗口：直接拒绝，别再往里写。
      if (!child.stdin.writable) {
        rejectRequest(new Error('the conformance host stdin is already closed'));
        return;
      }
      const id = nextId++;
      pending.set(id, { resolve: resolveRequest, reject: rejectRequest });
      child.stdin.write(`${JSON.stringify({ ...message, id })}\n`);
    });

  return {
    // 刻意**不**在这里排队：Tauri 的 `invoke` 是真并发，测试替身一旦替被测代码把请求
    // 串起来，`DesktopSqliteClient` 里的顺序保证就再也验不到了——而那正是这条路径上
    // 最容易回归的性质。
    invoke: (command, args) => send({ command, payload: args.payload }),

    peakRss: async () => {
      const bytes = await send({ probe: 'peakRss' });
      if (typeof bytes !== 'number') throw new Error(`the conformance host has no peak RSS: ${JSON.stringify(bytes)}`);
      return bytes;
    },

    // 真 `listen` 要跨一次 IPC 才落定，而 `DesktopSqliteClient` 正是靠
    // `await client.#awaitSubscription()` 才能保证「open 之后的第一条写入不会漏掉事件」。
    // 同步注册会让那道 await 变成可以随手删掉的死代码——删了套件照样全绿。
    listen: (_event, handler, listenOptions) => {
      const target = listenOptions?.target;
      if (target === undefined) throw new Error('the conformance host listen requires a target');
      const entry = { handler, target };
      return new Promise(resolveListen => {
        setImmediate(() => {
          eventHandlers.add(entry);
          resolveListen(() => {
            eventHandlers.delete(entry);
          });
        });
      });
    },

    stderr: () => stderr,

    stop: () => {
      child.stdin.end();
      child.kill();
    },

    kill: () =>
      new Promise<void>(resolveKill => {
        if (child.exitCode !== null || child.signalCode !== null) {
          resolveKill();
          return;
        }
        // 'exit' 监听按注册顺序触发：上面那个 failAll 先跑，等这里 resolve 时在途请求已全部失败。
        child.once('exit', () => resolveKill());
        child.kill('SIGKILL');
      })
  };
}

/**
 * 用 stdio 宿主进程组装一条与生产同款的桌面传输层。
 *
 * @param root - 数据库根目录
 * @param env - 追加到宿主进程的环境变量，见 {@link startRustHostProcess}
 * @returns 进程句柄、传输层，以及变更通道的健康信号
 */
export function createRustHostTransport(
  root: string,
  env?: Readonly<Record<string, string>>
): {
  process: RustHostProcess;
  transport: DesktopHostTransport;
  /** 变更事件通道上出过的错；正常情况下应为空。 */
  deliveryErrors: () => readonly unknown[];
} {
  const host = startRustHostProcess(root, env);
  const deliveryErrors: unknown[] = [];
  return {
    process: host,
    deliveryErrors: () => deliveryErrors,
    transport: createTauriHostTransport({
      invoke: host.invoke,
      listen: host.listen,
      // stdio 宿主没有窗口，`host.listen` 因此忽略这个字段；填的是生产路径上主窗口的
      // label，好让这条传输层的构造形状与真实接入完全一致。
      target: RUST_HOST_WINDOW_LABEL,
      // 记下来而不是抛出去：这个回调是从 Tauri（这里是 stdin 数据回调）里同步调的，
      // 抛出去只会变成一句与故障无关的 worker 崩溃。攒成数组由 afterAll 断言，
      // 与 Electron 工厂的 `electronHostDeliveryErrors()` 是同一个旁路信号。
      onListenError: error => deliveryErrors.push(error)
    })
  };
}

/**
 * 逻辑库名 → 物理文件路径，与 `rust/src/paths.rs` 的 `DATABASE_DIRECTORY` 保持一致。
 *
 * @param root - 数据库根目录
 * @param databaseName - 应用作用域内的逻辑库名
 * @returns 物理文件路径
 */
export function rustDatabasePath(root: string, databaseName: string): string {
  return join(root, 'rx-data', databaseName);
}
