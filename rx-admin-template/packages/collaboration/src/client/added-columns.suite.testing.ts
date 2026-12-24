/**
 * ADMIN-US-292：给已登记的实体加一个可空字段之后，用新应用打开旧的本机副本。Node 里的 SQLite（`added-columns.spec.ts`）与真实浏览器里的
 * sqlite-wasm（`added-columns.browser.spec.ts`）跑同一份。
 *
 * 旧副本里有主干历史、一条分支与一条没推送的修改；新应用的资产多一个可空字段 `note`。副本怎么建见 `copy-device.testing.ts`。
 */
import { PropertyType, RelationKind, type EntityMetadataOptions, type EntityType } from '@aiao/rx';
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree';
import { firstValueFrom, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commitAll, credentials, idOf, row, rowsOf, type CopyBench, type CopyDevice } from './copy-device.testing.js';
import type { TeamDatabase } from './team-database.js';
import { assetEntities, assetEntitiesWith, planningEntities } from './team-entities.testing.js';
import { insertRecords } from './team.testing.js';

/** 升级前后的注册清单。 */
const before = assetEntities;
export const note = { name: 'note', type: PropertyType.string, displayName: '备注', nullable: true } as const;
const after = assetEntitiesWith([note]);
const order = ['AssetCategory', 'Asset', 'AssetEvent'];

const asset = (name: string, categoryId: string, fields: Record<string, string | null> = {}) =>
  row('Asset', { name, status: '在用', categoryId, ...fields });
export const updateAsset = (database: TeamDatabase, id: string, fields: Record<string, string | null>) =>
  database.writeChanges([{ operation: 'update', entity: 'Asset', id, fields }], order);
const entriesOf = async (database: TeamDatabase) =>
  (await database.tree.diff()).entries.map(entry => [entry.entityId, entry.operation]);

/**
 * 升级前的副本：主干上有一个版本（一个分类、两条资产），分支 `feature` 上有一条没推送的修改（改了甲的名字）。关掉之后交回各条记录。
 */
export async function upgradableCopy(at: CopyDevice, entities: readonly EntityType[]) {
  const database = await at.open(entities);
  const category = row('AssetCategory', { name: '电脑', description: null });
  const [a, b] = [asset('甲', idOf(category)), asset('乙', idOf(category))];
  await insertRecords(database, { ...category, ...a, ...b }, order);
  const base = await commitAll(database, '主干种子');
  const history = (await database.tree.exportCommits({})).commits;
  expect(await database.tree.createBranchFromCommit('feature', base)).toMatchObject({ ok: true });
  await database.switchBranch('feature');
  await updateAsset(database, idOf(a), { name: '甲（改）' });
  await at.close(database);
  return { category: idOf(category), a: idOf(a), b: idOf(b), base, history };
}

/** 一张表的结构：列（名称与类型）、外键与唯一索引的列，各自排序。 */
async function structureOf(database: TeamDatabase) {
  const adapter = await database.rx.getAdapter(database.rx.config.sync.local!.adapter);
  const read = async (sql: string) => (await adapter.rawQuery!(sql)).rows as readonly unknown[][];
  const table = 'assets$asset';
  const columns = await read(`SELECT name, type FROM pragma_table_info('${table}') ORDER BY name`);
  const keys = await read(
    `SELECT "from", "table", "to", on_update, on_delete FROM pragma_foreign_key_list('${table}') ORDER BY "from"`
  );
  const uniques = await read(
    `SELECT l.name, i.name FROM pragma_index_list('${table}') l, pragma_index_info(l.name) i WHERE l."unique" = 1 AND l.origin = 'c' ORDER BY l.name`
  );
  return { columns, keys, uniques };
}

/**
 * 登记这份套件。
 *
 * @param createBench - 每条用例开始时建一组设备，结束时收拾
 */
