/**
 * 跨语言协议版本绑定（US-210 AC#10）。
 *
 * @remarks
 * 线协议版本号在仓库里有两份：TS 的 `DESKTOP_HOST_PROTOCOL_VERSION` 与 Rust 的
 * `PROTOCOL_VERSION`（`rust/src/protocol.rs`）。两者之间没有任何机械联系——
 * 改了一侧，另一侧的测试一条不红。Rust 侧原有的断言只证明「应答里出现了**它自己的**常量」，
 * 而客户端单测里「host 报 99 则拒连」验的是共享层的拒绝动作，绑不住手抄的那个数字。
 *
 * 这条用例是两个常量之间唯一的机械联系：真的 Rust 进程报上来的版本号，必须等于 TS 这一侧的常量。
 * 断言写成直接比数而不是走 `parseDesktopHostOpenResult`——后者不匹配时也会抛，但抛的是
 * `protocol_violation`，读起来像「宿主坏了」，而这里要说的是「两份常量漂移了」。
 *
 * 这不进一致性套件：套件按后端并行铺开，而本条只对 Rust 宿主成立（Electron host 回的就是
 * 同一个 TS 常量，没有第二份真相源可漂）。
 */

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AiaoRxAdapterDesktopError,
  assertDesktopHostResponse,
  DESKTOP_HOST_PROTOCOL_VERSION,
  DesktopSqliteClient,
  TAURI_DESKTOP_REQUEST_COMMAND,
  type DesktopHostTransport
} from '../src/index.js';
import { createRustHostTransport } from './rust-host-transport.js';

/**
 * Rust 常量的所在文件，与 {@link RUST_PROTOCOL_VERSION_PATTERN} 一起构成两份常量之间的机械链接。
 */
const RUST_PROTOCOL_SOURCE = join(import.meta.dirname, '..', 'rust', 'src', 'protocol.rs');

/**
 * 抓 `pub const PROTOCOL_VERSION: i64 = <n>;`。
 *
 * @remarks
 * 匹配不上要**显式失败**，不能当成「没有这个常量所以跳过」——那样常量一改名，
 * 这条用例就退化成一句空话，而它正是为了盯住改名之后的漂移才存在的。
 * 代价是常量改名必须同步改这里；这是跨语言常量在没有单一真相源时唯一能付的价。
 */
const RUST_PROTOCOL_VERSION_PATTERN = /pub const PROTOCOL_VERSION: i64 = (\d+);/;

/** 命令名的 Rust 侧所在文件。 */
const RUST_COMMANDS_SOURCE = join(import.meta.dirname, '..', 'rust', 'src', 'commands.rs');

/**
 * 抓 `#[tauri::command]` 那个函数的名字。
 *
 * @remarks
 * Tauri 的命令名就是函数名，没有第二处声明可对；renderer 那边是
 * {@link TAURI_DESKTOP_REQUEST_COMMAND} 这个字符串。两者之间没有任何机械联系，
 * 任一侧改名，编译与单测都不会红——只有真正 `invoke` 时才 reject，而那已经在用户机器上了。
 */
const RUST_COMMAND_PATTERN = /#\[tauri::command\]\s*pub async fn (\w+)/;

const withHost = async (
  run: (host: ReturnType<typeof createRustHostTransport>, workspace: string) => Promise<void>,
  env?: Readonly<Record<string, string>>
): Promise<void> => {
  const workspace = await mkdtemp(join(tmpdir(), 'rx-tauri-handshake-'));
  const host = createRustHostTransport(workspace, env);
  try {
    await run(host, workspace);
  } finally {
    host.process.stop();
    await rm(workspace, { recursive: true, force: true });
  }
};

