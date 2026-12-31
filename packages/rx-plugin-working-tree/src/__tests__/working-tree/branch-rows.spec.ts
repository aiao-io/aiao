/**
 * @fileoverview `branch-rows.ts` 与 `committed-unit-index.ts` —— 一行在这条分支上是什么样：提交、条目、旁证各说了算的时候。
 *
 * 真的切分支、真的拉取的整条链路在 `rx-adapter-pglite` 的 `working-tree-sync-entries.spec.ts`；这里的表在内存里。
 */
import {
  AiaoRxChange,
  AiaoRxMigration,
  getAiaoRxChangeEntityIdQueryValues,
  getEntityColumnName,
  getEntityMetadata,
  quoteSqlIdentifier,
  RX_REMOTE_REBIND_NAME,
  type EntityType,
  type TransactionExecutor
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { CommitBranchRef } from '../../commit/commit-branch-ref.entity.js';
import { CommitChangeSet } from '../../commit/commit-change-set.entity.js';
import { Commit } from '../../commit/commit.entity.js';
import { CommittedUnitIndex } from '../../commit/committed-unit-index.js';
import { BranchRows, rowKeyOf } from '../../working-tree/branch-rows.js';
import type { ChangeCaptureSource } from '../../working-tree/capture-runtime.js';
import { WorkingTreeEntry } from '../../working-tree/working-tree-entry.entity.js';
import { createCommitGraphProbe } from '../commit/fixtures/commit-graph-probe.js';
import { fakeTableRef } from '../fixtures/fake-table-ref.js';

type Values = Record<string, unknown>;
type Operation = 'insert' | 'update' | 'delete';
/** 提交里的一个单元：哪一行、做了什么、写了什么 */
type Unit = readonly [entityId: string, operation: Operation, patch?: Values];

const CARD = { namespace: 'public', entity: 'Card' };

/** 清单里的一条；`inversePatch` 不给就是没有旧值 */
const listed = (
  type: ChangeCaptureSource['type'],
  entityId: string,
  inversePatch: Values | null = null
): ChangeCaptureSource => ({
  ...CARD,
  id: null,
  type,
  transactionId: null,
  entityId,
  patch: type === 'DELETE' ? null : { title: '远端的' },
  inversePatch
});
const updated = (entityId: string) => listed('UPDATE', entityId, { title: '远端的旧值' });
const removed = (entityId: string) => listed('DELETE', entityId, { title: '远端的旧值' });

/** 一条 `SELECT … FROM <表> [WHERE "id" IN (…)]`，只认提交目录会发的这几种 */
const answer = (sql: string, rowsOf: (EntityClass: EntityType) => object[]): unknown[][] => {
  const [, selected, table, ids] = /^SELECT (.+) FROM (\S+?)(?: WHERE "id" IN \((.*)\))?$/.exec(sql)!;
  const EntityClass = [Commit, CommitChangeSet].find(candidate => fakeTableRef(candidate) === table)!;
  const rows = rowsOf(EntityClass) as Values[];
  if (selected === 'COUNT(*)') return [[rows.length]];
  const metadata = getEntityMetadata(EntityClass);
  const fields = [...metadata.propertyMap.keys(), ...metadata.foreignKeyNames];
  const fieldOf = (column: string) =>
    fields.find(field => quoteSqlIdentifier(getEntityColumnName(metadata, field)!) === column)!;
  const wanted = ids === undefined ? undefined : new Set(ids.split(', ').map(literal => literal.slice(1, -1)));
  return rows
    .filter(row => !wanted || wanted.has(String(row['id'])))
    .map(row => selected.split(', ').map(column => row[fieldOf(column)] ?? null));
};

/** 内存里的一个库；当前分支是 `main` */
const database = (head: string | null = null) => {
  const probe = createCommitGraphProbe();
  const ref = { id: 'main', headCommitId: head };
  probe.seed(CommitBranchRef, [ref]);
  const statements: string[] = [];
  const log: Pick<AiaoRxChange, 'id' | 'type' | 'namespace' | 'entity' | 'entityId'>[] = [];
  // 日志里的主键按编码存、读回来是解码后的值，和真实的仓库一样
  const findLogged = async ({ where }: { where: { rules: { value: unknown[] }[] } }) => {
    const [ids, types] = where.rules.map(({ value }) => value);
    return log.filter(
      ({ entityId, type }) =>
        ids.includes(getAiaoRxChangeEntityIdQueryValues([entityId]).at(-1)!) && types.includes(type)
    );
  };
  const executor = {
    ...probe.executor,
    query: async (sql: string) => {
      statements.push(sql);
      return { rows: answer(sql, probe.rowsOf), columns: [], rowsAffected: 0 };
    },
    getRepository: (EntityClass: EntityType) =>
      EntityClass === AiaoRxChange ? { find: findLogged } : probe.executor.getRepository(EntityClass)
  } as unknown as TransactionExecutor;
  const index = new CommittedUnitIndex();
  return {
    /** 整张扫过几遍提交单元表 */
    scans: () => statements.filter(sql => sql.endsWith(` FROM ${fakeTableRef(CommitChangeSet)}`)).length,
    /** 改绑过远端，拉取进度清零了 */
    rebound: () => probe.seed(AiaoRxMigration, [{ name: RX_REMOTE_REBIND_NAME }]),
    moveHead: (commitId: string) => void (ref.headCommitId = commitId),
    commit(
      id: string,
      firstParentId: string | null,
      units: readonly Unit[],
      encode = (patch: Values): unknown => patch
    ) {
      probe.seed(Commit, [{ id, firstParentId }]);
      probe.seed(
        CommitChangeSet,
        units.map(([entityId, operation, patch = {}], sequence) => ({
          ...CARD,
          id: `${id}-${sequence}`,
          commitId: id,
          sequence,
          entityId,
          operation,
          patch: encode(patch)
        }))
      );
    },
    entry: (branchId: string, entityId: string, operation: Operation, patch: Values | null = null) =>
      probe.seed(WorkingTreeEntry, [{ ...CARD, branchId, entityId, operation, patch }]),
    /** 本机写下的变更，按给的次序交回 */
    logged: (id: number, type: AiaoRxChange['type'], entityId: AiaoRxChange['entityId'], entity = CARD.entity) =>
      void log.push({ ...CARD, id, type, entity, entityId }),
    /** 这些行在 `main` 上是什么样；`local` 是业务表里现在有的行 */
    async read(sources: readonly ChangeCaptureSource[], local: readonly string[] = [], repeatsRows = false) {
      const present = new Map(local.map(entityId => [rowKeyOf({ ...CARD, entityId }), {}]));
      const rows = await new BranchRows(executor, 'main', index, repeatsRows).read(sources, present);
      return sources.map(source => rows.get(rowKeyOf(source)));
    },
    async has(source: ChangeCaptureSource, local: readonly string[] = [], repeatsRows = false) {
      return (await this.read([source], local, repeatsRows))[0]!.exists;
    }
  };
};

describe('BranchRows：这条分支写过的行', () => {
  it.each([
    ['对象', (patch: Values): unknown => patch],
    ['JSON 文本', (patch: Values): unknown => JSON.stringify(patch)]
  ])('提交里的值从旧到新叠起来，到新建它的那一条为止；补丁读回来是%s', async (_name, encode) => {
    const db = database('c3');
    db.commit(
      'c1',
      null,
      [
        ['edited', 'insert', { title: '一', note: '备注' }],
        ['rebuilt', 'insert', { title: '上一世', note: '上一世的备注' }],
        ['removed', 'insert', { title: '一' }]
      ],
      encode
    );
    db.commit(
      'c2',
      'c1',
      [
        ['edited', 'update', { title: '二' }],
        ['edited', 'update', { title: '三' }],
        ['rebuilt', 'delete'],
        ['removed', 'delete'],
        ['older', 'update', { title: '启用之前就有，提交过一次' }]
      ],
      encode
    );
    db.commit('c3', 'c2', [['rebuilt', 'insert', { title: '这一世' }]], encode);
    expect(await db.read([updated('edited'), updated('rebuilt'), updated('removed'), updated('older')])).toEqual([
      { exists: true, values: { title: '三', note: '备注' } },
      { exists: true, values: { title: '这一世' } },
      { exists: false, values: {} },
      { exists: true, values: { title: '启用之前就有，提交过一次' } }
    ]);
  });

  it('没提交的条目盖在提交上；别的分支的条目不算', async () => {
    const db = database('c1');
    db.commit('c1', null, [
      ['edited', 'insert', { title: '一', note: '备注' }],
      ['removed', 'insert', { title: '一' }],
      ['untouched', 'insert', { title: '一' }]
    ]);
    db.entry('main', 'edited', 'update', { title: '没提交的' });
    db.entry('main', 'removed', 'delete');
    db.entry('main', 'added', 'insert', { title: '没提交的新建' });
    db.entry('side', 'untouched', 'update', { title: '别的分支的' });
    const ids = ['edited', 'removed', 'added', 'untouched'];
    expect(await db.read(ids.map(updated), ids)).toEqual([
      { exists: true, values: { title: '没提交的', note: '备注' } },
      { exists: false, values: {} },
      { exists: true, values: { title: '没提交的新建' } },
      { exists: true, values: { title: '一' } }
    ]);
  });

  it('一次提交都没有：只看条目，不去扫提交单元', async () => {
    const db = database(null);
    db.entry('main', 'added', 'insert', { title: '没提交的新建' });
    expect(await db.read([updated('added')], ['added'])).toEqual([{ exists: true, values: { title: '没提交的新建' } }]);
    expect(db.scans()).toBe(0);
  });

  it('浅历史：父提交不在库里，读到有的那一条为止', async () => {
    const db = database('c9');
    db.commit('c9', '没拉下来的父提交', [['edited', 'update', { title: '九' }]]);
    expect(await db.read([updated('edited')])).toEqual([{ exists: true, values: { title: '九' } }]);
  });
});

describe('BranchRows：这条分支没写过的行，看旁证', () => {
  /** `main` 停在 c1；`side` 从它分出去，多一个提交 */
  const forked = (...units: Unit[]) => {
    const db = database('c1');
    db.commit('c1', null, [['别的行', 'insert', { title: '一' }]]);
    db.commit('s1', 'c1', units);
    return db;
  };

  it('清单说是新建、本地已经有：别的分支带过来的，对这条分支是新的', async () => {
    expect(await forked().has(listed('INSERT', 'x'), ['x'])).toBe(false);
  });

  it('按分区同步的快照会把早就有的行再给一遍：没有谁新建过它，就是早就有的', async () => {
    const db = forked();
    db.entry('side', 'x', 'update', { title: '别的分支改过' });
    expect(await db.has(listed('INSERT', 'x'), ['x'], true)).toBe(true);
  });

  it('按分区同步，别的分支提交里新建过它：对这条分支是新的', async () => {
    expect(await forked(['x', 'insert', { title: '一' }]).has(listed('INSERT', 'x'), ['x'], true)).toBe(false);
  });

  it('按分区同步，几条分支都有它的条目：有一条是新建就算新的，不看先后', async () => {
    const db = forked();
    db.entry('side', 'x', 'insert', { title: '一' });
    db.entry('other', 'x', 'update', { title: '二' });
    expect(await db.has(listed('INSERT', 'x'), ['x'], true)).toBe(false);
  });

  it('改绑远端之后从头重拉，也会再给一遍：没有谁新建过它，就是早就有的', async () => {
    const db = forked();
    db.rebound();
    expect(await db.has(listed('INSERT', 'x'), ['x'])).toBe(true);
    db.entry('side', 'y', 'update', { title: '别的分支改过' });
    expect(await db.has(listed('INSERT', 'y'), ['y'])).toBe(true);
  });

  it('改绑过，别的分支新建过它（提交了，或还没提交）：对这条分支仍是新的', async () => {
    const db = forked(['x', 'insert', { title: '一' }]);
    db.rebound();
    db.entry('side', 'y', 'insert', { title: '一' });
    expect(await db.has(listed('INSERT', 'x'), ['x'])).toBe(false);
    expect(await db.has(listed('INSERT', 'y'), ['y'])).toBe(false);
  });

  it.each([
    ['修改', updated],
    ['删除', removed]
  ])('清单说是%s：本地有，就是早就有的', async (_name, change) => {
    expect(await forked().has(change('x'), ['x'])).toBe(true);
  });

  it('本地没有、什么旁证也没有：照清单当成有，删除是别的分支带过来的', async () => {
    expect(await forked().has(removed('x'))).toBe(true);
  });

  it('本地没有，别的分支新建过它（提交了，或还没提交）：这条分支从来没有它', async () => {
    expect(await forked(['x', 'insert', { title: '一' }]).has(updated('x'))).toBe(false);
    const db = forked();
    db.entry('side', 'x', 'insert', { title: '一' });
    expect(await db.has(updated('x'))).toBe(false);
  });

  it.each([
    ['字符串', 'x'],
    ['整数', 7]
  ])('本地没有，本机对它做的最后一步是删除：这条分支从来没有它（%s主键）', async (_name, id) => {
    const db = forked();
    // 读回来的次序不保证，按变更号认最后一步
    db.logged(5, 'DELETE', id);
    db.logged(2, 'INSERT', id);
    expect(await db.has(removed(String(id)))).toBe(false);
  });

  it('本机删掉又建回来的，或删的是另一张表里主键相同的行：不算', async () => {
    const db = forked();
    db.logged(2, 'DELETE', 'x');
    db.logged(5, 'INSERT', 'x');
    db.logged(6, 'DELETE', 'x', 'List');
    expect(await db.has(removed('x'))).toBe(true);
  });
});

describe('CommittedUnitIndex：扫一次，用到 HEAD 或提交数变了为止', () => {
  it('一页接一页只扫一遍；浅历史补齐、提交、换了 HEAD 之后各重扫一遍，读到的是新的', async () => {
    const db = database('c2');
    db.commit('c2', 'c1', [['edited', 'update', { title: '二' }]]);
    const titleOf = async () => (await db.read([updated('edited')]))[0]!.values;
    expect([await titleOf(), await titleOf(), db.scans()]).toEqual([{ title: '二' }, { title: '二' }, 1]);

    // HEAD 没动，往前补了一条
    db.commit('c1', null, [['edited', 'insert', { title: '一', note: '补齐才有的' }]]);
    expect([await titleOf(), db.scans()]).toEqual([{ title: '二', note: '补齐才有的' }, 2]);

    db.commit('c3', 'c2', [['edited', 'update', { title: '三' }]]);
    db.moveHead('c3');
    expect([await titleOf(), db.scans()]).toEqual([{ title: '三', note: '补齐才有的' }, 3]);

    // 切到停在 c2 的分支：提交数没变，HEAD 变了
    db.moveHead('c2');
    expect([await titleOf(), db.scans()]).toEqual([{ title: '二', note: '补齐才有的' }, 4]);
  });
});
