/**
 * @fileoverview `AiaoRxAdapterTauri` 的构造与删库（US-042）：经一条假的宿主传输层验证，不起 Rust 宿主。
 *
 * @remarks
 * 连库、事务与备份恢复由一致性套件在真实宿主上覆盖（`test-conformance`）；这里只钉住适配器自己的那几行：
 * 逻辑库名怎么定、非法库名在构造期就拒、删库发给宿主的是哪条请求、宿主报忙时原样交出错误。
 */

import { AiaoRx, SyncType } from '@aiao/rx';
import {
  AiaoRxAdapterDesktopError,
  DEFAULT_DATABASE_SUFFIX,
  DESKTOP_HOST_PROTOCOL_VERSION
} from '@aiao/rx-adapter-sqlite-core/desktop-host';
import { describe, expect, it } from 'vitest';
import { AiaoRxAdapterTauri } from '../AiaoRxAdapterTauri.js';
import { ADAPTER_NAME } from '../tauri-adapter.interface.js';

/** 假的宿主：握手报当前协议版本，`drop` 按给定的应答回；记下收到的每条请求 */
const fakeHost = (dropAnswer: unknown) => {
  const requests: unknown[] = [];
  const transport = {
    request: async (payload: { readonly kind: string }) => {
      requests.push(payload);
      if (payload.kind === 'handshake')
        return { kind: 'handshake', result: { protocolVersion: DESKTOP_HOST_PROTOCOL_VERSION } };
      return dropAnswer;
    },
    subscribe: () => () => undefined,
    ready: async () => undefined
  };
  return { transport, requests };
};

const instanceOf = (dbName: string): AiaoRx =>
  new AiaoRx({ dbName, entities: [], sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None } });

describe('AiaoRxAdapterTauri', () => {
  it('逻辑库名默认按 dbName 加桌面后缀，给了 databaseName 就用它', () => {
    const { transport } = fakeHost({ kind: 'drop', result: { dropped: false } });
    const rx = instanceOf('tauri-adapter-spec');

    expect(new AiaoRxAdapterTauri(rx, { transport }).databaseName).toBe(
      `${rx.config.dbName}${DEFAULT_DATABASE_SUFFIX}`
    );
    expect(new AiaoRxAdapterTauri(rx, { transport, databaseName: 'chosen.db' }).databaseName).toBe('chosen.db');
  });

  it('逻辑库名越出应用作用域：构造期就以 invalid_database_name 拒绝', () => {
    const { transport } = fakeHost({ kind: 'drop', result: { dropped: false } });

    expect(
      () => new AiaoRxAdapterTauri(instanceOf('tauri-adapter-spec'), { transport, databaseName: '../escape.db' })
    ).toThrow(expect.objectContaining({ code: 'invalid_database_name' }));
  });

  it('删库：没连着时先握手、再向宿主发 drop（SQLite 引擎、本库文件名）；canDropStorage 恒为 true', async () => {
    const { transport, requests } = fakeHost({ kind: 'drop', result: { dropped: true } });
    const adapter = new AiaoRxAdapterTauri(instanceOf('tauri-adapter-spec'), { transport, databaseName: 'drop-me.db' });

    expect(adapter.canDropStorage()).toBe(true);
    // US-009：几个窗口打开的是宿主上同一个库文件，别的窗口离开之后重读得到它写的行
    expect(adapter.seesPeerCommits).toBe(true);
    await expect(adapter.dropStorage()).resolves.toBeUndefined();
    expect(requests).toEqual([
      { kind: 'handshake' },
      { kind: 'drop', storage: { engine: 'sqlite', databaseName: 'drop-me.db' } }
    ]);
  });

  it('宿主上还有会话开着这个库：原样交出宿主的 database_busy', async () => {
    const { transport } = fakeHost({ kind: 'error', code: 'database_busy', message: 'drop-me.db 还开着' });
    const adapter = new AiaoRxAdapterTauri(instanceOf('tauri-adapter-spec'), { transport, databaseName: 'drop-me.db' });

    const failure = adapter.dropStorage();
    await expect(failure).rejects.toBeInstanceOf(AiaoRxAdapterDesktopError);
    await expect(failure).rejects.toMatchObject({ code: 'database_busy' });
  });
});
