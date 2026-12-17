import type { AiaoRx } from '@aiao/rx';
import { PropertyType } from '@aiao/rx';
import { sqliteWasmFactory } from '@aiao/rx-adapter-sqlite-wasm/testing';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';

import { Entity, EntityBase } from '@aiao/rx';
import { Board, BoardLabel, Column, Task, TaskLabel } from '../entities/index.js';
import { RELEASE_BOARD_ID, seedReleaseBoardDataset } from '../testing/index.js';

/**
 * 既有库升级重开（US-534 AC#8 / US-540 AC#7 的组合验收）：
 * 同一个持久库先用「非看板实体」建库并写入，断开后再装看板实体与插件重开——
 * 新实体表在既有库上正常创建，既有实体数据不受影响，种子可装载且重开后原样。
 *
 * 用 sqlite-wasm 的真实持久化（idb vfs）跑跨断开重开；迁移路径与触发器重建
 * 必须在真实后端上验收（既有库补建新实体表的先例见记忆）。历史插件由测试工厂登记，
 * 这里只传看板额外需要的搜索插件（重复登记同名插件会让 `plugin:history` 注入失败）。
 */

/** 既有库里的旧实体（非看板命名空间）。 */
@Entity({
  name: 'Note',
  tableName: 'note',
  namespace: 'legacy',
  displayName: '笔记',
  properties: [
    { name: 'title', type: PropertyType.string, displayName: '标题' },
    { name: 'sortOrder', type: PropertyType.string, displayName: '排序键' }
  ]
})
class Note extends EntityBase {
  title!: string;
  sortOrder!: string;
}

describe('既有库升级重开（US-534 AC#8 / US-540 AC#7）', () => {
  it('对照组：同一组实体两次断开重开，每一段的写入都保留', async () => {
    const name = `board-same-${Math.random().toString(36).slice(2)}`;
    const first = await sqliteWasmFactory.createAdapter<{ rx: AiaoRx; disconnect(): Promise<void> }>({
      entities: [Note],
      persistent: true,
      dbName: name
    });
    adapters.push(first);
    await first.rx.entityManager.getRepository(Note).create(
      first.rx.entityManager.instantiate(Note, {
        id: 'd0000000-0000-4000-8000-000000000002',
        title: '对照组笔记',
        sortOrder: 'a0'
      })
    );
    await first.disconnect();

    const second = await sqliteWasmFactory.createAdapter<{ rx: AiaoRx; disconnect(): Promise<void> }>({
      entities: [Note],
      persistent: true,
      dbName: name
    });
    adapters.push(second);
    const notes = await firstValueFrom(
      second.rx.entityManager.getRepository(Note).find({ where: { combinator: 'and', rules: [] } })
    );

    // 第二段再写一条、断开后第三段读：首段写入与重开后的写入都要跨断开保留
    await second.rx.entityManager.getRepository(Note).create(
      second.rx.entityManager.instantiate(Note, {
        id: 'd0000000-0000-4000-8000-000000000003',
        title: '第二阶段笔记',
        sortOrder: 'a1'
      })
    );
    await second.disconnect();

    const third = await sqliteWasmFactory.createAdapter<{ rx: AiaoRx; disconnect(): Promise<void> }>({
      entities: [Note],
      persistent: true,
      dbName: name
    });
    adapters.push(third);
    const notes3 = await firstValueFrom(
      third.rx.entityManager.getRepository(Note).find({ where: { combinator: 'and', rules: [] } })
    );
    expect(notes.map(note => note.title)).toEqual(['对照组笔记']);
    expect(notes3.map(note => note.title)).toEqual(['对照组笔记', '第二阶段笔记']);
  });

  const DB_NAME = `board-upgrade-${Math.random().toString(36).slice(2)}`;
  const adapters: { disconnect(): Promise<void>; rx: AiaoRx }[] = [];

  afterEach(async () => {
    for (const adapter of adapters.splice(0)) {
      await adapter.disconnect().catch(() => undefined);
    }
  });

  it('旧实体先建库写入，断开后装看板实体重开：旧数据原样、种子可装载、再重开不丢', async () => {
    // 第一段：只有旧实体的库
    const legacy = await sqliteWasmFactory.createAdapter<{ rx: AiaoRx; disconnect(): Promise<void> }>({
      entities: [Note],
      persistent: true,
      dbName: DB_NAME
    });
    adapters.push(legacy);
    const legacyRepo = legacy.rx.entityManager.getRepository(Note);
    await legacyRepo.create(
      legacy.rx.entityManager.instantiate(Note, {
        id: 'd0000000-0000-4000-8000-000000000001',
        title: '升级前的旧笔记',
        sortOrder: 'a0'
      })
    );
    await legacy.disconnect();

    // 第二段：装上看板实体与插件重开同一库
    const upgraded = await sqliteWasmFactory.createAdapter<{ rx: AiaoRx; disconnect(): Promise<void> }>({
      entities: [Note, Board, Column, Task, BoardLabel, TaskLabel],
      plugins: [aiaoRxPluginSearch],
      persistent: true,
      dbName: DB_NAME
    });
    adapters.push(upgraded);
    const rx = upgraded.rx;

    // 旧数据不受影响
    const notes = await firstValueFrom(
      rx.entityManager.getRepository(Note).find({ where: { combinator: 'and', rules: [] } })
    );
    expect(notes.map(note => note.title)).toEqual(['升级前的旧笔记']);

    // 新实体可用：装载种子
    await seedReleaseBoardDataset(rx);
    const columns = await firstValueFrom(
      rx.entityManager
        .getRepository(Column)
        .find({ where: { combinator: 'and', rules: [{ field: 'boardId', operator: '=', value: RELEASE_BOARD_ID }] } })
    );
    expect(columns).toHaveLength(4);

    // 重开后实体、顺序与旧数据原样
    await upgraded.disconnect();
    const reopened = await sqliteWasmFactory.createAdapter<{ rx: AiaoRx; disconnect(): Promise<void> }>({
      entities: [Note, Board, Column, Task, BoardLabel, TaskLabel],
      plugins: [aiaoRxPluginSearch],
      persistent: true,
      dbName: DB_NAME
    });
    adapters.push(reopened);
    const columnsAfter = await firstValueFrom(
      reopened.rx.entityManager
        .getRepository(Column)
        .find({ where: { combinator: 'and', rules: [{ field: 'boardId', operator: '=', value: RELEASE_BOARD_ID }] } })
    );
    expect(columnsAfter.map(column => column.title)).toEqual(['To do', 'Doing', 'Done', 'Ideas']);
    const notesAfter = await firstValueFrom(
      reopened.rx.entityManager.getRepository(Note).find({ where: { combinator: 'and', rules: [] } })
    );
    expect(notesAfter.map(note => note.title)).toEqual(['升级前的旧笔记']);
  });
});