export function addedColumnsSuite(createBench: () => Promise<CopyBench>): void {
  let bench: CopyBench;
  beforeEach(async () => {
    bench = await createBench();
  });
  afterEach(() => bench.dispose());

  /** 另一台设备：用给定的应用从头载入主干历史。 */
  async function loaded(name: string, entities: readonly EntityType[], history: readonly CommitExchangeRecord[]) {
    const database = await bench.device(name).open(entities);
    const imported = await database.tree.importCommits(history, credentials(await database.tree.status()));
    expect(imported).toMatchObject({ ok: true, headCommitId: history.at(-1)?.commitId });
    return database;
  }

  describe('ADMIN-US-292：旧副本用多了一个可空字段的应用打开', () => {
    it('没推送的修改还在，旧记录的新字段为空；新增、修改、删除都能写，存得成版本', async () => {
      const at = bench.device('col1');
      const { category, a, b } = await upgradableCopy(at, before);

      const upgraded = await at.open(after);
      expect(await upgraded.tree.status()).toMatchObject({ branchId: 'feature', entryCount: 1 });
      expect(await rowsOf(upgraded, 'Asset', [a], 'name')).toEqual([{ id: a, name: '甲（改）' }]);
      expect(await rowsOf(upgraded, 'Asset', [a], 'note')).toEqual([{ id: a, note: null }]);

      const added = asset('丙', category, { note: '新机器' });
      await insertRecords(upgraded, added, order);
      await updateAsset(upgraded, a, { note: '补一句' });
      await upgraded.writeChanges([{ operation: 'delete', entity: 'Asset', id: b }], order);
      expect((await entriesOf(upgraded)).sort()).toEqual(
        [
          [a, 'update'],
          [b, 'delete'],
          [idOf(added), 'insert']
        ].sort()
      );
      expect(await rowsOf(upgraded, 'Asset', [a, idOf(added)], 'note')).toEqual(
        [
          { id: a, note: '补一句' },
          { id: idOf(added), note: '新机器' }
        ].sort((x, y) => x.id.localeCompare(y.id))
      );
      const head = await commitAll(upgraded, '带新字段的版本');
      expect((await upgraded.tree.listCommits({ limit: 1 })).headCommitId).toBe(head);
      expect(await upgraded.tree.status()).toMatchObject({ entryCount: 0 });
    });

    it('切分支：没推送的修改留在自己的分支上，新字段的值不会带到别的分支', async () => {
      const at = bench.device('col2');
      const { a, b } = await upgradableCopy(at, before);

      const upgraded = await at.open(after);
      await updateAsset(upgraded, a, { note: '分支上的备注' });
      await upgraded.switchBranch('main');
      expect(await rowsOf(upgraded, 'Asset', [a], 'name')).toEqual([{ id: a, name: '甲' }]);
      expect(await rowsOf(upgraded, 'Asset', [a], 'note')).toEqual([{ id: a, note: null }]);
      await upgraded.writeChanges([{ operation: 'delete', entity: 'Asset', id: b }], order);

      // 主干上删掉的旧记录在分支上还在：切过去按旧版本的内容写回来
      await upgraded.switchBranch('feature');
      expect(await rowsOf(upgraded, 'Asset', [a], 'note')).toEqual([{ id: a, note: '分支上的备注' }]);
      expect(await rowsOf(upgraded, 'Asset', [a], 'name')).toEqual([{ id: a, name: '甲（改）' }]);
      expect(await rowsOf(upgraded, 'Asset', [b], 'note')).toEqual([{ id: b, note: null }]);
      await upgraded.switchBranch('main');
      expect(await rowsOf(upgraded, 'Asset', [b], 'note')).toEqual([]);
      expect(await upgraded.tree.status()).toMatchObject({ branchId: 'main', entryCount: 1 });
    });

    it('拉取：别的设备填了新字段、删了旧记录的版本导入主干，之后还能接着导入对新字段的修改', async () => {
      const at = bench.device('col3');
      const { a, b, category, base, history } = await upgradableCopy(at, before);

      // 另一台设备用新应用从头载入，再推送两个版本
      const remote = await loaded('col3b', after, history);
      const added = asset('丙', category, { note: '丙的备注' });
      await insertRecords(remote, added, order);
      await updateAsset(remote, a, { note: '第一次' });
      await remote.writeChanges([{ operation: 'delete', entity: 'Asset', id: b }], order);
      const first = await commitAll(remote, '填新字段');
      await updateAsset(remote, a, { note: '第二次' });
      const second = await commitAll(remote, '改新字段');
      const incoming = (await remote.tree.exportCommits({ afterCommitId: base })).commits;
      expect(incoming.map(commit => commit.commitId)).toEqual([first, second]);

      const upgraded = await at.open(after);
      await upgraded.switchBranch('main');
      for (const [index, head] of [first, second].entries()) {
        const imported = await upgraded.tree.importCommits(
          [incoming[index]],
          credentials(await upgraded.tree.status())
        );
        expect(imported).toMatchObject({ ok: true, headCommitId: head });
      }
      expect(await upgraded.tree.status()).toMatchObject({ entryCount: 0 });
      expect(await rowsOf(upgraded, 'Asset', [a], 'note')).toEqual([{ id: a, note: '第二次' }]);
      expect(await rowsOf(upgraded, 'Asset', [b], 'note')).toEqual([]);
      expect(await rowsOf(upgraded, 'Asset', [idOf(added)], 'note')).toEqual([{ id: idOf(added), note: '丙的备注' }]);
    });

    it('放弃修改与恢复旧版本：新字段退回空', async () => {
      const at = bench.device('col4');
      const { a, base } = await upgradableCopy(at, before);

      const upgraded = await at.open(after);
      await upgraded.switchBranch('main');
      await updateAsset(upgraded, a, { note: '要放弃的' });
      const discarded = await upgraded.tree.discard(credentials(await upgraded.tree.status()));
      expect(discarded).toMatchObject({ ok: true, discardedCount: 1 });
      expect(await rowsOf(upgraded, 'Asset', [a], 'note')).toEqual([{ id: a, note: null }]);

      await updateAsset(upgraded, a, { note: '存下的' });
      await commitAll(upgraded, '填新字段');
      const restored = await upgraded.tree.restore({ commitId: base }, credentials(await upgraded.tree.status()));
      expect(restored).toMatchObject({ ok: true });
      expect(await rowsOf(upgraded, 'Asset', [a], 'note')).toEqual([{ id: a, note: null }]);
    });

    it('挂上升级前的工作树：里面没推送的修改不变，新字段可写', async () => {
      const at = bench.device('col5');
      const old = await at.open(before);
      const category = row('AssetCategory', { name: '电脑', description: null });
      await insertRecords(old, category, order);
      const base = await commitAll(old, '主干种子');
      expect(await old.tree.createBranchFromCommit('wt', base)).toMatchObject({ ok: true });
      const worktree = await old.rx.workingTree.checkouts.add('wt');
      await old.rx.workingTree.checkouts.mount(worktree.id);
      const pending = asset('工作树里的资产', idOf(category));
      await insertRecords(old, pending, order);
      await old.rx.workingTree.checkouts.release(worktree.id);
      await at.close(old);

      const upgraded = await at.open(after);
      await upgraded.rx.workingTree.checkouts.mount(worktree.id);
      expect(await entriesOf(upgraded)).toEqual([[idOf(pending), 'insert']]);
      await updateAsset(upgraded, idOf(pending), { note: '工作树里的备注' });
      expect(await rowsOf(upgraded, 'Asset', [idOf(pending)], 'note')).toEqual([
        { id: idOf(pending), note: '工作树里的备注' }
      ]);
      await upgraded.rx.workingTree.checkouts.release(worktree.id);
    });

    it('各种取值类型、唯一字段与单值关联：补出来的列、外键与唯一索引与新建的副本相同；同一版应用重开什么都不做', async () => {
      const every = assetEntitiesWith(
        [
          note,
          { name: 'grade', type: PropertyType.enum, enum: ['a', 'b'], nullable: true },
          { name: 'token', type: PropertyType.uuid, nullable: true },
          { name: 'weight', type: PropertyType.number, nullable: true },
          { name: 'floor', type: PropertyType.integer, nullable: true },
          { name: 'leased', type: PropertyType.boolean, nullable: true },
          { name: 'checkedAt', type: PropertyType.date, nullable: true },
          { name: 'serial', type: PropertyType.string, nullable: true, unique: true, columnName: 'serial_no' }
        ],
        [
          { name: 'spare', kind: RelationKind.MANY_TO_ONE, mappedEntity: 'AssetCategory', nullable: true },
          { name: 'twin', kind: RelationKind.ONE_TO_ONE, mappedEntity: 'Asset', nullable: true }
        ] as EntityMetadataOptions['relations']
      );
      const at = bench.device('col6');
      const { a, b, category } = await upgradableCopy(at, before);
      // 中间隔着一版：先升到只有备注的，再升到全部
      await at.close(await at.open(after));
      const upgraded = await at.open(every);
      const structure = await structureOf(upgraded);
      expect(structure).toEqual(await structureOf(await bench.device('col6b').open(every)));
      expect(structure.columns).toContainEqual(['serial_no', 'TEXT']);

      const values = {
        grade: 'a',
        token: crypto.randomUUID(),
        weight: 1.5,
        floor: 3,
        leased: true,
        checkedAt: '2026-12-24T00:00:00.000Z',
        serial: 'S-1',
        spareId: category,
        twinId: b
      };
      await upgraded.writeChanges([{ operation: 'update', entity: 'Asset', id: a, fields: values }], order);
      expect((await upgraded.readRecords('Asset', [a], Object.keys(values)))[a].fields).toEqual(values);
      await expect(updateAsset(upgraded, b, { serial: 'S-1' })).rejects.toThrow();

      await at.close(upgraded);
      const again = await at.open(every);
      expect(await structureOf(again)).toEqual(structure);
      expect((await again.readRecords('Asset', [a], Object.keys(values)))[a].fields).toEqual(values);
    });

    it('旧副本以只读打开（工作台还没登记新的数据模式）：列照样补上，导入与切分支正常；工作台升级之后以可写重开', async () => {
      const at = bench.device('col7');
      const { a, base, history } = await upgradableCopy(at, before);
      const remote = await loaded('col7b', before, history);
      await updateAsset(remote, a, { name: '甲（远端）' });
      const head = await commitAll(remote, '旧应用改名');
      const incoming = (await remote.tree.exportCommits({ afterCommitId: base })).commits;

      const readOnly = await at.open(after, { readOnly: true });
      expect(await rowsOf(readOnly, 'Asset', [a], 'note')).toEqual([{ id: a, note: null }]);
      await readOnly.switchBranch('main');
      const imported = await readOnly.tree.importCommits(incoming, credentials(await readOnly.tree.status()));
      expect(imported).toMatchObject({ ok: true, headCommitId: head });
      expect(await rowsOf(readOnly, 'Asset', [a], 'name')).toEqual([{ id: a, name: '甲（远端）' }]);
      await readOnly.switchBranch('feature');
      // 实体列表的撤销不经写入口：只读时同样没有可撤销的，直接调用也拒绝
      await expect(readOnly.rx.versionManager.history().undo()).rejects.toMatchObject({ code: 'RX_READ_ONLY' });
      expect(await rowsOf(readOnly, 'Asset', [a], 'name')).toEqual([{ id: a, name: '甲（改）' }]);
      await at.close(readOnly);
      const writable = await at.open(after);
      await updateAsset(writable, a, { note: '升级之后' });
      expect(await rowsOf(writable, 'Asset', [a], 'note')).toEqual([{ id: a, note: '升级之后' }]);
    });

    it('隔了几版才打开、字段这时已经收紧成必填：旧副本照样打开，之后的修改与新增正常', async () => {
      const at = bench.device('col8');
      const { a, category } = await upgradableCopy(at, before);
      const required = assetEntitiesWith([{ ...note, required: true }]);
      const upgraded = await at.open(required);
      await updateAsset(upgraded, a, { note: '补齐' });
      const added = asset('丁', category, { note: '新记录' });
      await insertRecords(upgraded, added, order);
      expect(await upgraded.tree.status()).toMatchObject({ branchId: 'feature', entryCount: 2 });
    });
  });

  /** 旧应用被拦下时的错误。 */
  const refused = { code: 'schema-mismatch', message: '应用有更新，刷新页面后可用' };

  describe('ADMIN-US-292：新旧两个标签页开着同一份副本，新应用写过新字段（AC#8）', () => {
    /** 两页同开：新应用给甲填了备注；旧应用这页知道副本已由新应用打开过。`save` 为真时备注已存成版本。 */
    async function shared(name: string, save: boolean) {
      const at = bench.device(name);
      const copy = await upgradableCopy(at, before);
      const current = await at.open(after);
      await updateAsset(current, copy.a, { note: 'x' });
      if (save) await commitAll(current, '填备注');
      const stale = await at.open(before, { readOnly: false }, () => true);
      return { ...copy, current, stale };
    }
    const noteOf = async (database: TeamDatabase, id: string) =>
      (await database.readRecords('Asset', [id], ['note']))[id]?.fields['note'];

    it('旧应用删除记录：拒绝并提示刷新（否则前值里没有备注，推送整批被拒），记录还在、没有多出修改', async () => {
      const { a, current, stale } = await shared('two1', true);
      const remove = stale.writeChanges([{ operation: 'delete', entity: 'Asset', id: a }], order);
      await expect(remove).rejects.toMatchObject(refused);
      expect(await noteOf(current, a)).toBe('x');
      expect(await entriesOf(current)).toEqual([]);
    });

    it('旧应用在实体列表里删除（不经写入口，单条与批量）：同样拒绝；新增与按字段修改照常，表单里的输入还存得下', async () => {
      const { a, current, stale } = await shared('two6', true);
      const { entityManager, schemaManager } = stale.rx;
      const Asset = schemaManager.getEntityType('Asset', 'assets')!;
      const asset = await firstValueFrom(entityManager.getRepository(Asset).get(a));
      await expect(asset.remove()).rejects.toMatchObject(refused);
      await expect(entityManager.removeMany([asset])).rejects.toMatchObject(refused);
      expect(await entriesOf(current)).toEqual([]);
      Object.assign(asset, { name: '甲（旧应用改）' });
      await asset.save();
      expect(await entriesOf(current)).toEqual([[a, 'update']]);
      expect(await noteOf(current, a)).toBe('x');
    });

    it('旧应用放弃修改或恢复旧版本：拒绝（否则修改没了、放弃的备注却留在表里），没推送的修改还在；新应用照常放弃', async () => {
      const { a, base, current, stale } = await shared('two2', false);
      await expect(stale.tree.discard(credentials(await stale.tree.status()))).rejects.toMatchObject(refused);
      await expect(
        stale.tree.restore({ commitId: base }, credentials(await stale.tree.status()))
      ).rejects.toMatchObject(refused);
      expect(await entriesOf(current)).toEqual([[a, 'update']]);
      expect(await noteOf(current, a)).toBe('x');
      expect(await current.tree.discard(credentials(await current.tree.status()))).toMatchObject({ ok: true });
      expect(await noteOf(current, a)).toBeNull();
    });

    it('旧应用切到别的分支：拒绝（否则这条分支的备注带到那条分支的表里），位置不变；停在原分支不算切换', async () => {
      const { a, current, stale } = await shared('two3', false);
      await expect(stale.switchBranch('main')).rejects.toMatchObject(refused);
      expect(await current.currentBranch()).toBe('feature');
      await stale.switchBranch('feature');
      expect(await noteOf(current, a)).toBe('x');
      await current.switchBranch('main');
      expect(await noteOf(current, a)).toBeNull();
    });

    it('旧应用推送：存成的版本带着新应用填的备注，只读打开时也一样（ADMIN-US-246 AC#7 的推送照常）', async () => {
      const { a, base, current, stale } = await shared('two4', false);
      const readOnly = await bench.open('two4', stale.scope, before, { readOnly: true }, () => true);
      await commitAll(readOnly, '旧应用推送的版本');
      const [version] = (await readOnly.tree.exportCommits({ afterCommitId: base })).commits;
      expect(version.units.map(unit => [unit.entityId, unit.patch, unit.inversePatch])).toEqual([
        [
          a,
          expect.objectContaining({ name: '甲（改）', note: 'x' }),
          expect.objectContaining({ name: '甲', note: null })
        ]
      ]);
      expect(await entriesOf(current)).toEqual([]);
    });

    it.each([
      ['还没重开（可写）', {}],
      ['已转为只读', { readOnly: true }]
    ] as const)(
      '旧应用撤销、重做，%s：拒绝（否则撤掉的是新应用的修改，备注丢了或留错），只读时也没有可撤销的',
      async (_, options) => {
        const { a, current, stale } = await shared('two5', true);
        const page = await bench.open('two5', stale.scope, before, options, () => true);
        const history = page.rx.versionManager.history();
        await updateAsset(current, a, { note: 'y' });
        await expect(history.undo()).rejects.toMatchObject(refused);
        await expect(history.redo()).rejects.toMatchObject(refused);
        expect(await noteOf(current, a)).toBe('y');
        expect(await current.tree.diff()).toMatchObject({
          entries: [{ entityId: a, patch: { note: 'y' }, inversePatch: { note: 'x' } }]
        });
        if (!page.rx.readOnly) return;
        expect(await firstValueFrom(history.undoCount$)).toBe(0);
        expect(await firstValueFrom(history.undoHistories$)).toEqual([]);
      }
    );
  });

  it('ADMIN-US-292 AC#8：副本还没重开（可写）就换了更新的应用：开着的列表随即没有可撤销的，不会点了没反应', async () => {
    const at = bench.device('undo');
    const { a } = await upgradableCopy(at, before);
    let superseded = false;
    const changes = new Subject<void>();
    const page = await at.open(before, { readOnly: false }, () => superseded, changes);
    await updateAsset(page, a, { name: '甲（再改）' });
    const counts: number[] = [];
    const watching = page.rx.versionManager.history().undoCount$.subscribe(count => counts.push(count));
    await vi.waitFor(() => expect(counts.at(-1)).toBe(1));
    superseded = true;
    changes.next();
    expect(counts.at(-1)).toBe(0);
    watching.unsubscribe();
  });

  describe('ADMIN-US-292：旧应用不导入新版本（AC#5）', () => {
    it.each([
      ['新字段', after, (category: string) => asset('丙', category, { note: '丙的备注' })],
      ['新实体', [...assetEntities, ...planningEntities], () => row('Project', { title: '搬迁', active: true })]
    ] as const)('版本里有这个应用没有的%s：不导入，提示刷新，副本保持原样', async (name, entities, make) => {
      const at = bench.device('old1');
      const { base, history, a, category } = await upgradableCopy(at, before);
      const remote = await loaded('old1b', entities, history);
      const added = make(category);
      await insertRecords(remote, added, [added[idOf(added)].entity]);
      await commitAll(remote, `带${name}的版本`);
      const incoming = (await remote.tree.exportCommits({ afterCommitId: base })).commits;

      const old = await at.open(before);
      await old.switchBranch('main');
      await expect(old.tree.importCommits(incoming, credentials(await old.tree.status()))).rejects.toMatchObject(
        refused
      );
      expect((await old.tree.listCommits({ limit: 1 })).headCommitId).toBe(base);
      expect(await old.tree.status()).toMatchObject({ branchId: 'main', entryCount: 0 });
      expect(await rowsOf(old, 'Asset', [a], 'name')).toEqual([{ id: a, name: '甲' }]);
    });
  });
}
