import type { AiaoRx } from '@aiao/rx';
import { getEntityMetadata } from '@aiao/rx';
import { getDevToolsConnector } from '@aiao/rx-devtools';

let connectedDatabase: AiaoRx | null = null;

/** 将 DevTools 连接到当前数据库；仅开发构建启用，且只授予只读能力。
 *
 * @param database - 当前要检查的商店数据库
 */
export function connectStorefrontDevTools(database: AiaoRx): void {
  if (!import.meta.env.DEV || connectedDatabase === database) return;

  const connector = getDevToolsConnector({ capabilities: 'readonly' });
  if (connectedDatabase !== null) {
    connector.disconnect();
    connectedDatabase = null;
  }
  connector.init(database, getEntityMetadata);
  connectedDatabase = database;
}

/** 断开当前数据库；传入实例时，仅在它仍是活动实例时断开。
 *
 * @param database - 需要断开的数据库；省略时断开当前实例
 */
export function disconnectStorefrontDevTools(database?: AiaoRx): void {
  if (!import.meta.env.DEV || connectedDatabase === null) return;
  if (database !== undefined && connectedDatabase !== database) return;

  getDevToolsConnector().disconnect();
  connectedDatabase = null;
}