/**
 * 递归列出宿主 app data 根目录下的一切；根不存在时算作空。
 *
 * @remarks
 * 看的是**整个根**而不是 `rx-data/`：只盯那一个子目录的话，一个把库建到别处、或者在
 * 启动时就往根里写点什么的宿主，会一路全绿地通过「一点痕迹都不留」。留痕就是留痕，
 * 落在哪个子目录不改变结论。
 *
 * 根压根不存在也算通过，而且比「建了但为空」更强：`resolve_database_path` 校验通过后才
 * `create_dir_all`，握手挡在它前面时目录根本不会出现，`readdir` 会 ENOENT。把 ENOENT
 * 报成失败，这条用例就变成在盯一个与「有没有留痕」无关的实现细节。
 *
 * @param workspace - 宿主进程的 app data 根目录
 * @returns 根下的全部条目（相对路径）；根不存在时为空数组
 */
const listWorkspace = async (workspace: string): Promise<readonly string[]> => {
  try {
    return await readdir(workspace, { recursive: true });
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'ENOENT') throw error;
    return [];
  }
};

describe('Rust 宿主的协议握手', () => {
  // renderer 实际核对的就是这一条应答（`open` 里那份只是老 renderer 的兜底检查点）。
  // 它同时证明 Rust 侧真的认识 `handshake` 这个 kind——不认识的话回的是 `error`。
  it('handshake 应答里的协议版本等于 TS 这一侧的常量', async () => {
    await withHost(async (host, workspace) => {
      const answered = assertDesktopHostResponse('handshake', await host.transport.request({ kind: 'handshake' }));
      expect(answered.result.protocolVersion).toBe(DESKTOP_HOST_PROTOCOL_VERSION);
      // 无副作用：只握过手的宿主不该在磁盘上建出任何东西。
      expect(await listWorkspace(workspace)).toEqual([]);
    });
  });

  it('open 应答里的协议版本等于 TS 这一侧的常量', async () => {
    await withHost(async host => {
      const opened = assertDesktopHostResponse(
        'open',
        await host.transport.request({
          kind: 'open',
          storage: { engine: 'sqlite', databaseName: 'handshake.sqlite3' }
        })
      );
      expect(opened.result.protocolVersion).toBe(DESKTOP_HOST_PROTOCOL_VERSION);
      assertDesktopHostResponse(
        'close',
        await host.transport.request({ kind: 'close', sessionId: opened.result.sessionId })
      );
    });
  });

  // 上面那条走的是真进程，但它只能证明「跑起来的这个二进制」对得上。源码里的常量与已编译的
  // 二进制之间还隔着一次 `cargo build`：只改了 .rs 还没重编时，上面那条照旧全绿。
  // 这条直接读源码，因此不受编译产物新旧的影响。
  it('Rust 源码里的 PROTOCOL_VERSION 常量等于 TS 这一侧的常量', async () => {
    const source = await readFile(RUST_PROTOCOL_SOURCE, 'utf8');
    const matched = RUST_PROTOCOL_VERSION_PATTERN.exec(source);
    expect(matched, `在 ${RUST_PROTOCOL_SOURCE} 里找不到 ${String(RUST_PROTOCOL_VERSION_PATTERN)}`).not.toBeNull();
    expect(Number(matched?.[1])).toBe(DESKTOP_HOST_PROTOCOL_VERSION);
  });

  // 命令名同样是手抄的两份，而且比版本号更难发现：Tauri 的命令名就是那个函数名，
  // 改掉它编译照过、Rust 测试照绿、TS 单测拿的是 mock 过的 `invoke` 也照绿——
  // 唯一的症状是用户点开应用后每一条请求都被 reject。stdio 测试宿主走的是 `router`，
  // 绕开了 `#[tauri::command]` 那一层，所以连一致性套件都盯不住它。
  it('Rust 的 tauri 命令名等于 renderer invoke 的那个名字', async () => {
    const source = await readFile(RUST_COMMANDS_SOURCE, 'utf8');
    const matched = RUST_COMMAND_PATTERN.exec(source);
    expect(matched, `在 ${RUST_COMMANDS_SOURCE} 里找不到 ${String(RUST_COMMAND_PATTERN)}`).not.toBeNull();
    expect(matched?.[1]).toBe(TAURI_DESKTOP_REQUEST_COMMAND);
  });
});

