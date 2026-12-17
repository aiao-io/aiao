/**
 * Tauri 桌面端 DevTools provider 装配（US-905 阶段 2，AC#10 / AC#11 / AC#14 的页内一半）。
 *
 * @remarks
 * 这里只验装配层的三件事，都与 AiaoRx 无关、也都只会在运行时以「看起来没接上」的形态暴露：
 *
 * 1. 文件请求走**注入的** transport，而不是 preload 全局桥接（Tauri 没有那一层）；
 * 2. `files` 与 `settings` 报的 runtime 与 `database` 同源，都是 `tauri`；
 * 3. 页面刷新时 host 文件会话被释放。
 *
 * 真实双窗口那一半在 `apps/dev-rx-tauri-e2e`，本文件不越界去做它。
 */
import { DESKTOP_HOST_PROTOCOL_VERSION, type DesktopHostTransport } from '@aiao/rx-adapter-tauri';
import { createConnectorProviders } from '@aiao/rx-devtools';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectScenarioClockAdvance,
  createDesktopDevToolsProviders,
  DESKTOP_STORAGE_ROOT_DIR,
  resolveDevToolsProviders,
  SCENARIO_CLOCK_ADVANCE_EVENT,
  SCENARIO_CLOCK_ADVANCED_EVENT
} from './setup_rx_desktop';

const read = (file: string): string => readFileSync(resolve(import.meta.dirname, file), 'utf8');

const stripTsComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[^'"`\n]*?\/\/.*$/gm, '');

/** 记录请求种类的假宿主；只答 devtools 文件系统会发的那几种。 */
const createRecordingTransport = (): { kinds: string[]; transport: DesktopHostTransport } => {
  const kinds: string[] = [];
  return {
    kinds,
    transport: {
      request: payload => {
        kinds.push(payload.kind);
        if (payload.kind === 'file.open') {
          return Promise.resolve({
            kind: 'file.open',
            result: { sessionId: 'session-1', protocolVersion: DESKTOP_HOST_PROTOCOL_VERSION }
          });
        }
        // `file.list` 的 result 就是条目数组本身（见 `devtools-desktop-filesystem.ts` 的 `result.map`）。
        if (payload.kind === 'file.list') return Promise.resolve({ kind: 'file.list', result: [] });
        return Promise.resolve({ kind: payload.kind });
      },
      subscribe: () => () => undefined
    }
  };
};

/** 快照用不到的 storage 桩：本文件的用例都不触发 capture。 */
const neverCalledStorage = () => {
  throw new Error('storage MUST NOT be read at assembly time');
};

describe('createDesktopDevToolsProviders', () => {
  beforeEach(() => {
    // happy-dom 的 window 在用例之间是同一个，而装配会挂 pagehide 监听。
    // 不清的话，上一条用例的 filesystem 会跟着这一条的 pagehide 一起 dispose，
    // 断言就会验到一个不属于本用例的会话。
    globalThis.dispatchEvent(new Event('pagehide'));
  });

  it('文件请求走注入的 transport，而不是 preload 全局桥接', async () => {
    const { kinds, transport } = createRecordingTransport();
    const providers = createDesktopDevToolsProviders({ transport, getStorage: neverCalledStorage });

    await providers.nativeFiles.filesystem.list([]);

    // 照抄 Electron 那句无参的 `createDevToolsDesktopFilesystem({ rootDir })` 会编译通过，
    // 但它去读的是 preload 注入的全局键——Tauri 没有 preload，症状要等用户点开文件页才冒出来。
    expect(kinds).toEqual(['file.open', 'file.list']);
  });

  it('与 storage 插件共用同一个逻辑根', () => {
    // 两边各写一个字面量的话，面板与应用会看着两个同名却不同的目录。
    expect(DESKTOP_STORAGE_ROOT_DIR).toBe('files');
  });

  it('装配时不读 storage：快照来源延迟到 capture 那一刻', () => {
    const { transport } = createRecordingTransport();

    // `rx.storage` 要等 `connect()` 才挂上。装配期就读的话，快照拿到的是一个还没连上的
    // storage——而那条错误只会在有人翻诊断快照时才出现。`neverCalledStorage` 一被调用就抛。
    expect(() => createDesktopDevToolsProviders({ transport, getStorage: neverCalledStorage })).not.toThrow();
  });

  it('三个领域报同一个 runtime: tauri（AC#10）', () => {
    const { transport } = createRecordingTransport();
    const ports = createDesktopDevToolsProviders({ transport, getStorage: neverCalledStorage });

    const registry = createConnectorProviders({
      ...ports,
      database: { getAiaoRx: () => undefined, getEntityMetadata: () => undefined, emitEvent: () => undefined }
    });
    const byDomain = new Map(registry.descriptors.map(descriptor => [descriptor.domain, descriptor]));

    // AC#10 的判据是「UI 仅用 runtime: tauri 显示来源」；面板读的就是这三个 descriptor。
    expect(byDomain.get('files')).toMatchObject({ kind: 'native-files', runtime: 'tauri' });
    expect(byDomain.get('settings')).toMatchObject({ kind: 'sqlite', runtime: 'tauri' });
    expect(byDomain.get('database')?.runtime).toBe('tauri');
  });

  it('页面刷新时释放 host 文件会话（AC#14）', async () => {
    const { kinds, transport } = createRecordingTransport();
    const providers = createDesktopDevToolsProviders({ transport, getStorage: neverCalledStorage });
    await providers.nativeFiles.filesystem.list([]);
    kinds.length = 0;

    // 主窗口**刷新**不触发 Rust 的 `WindowEvent::Destroyed`，host 不会自己回收；
    // 没有这条接线，每刷一次泄一条会话——连同它持有的锁，而那把锁没有超时能解开。
    globalThis.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();

    expect(kinds).toContain('file.close');
  });
});

/**
 * US-905 AC#2 的 fake 档装配分叉：provider 源档位决定连接器吃真实桌面端口还是整份 fake
 * registry。真实端口包在 thunk 里，fake 档下**一次都不该装配** —— 装配它会把 pagehide
 * 监听与 host 文件会话都建起来，而 fake 档的本意是连 host 都不碰。
 */
describe('resolveDevToolsProviders（US-905 AC#2 fake 档装配分叉）', () => {
  const neverCalled = (): ReturnType<typeof createDesktopDevToolsProviders> => {
    throw new Error('real providers MUST NOT be assembled under the fake tier');
  };

  it('fake 档返回整份 gear registry，真实端口不装配', async () => {
    const real = vi.fn(neverCalled);
    const resolved = await resolveDevToolsProviders('fake', 'ok', real);

    expect(real).not.toHaveBeenCalled();
    expect(resolved).toHaveProperty('providerRegistry');
    if ('providerRegistry' in resolved) {
      expect(resolved.providerRegistry.descriptors.map(({ domain, kind }) => [domain, kind])).toEqual([
        ['database', 'rx'],
        ['files', 'native-files'],
        ['settings', 'sqlite']
      ]);
    }
  });

  it('fake 档缺场景时按 Rust 侧默认 ok', async () => {
    // Rust 的 plan_from_env 恒填 snapshotScenario（默认 ok），页侧同值兜的是类型上的
    // undefined —— 不是运行时改道。
    const resolved = await resolveDevToolsProviders('fake', undefined, neverCalled);
    expect(resolved).toHaveProperty('providerRegistry');
  });

  it('real 档与未配源档（release 形态）都走真实装配', async () => {
    const { transport } = createRecordingTransport();
    const ports = createDesktopDevToolsProviders({ transport, getStorage: neverCalledStorage });
    const real = vi.fn(() => ports);

    expect(await resolveDevToolsProviders('real', 'ok', real)).toBe(ports);
    expect(await resolveDevToolsProviders(undefined, undefined, real)).toBe(ports);
    expect(real).toHaveBeenCalledTimes(2);
  });

  it('fake 装配经动态 import：fake provider 集合不进 release 桌面 chunk', async () => {
    // 静态 import 的话，打包器消不掉运行时分支，release 包里带着整份 fake provider 集合
    // （settings.clear 答 ok、三领域宣称 1 GiB 限额、files handler 不校验路径），任何能在
    // bootstrap 前跑脚本的东西设一个全局就拿到这套宽松面——#[cfg(dev)] 只剥 Rust 侧。
    // 桌面 chunk 本身是惰性的，静态 import 不会把 fake gear 拉进首屏，但它仍随 release
    // 分发，那正是这条门禁要挡的发布卫生问题。
    const source = stripTsComments(read('setup_rx_desktop.ts'));
    expect(source).toContain("await import('./fake-provider-gear')");
    expect(source).not.toMatch(/^import .*fake-provider-gear/m);
  });
});

describe('connectScenarioClockAdvance（fake 档 expired 场景的显式时钟推进）', () => {
  it('收到推进事件先执行推进、再回执调试窗口：驱动等到回执才发翻页请求', async () => {
    const order: string[] = [];
    let onAdvance: (() => void | Promise<void>) | undefined;
    const listen = vi.fn(async (_event: string, handler: () => void | Promise<void>) => {
      onAdvance = handler;
      return () => undefined;
    });
    const emitTo = vi.fn(async (target: string, event: string) => {
      order.push(`ack → ${target} ${event}`);
    });

    await connectScenarioClockAdvance(() => order.push('advance'), { listen, emitTo });
    expect(listen).toHaveBeenCalledWith(SCENARIO_CLOCK_ADVANCE_EVENT, expect.any(Function));
    expect(order).toEqual([]);

    await onAdvance?.();
    // 两个事件经不同的 IPC 路径投递，到达主窗口的先后没有保证：回执必须在推进执行完之后才发
    expect(order).toEqual(['advance', `ack → rx-devtools ${SCENARIO_CLOCK_ADVANCED_EVENT}`]);
  });

  it('驱动与主窗口的推进 / 回执事件名逐字一致', () => {
    const driver = read('../../src-tauri/devtools_driver.js');
    expect(driver).toContain(`const SCENARIO_CLOCK_ADVANCE_EVENT = '${SCENARIO_CLOCK_ADVANCE_EVENT}';`);
    expect(driver).toContain(`const SCENARIO_CLOCK_ADVANCED_EVENT = '${SCENARIO_CLOCK_ADVANCED_EVENT}';`);
  });
});
