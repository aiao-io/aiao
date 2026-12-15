import { Todo } from '@aiao/rx-test/entities';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiaoRxAdapterSqliteBase } from '../AiaoRxAdapterSqliteBase.js';
import type { AdapterFactory } from './adapter-factory.js';

const LISTENER_INIT_ERROR = '[AiaoRxAdapterSqliteBase] Failed to register event listeners';

/** 适配器构造阶段测试：连接/断开、事件监听器注册与初始化失败清理。 */
export function adapterConstructionSuite(factory: AdapterFactory) {
  describe(`AiaoRX SQLite 适配器构造阶段 [${factory.name}]`, () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('不应在子类状态完成初始化前访问 SQLite client 配置', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      let adapter: AiaoRxAdapterSqliteBase | undefined;
      try {
        adapter = await factory.createAdapter<AiaoRxAdapterSqliteBase>({ entities: [Todo] });
      } finally {
        if (adapter) {
          await adapter.rx.disconnectAll();
        }
      }

      expect(consoleErrorSpy.mock.calls.some(([message]) => String(message).includes(LISTENER_INIT_ERROR))).toBe(false);
    });
  });
}