/**
 * 两端版本真的对不上时的连接行为（US-210 AC#10）。
 *
 * @remarks
 * 宿主进程由 `RX_HOST_STDIO_PROTOCOL_VERSION` 强行报一个不同的版本号。改写只在
 * stdio 测试二进制里，产品代码一行不动——见 `rust/src/bin/rx_host_stdio.rs` 模块头。
 * 它按 JSON 指针 `/result/protocolVersion` 改写，`handshake` 与 `open` 两族应答因此都被盖到。
 *
 * 这组用例盯的是**顺序**：版本协商排在 `open` 之前，所以一次注定失败的连接既不泄漏会话、
 * 也不在磁盘上留下痕迹（AC#10）。两件事都是「握手在前」的推论，任一条变红都说明顺序被动过了。
 */
describe('两端协议版本不一致', () => {
  const MISMATCHED_VERSION = DESKTOP_HOST_PROTOCOL_VERSION + 1;
  const DATABASE_NAME = 'mismatch.sqlite3';
  const mismatchedEnv = { RX_HOST_STDIO_PROTOCOL_VERSION: String(MISMATCHED_VERSION) } as const;

  /** 包一层记录请求的传输层，用来断言握手失败之后**什么也没再发**。 */
  const recording = (
    transport: DesktopHostTransport
  ): { transport: DesktopHostTransport; kinds: readonly string[] } => {
    const kinds: string[] = [];
    return {
      kinds,
      transport: {
        request: payload => {
          kinds.push(payload.kind);
          return transport.request(payload);
        },
        subscribe: listener => transport.subscribe(listener),
        subscriptionReady: () => transport.subscriptionReady?.() ?? Promise.resolve()
      }
    };
  };

  const connectAgainstMismatchedHost = async (
    host: ReturnType<typeof createRustHostTransport>
  ): Promise<{ error: unknown; kinds: readonly string[] }> => {
    const recorded = recording(host.transport);
    const error = await DesktopSqliteClient.connect(recorded.transport, {
      engine: 'sqlite',
      databaseName: DATABASE_NAME
    }).then(
      client => {
        void client.disconnect();
        return undefined;
      },
      (reason: unknown) => reason
    );
    return { error, kinds: recorded.kinds };
  };

  it('连接失败，错误里同时点出两端的版本号', async () => {
    await withHost(async host => {
      const { error } = await connectAgainstMismatchedHost(host);
      expect(error, 'host 报了一个不认识的协议版本，连接却成功了').toBeInstanceOf(AiaoRxAdapterDesktopError);
      const failure = error as AiaoRxAdapterDesktopError;
      expect(failure.code).toBe('protocol_violation');
      // 两个数字都要在消息里：只说「协议不匹配」的话，排查的人还得自己去两个仓位翻常量。
      // 按整段数字比而不是 `toContain`：版本号涨到两位数后，`toContain('1')` 会被 `10` 满足。
      expect(failure.message.match(/\d+/g)).toEqual(
        expect.arrayContaining([String(MISMATCHED_VERSION), String(DESKTOP_HOST_PROTOCOL_VERSION)])
      );
    }, mismatchedEnv);
  });

  it('不按旧协议降级解释，也没走到会开库的那一步', async () => {
    await withHost(async host => {
      const { kinds } = await connectAgainstMismatchedHost(host);
      // 顺序就是这条 AC 的全部：`open` 会建库、开连接、登记会话，版本核对必须排在它前面。
      // 握手一失败就没有第二条请求——连收摊用的 `close` 都不需要，因为 host 上什么都没发生。
      // 这里**不接受**任何「那就退回去直接 open」的兜底：版本号存在的意义正是不许降级。
      expect(kinds).toEqual(['handshake']);
    }, mismatchedEnv);
  });

  it('磁盘上一点痕迹都不留', async () => {
    await withHost(async (host, workspace) => {
      await connectAgainstMismatchedHost(host);
      expect(await listWorkspace(workspace)).toEqual([]);
    }, mismatchedEnv);
  });
});
