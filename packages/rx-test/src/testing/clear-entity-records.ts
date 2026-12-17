/**
 * @fileoverview 清空给定实体在当前 AiaoRx 中的全部记录。
 *
 * E2E 与 demo 的「reset」场景用：先查全量再 removeMany，确保后续插入不会冲突。
 *
 * @module @aiao/rx-test/testing/clear-entity-records
 */

import type { AiaoRx, EntityType } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';

/**
 * 删除 `entityType` 在 `rx` 中的所有记录。
 *
 * 若集合为空则 no-op。不会清空 OPFS 等附加存储，只清 entity manager 的行。
 */
export async function clearEntityRecords(rx: AiaoRx, entityType: EntityType): Promise<void> {
  const repo = rx.entityManager.getRepository(entityType);
  const entities = await firstValueFrom(repo.findAll({ where: { combinator: 'and', rules: [] } }));
  if (entities.length > 0) {
    await rx.entityManager.removeMany(entities);
  }
}
