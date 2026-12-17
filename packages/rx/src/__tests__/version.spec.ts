import { describe, expect, it } from 'vitest';
import packageJson from '../../package.json' with { type: 'json' };
import { AiaoRx } from '../AiaoRx.js';
import { SyncType } from '../entity/metadata-options.interface.js';
import { RX_DB_NAME_SUFFIX, RX_VERSION } from '../version.js';
import { registerAiaoRxTeardown } from './fixtures/rx-lifecycle.js';

/**
 * 版本常量的两条漂移防线。
 *
 * 这两条断言方向相反，缺一不可：
 * - `RX_VERSION` **必须跟着** `package.json` 走（它是 `rx.version` 的返回值，漂了就是在报假版本）；
 * - `RX_DB_NAME_SUFFIX` **必须永不跟着走**（它进 IndexedDB/OPFS 库名，改一个字符就是让所有既有用户的数据凭空消失）。
 */
const { trackAiaoRx } = registerAiaoRxTeardown();

describe('version 常量', () => {
  it('RX_VERSION 必须与 package.json 一致', () => {
    expect(RX_VERSION).toBe(packageJson.version);
  });

  it('RX_DB_NAME_SUFFIX 永久冻结为 0_1，不得随版本号变化', () => {
    expect(RX_DB_NAME_SUFFIX).toBe('0_1');
  });

  it('dbName 后缀取自冻结常量，与 RX_VERSION 解耦', () => {
    const rx = trackAiaoRx(
      new AiaoRx({
        dbName: 'version-spec',
        entities: [],
        sync: { local: { adapter: 'noop' }, type: SyncType.None }
      })
    );

    expect(rx.config.dbName).toBe('version-spec@0_1');
    // 若后缀仍由 version 推导，这里会随版本号变成 `@0_0_<patch>`
    expect(rx.config.dbName).not.toContain(RX_VERSION.replace(/\./g, '_'));
  });
});
