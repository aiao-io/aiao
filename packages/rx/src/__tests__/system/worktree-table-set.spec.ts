/**
 * @fileoverview 一套业务表（US-314 库内影子表，`system/worktree-table-set.ts`）
 *
 * @remarks
 * 主表集就是现有业务表：它没有「副本」一说，`has()` 对谁都答否，解析器据此给出与引入检出位之前逐字相同的物理名。
 * 可写检出位的表集只给登记过的实体建副本，其余实体（系统表、QueryCache、`log: false` 等）照样落主表集。
 */

import { describe, expect, it } from 'vitest';
import { AiaoRx } from '../../AiaoRx.js';
import { AiaoRxError } from '../../AiaoRxError.js';
import { computeAiaoRxSchemaFingerprint } from '../../backup/schema-fingerprint.js';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import type { EntityGeneratedColumnMetadataOptions } from '../../entity/generated-column.js';
import { PropertyType, SyncType } from '../../entity/metadata-options.interface.js';
import type { EntityStorageOverride } from '../../entity/storage-override.js';
import type { IAiaoRxPlugin } from '../../rx-plugin.js';
import { getEntityMetadata } from '../../rx-utils.js';
import { ACTIVE_BRANCH_KEY } from '../../system/active-branch-guard.js';
import { AiaoRxBranch } from '../../system/branch.js';
import { WorktreeTableSet } from '../../system/worktree-table-set.js';
import type { TransactionExecutor } from '../../transaction/transaction-executor.interface.js';

@Entity({
  name: 'WorktreeTableSetTodo',
  tableName: 'worktree_table_set_todo',
  properties: [{ name: 'title', type: PropertyType.string }]
})
class Todo extends EntityBase {
  title!: string;
}

@Entity({
  name: 'WorktreeTableSetNote',
  namespace: 'notes',
  tableName: 'worktree_table_set_todo',
  properties: [{ name: 'body', type: PropertyType.string }]
})
class Note extends EntityBase {
  body!: string;
}

/** 带 JSON 列的实体：实例级存储声明（`entityStorage`）在它上面加生成列与高级索引（US-314 B2.6 的指纹用例） */
@Entity({
  name: 'WorktreeTableSetItem',
  tableName: 'worktree_table_set_item',
  properties: [{ name: 'ext', type: PropertyType.json, nullable: true }]
})
class StorageItem extends EntityBase {}

describe('WorktreeTableSet', () => {
  it('主表集没有后缀，也不给任何实体建副本', () => {
    expect(WorktreeTableSet.MAIN.suffix).toBeNull();
    expect(WorktreeTableSet.MAIN.isMain).toBe(true);
    expect(WorktreeTableSet.MAIN.has(getEntityMetadata(Todo))).toBe(false);
    expect(WorktreeTableSet.MAIN.has(getEntityMetadata(AiaoRxBranch))).toBe(false);
  });

  it('可写检出位的表集只给登记过的实体建副本', () => {
    const set = WorktreeTableSet.of('wt_a1', [Todo]);

    expect(set.suffix).toBe('wt_a1');
    expect(set.isMain).toBe(false);
    expect(set.has(getEntityMetadata(Todo))).toBe(true);
    expect(set.has(getEntityMetadata(AiaoRxBranch))).toBe(false);
  });

  it('按实体身份（命名空间 + 实体名）认，不按表名：两个命名空间下同表名的实体各算各的', () => {
    const set = WorktreeTableSet.of('wt_a1', [Todo]);

    expect(set.has(getEntityMetadata(Note))).toBe(false);
  });

  it.each(['', 'a1', 'wt_', 'wt_A1', 'wt_a-1', 'wt_a$1', 'wt_0123456789abc', 'WT_a1'])(
    '后缀必须是 wt_ 加 1～12 位小写字母或数字，否则拒绝：%j',
    suffix => {
      expect(() => WorktreeTableSet.of(suffix, [Todo])).toThrow(AiaoRxError);
    }
  );

  // 持有键（US-314 B1.3）：检出位持有分支时写进 `rx_branch.activeKey` 的值。由表集推出，分支表这一行
  // 就同时说清「谁持有」与「是哪一套表」：系统迁移跑在插件装好之前，不靠插件的登记表也能找回每一套表该挂哪条分支。
  it('后缀的形状：wt_ 加 1～12 位小写字母或数字（适配器从目录里认表集用它）', () => {
    expect(WorktreeTableSet.isSuffix('wt_a1')).toBe(true);
    expect(WorktreeTableSet.isSuffix('wt_abcdefghijkl')).toBe(true);
    expect(WorktreeTableSet.isSuffix('wt_abcdefghijklm')).toBe(false);
    expect(WorktreeTableSet.isSuffix('wt_')).toBe(false);
    expect(WorktreeTableSet.isSuffix('wt_A1')).toBe(false);
    expect(WorktreeTableSet.isSuffix('wt_a_1')).toBe(false);
    expect(WorktreeTableSet.isSuffix('todos')).toBe(false);
  });

  it('持有键由表集推出：主表集是主检出位的哨兵，影子表集是 *worktree:<后缀>*', () => {
    expect(WorktreeTableSet.MAIN.holderKey).toBe(ACTIVE_BRANCH_KEY);
    expect(WorktreeTableSet.of('wt_a1', [Todo]).holderKey).toBe('*worktree:wt_a1*');
  });

  it('从持有键读回后缀；主检出位的哨兵与别的形状都读不出', () => {
    expect(WorktreeTableSet.suffixOfHolderKey('*worktree:wt_a1*')).toBe('wt_a1');
    expect(WorktreeTableSet.suffixOfHolderKey(WorktreeTableSet.of('wt_0123456789ab', []).holderKey)).toBe(
      'wt_0123456789ab'
    );
    for (const key of [
      ACTIVE_BRANCH_KEY,
      '*worktree:wt1*',
      '*worktree:wt_A1*',
      '*worktree:wt_0123456789abc*',
      'worktree:wt_a1',
      '*worktree:wt_a1',
      '*worktree:*',
      ''
    ]) {
      expect(WorktreeTableSet.suffixOfHolderKey(key), key).toBeNull();
    }
  });

  // 「本实例的当前分支」= 本实例挂的那套表持有的分支（US-314 B1.4）。主表集照旧按 `activated` 查：
  // 系统迁移补出 `activeKey` 之前的库也得读得到当前分支，而迁移完成后两者等价。
  it('持有的分支怎么查：主表集按 activated，影子表集按持有键', () => {
    expect(WorktreeTableSet.MAIN.heldBranchWhere).toEqual({
      combinator: 'and',
      rules: [{ field: 'activated', operator: '=', value: true }]
    });
    expect(WorktreeTableSet.of('wt_a1', [Todo]).heldBranchWhere).toEqual({
      combinator: 'and',
      rules: [{ field: 'activeKey', operator: '=', value: '*worktree:wt_a1*' }]
    });
  });

  // 本地实体事件按表集路由（US-314 B2.3）：事件带上写落在哪套表（`tableSetSuffix`），实例只收自己挂着那套读得到的
  it('一个实体的写落在哪套表：有副本落本套，没有副本恒落主表集', () => {
    const set = WorktreeTableSet.of('wt_a1', [Todo]);

    expect(set.ownerSuffixOf(getEntityMetadata(Todo))).toBe('wt_a1');
    expect(set.ownerSuffixOf(getEntityMetadata(Note))).toBeUndefined();
    expect(WorktreeTableSet.MAIN.ownerSuffixOf(getEntityMetadata(Todo))).toBeUndefined();
  });

  it('收不收一条事件：有副本的实体只收本套表上的，没有副本的实体只收主表集上的，不认得的实体照收', () => {
    const set = WorktreeTableSet.of('wt_a1', [Todo]);
    const todo = getEntityMetadata(Todo);
    const note = getEntityMetadata(Note);

    expect(set.accepts(todo, 'wt_a1')).toBe(true);
    expect(set.accepts(todo, undefined)).toBe(false);
    expect(set.accepts(todo, 'wt_b2')).toBe(false);
    expect(set.accepts(note, undefined)).toBe(true);
    expect(set.accepts(note, 'wt_a1')).toBe(false);
    expect(WorktreeTableSet.MAIN.accepts(todo, undefined)).toBe(true);
    expect(WorktreeTableSet.MAIN.accepts(todo, 'wt_a1')).toBe(false);
    expect(set.accepts(undefined, 'wt_b2')).toBe(true);
  });

  it('事件的表集标记：落在影子表上带后缀，落在主表集不带这个键', () => {
    const set = WorktreeTableSet.of('wt_a1', [Todo]);

    expect(set.eventTagOf(getEntityMetadata(Todo))).toEqual({ tableSetSuffix: 'wt_a1' });
    expect('tableSetSuffix' in set.eventTagOf(getEntityMetadata(Note))).toBe(false);
    expect('tableSetSuffix' in WorktreeTableSet.MAIN.eventTagOf(getEntityMetadata(Todo))).toBe(false);
  });
});

// 一套可写检出位的表刚建好（US-314 B2.5）：插件在业务表上建的附属对象（全文索引）要在影子表上也建一份
/**
 * 只在 `log` / `checks` / 生成列上有差别的同一个实体（US-314 B2.6 的指纹用例）
 *
 * @remarks
 * `generatedKey` 是生成列取 `ext` 里的哪个键，不给就没有生成列。
 */
const defineFingerprintTodo = (options: { log?: false; checked?: true; generatedKey?: string }) => {
  @Entity({
    name: 'WorktreeFingerprintTodo',
    tableName: 'worktree_fingerprint_todo',
    properties: [
      { name: 'title', type: PropertyType.string },
      { name: 'ext', type: PropertyType.json, nullable: true }
    ],
    ...(options.log === false ? { log: false } : {}),
    ...(options.checked ?
      {
        checks: [
          { name: 'title_present', rule: { combinator: 'and', rules: [{ field: 'title', operator: 'notNull' }] } }
        ]
      }
    : {}),
    ...(options.generatedKey === undefined ?
      {}
    : {
        generatedColumns: [
          {
            name: 'ext_hot',
            expression: { kind: 'jsonScalar', property: 'ext', key: options.generatedKey, dataType: 'string' }
          }
        ]
      })
  })
  class FingerprintTodo extends EntityBase {
    title!: string;
  }
  return FingerprintTodo;
};

describe('WorktreeTableSet.schemaFingerprintOf（US-314 B2.6）', () => {
  it('与声明顺序无关', () => {
    expect(WorktreeTableSet.schemaFingerprintOf([Todo, Note])).toBe(WorktreeTableSet.schemaFingerprintOf([Note, Todo]));
  });

  it('关掉变更日志、加 CHECK 约束都会改变它；备份清单用的结构指纹不看这两样、照旧不变', () => {
    const plain = defineFingerprintTodo({});
    const unlogged = defineFingerprintTodo({ log: false });
    const checked = defineFingerprintTodo({ checked: true });

    expect(computeAiaoRxSchemaFingerprint([unlogged])).toBe(computeAiaoRxSchemaFingerprint([plain]));
    expect(computeAiaoRxSchemaFingerprint([checked])).toBe(computeAiaoRxSchemaFingerprint([plain]));
    expect(WorktreeTableSet.schemaFingerprintOf([unlogged])).not.toBe(WorktreeTableSet.schemaFingerprintOf([plain]));
    expect(WorktreeTableSet.schemaFingerprintOf([checked])).not.toBe(WorktreeTableSet.schemaFingerprintOf([plain]));
  });

  // 影子表按生成列建：指纹不看它的话，实体加了生成列、改了表达式，已开的检出位都不重建，影子表缺那一列
  it('多一条生成列、改生成列的表达式都会改变它；备份清单用的结构指纹不看生成列、照旧不变', () => {
    const plain = defineFingerprintTodo({});
    const generated = defineFingerprintTodo({ generatedKey: 'status' });
    const regenerated = defineFingerprintTodo({ generatedKey: 'grade' });

    expect(computeAiaoRxSchemaFingerprint([generated])).toBe(computeAiaoRxSchemaFingerprint([plain]));
    expect(WorktreeTableSet.schemaFingerprintOf([generated])).not.toBe(WorktreeTableSet.schemaFingerprintOf([plain]));
    expect(WorktreeTableSet.schemaFingerprintOf([regenerated])).not.toBe(
      WorktreeTableSet.schemaFingerprintOf([generated])
    );
  });
});

describe('AiaoRx.worktreeTableSetFingerprint（US-314 B2.6）', () => {
  const tableSet = WorktreeTableSet.of('wt_print', [Todo]);
  const createAiaoRx = (entityStorage?: readonly EntityStorageOverride[]) =>
    new AiaoRx({
      dbName: `worktree-fingerprint-${Math.random().toString(36).slice(2)}`,
      entities: [Todo, Note, StorageItem],
      ...(entityStorage === undefined ? {} : { entityStorage }),
      sync: { local: { adapter: 'noop' }, type: SyncType.None }
    });
  /** `StorageItem` 上取 `ext` 里某个键的生成列 */
  const hot = (key: string): EntityGeneratedColumnMetadataOptions => ({
    name: 'hot',
    expression: { kind: 'jsonScalar', property: 'ext', key, dataType: 'string' }
  });
  const withFingerprint =
    (name: Uncapitalize<string>, fingerprint: (set: WorktreeTableSet) => string) => (): IAiaoRxPlugin => ({
      name,
      install: () => undefined,
      worktreeTableSet: { created: async () => undefined, fingerprint }
    });

  it('没有插件声明钩子时只看成员实体的结构：非成员改了不算', () => {
    expect(createAiaoRx().worktreeTableSetFingerprint(tableSet)).toBe(
      createAiaoRx().worktreeTableSetFingerprint(tableSet)
    );
    const withOtherMembers = createAiaoRx().worktreeTableSetFingerprint(WorktreeTableSet.of('wt_print', [Todo, Note]));
    expect(withOtherMembers).not.toBe(createAiaoRx().worktreeTableSetFingerprint(tableSet));
  });

  it('并上各插件钩子的指纹：钩子交出的是同一个表集，插件的指纹变了它就变，与 use() 的顺序无关', () => {
    const seen: WorktreeTableSet[] = [];
    const first = createAiaoRx();
    first.use(withFingerprint('alpha', set => (seen.push(set), 'a1')));
    first.use(withFingerprint('beta', () => 'b1'));
    const reordered = createAiaoRx();
    reordered.use(withFingerprint('beta', () => 'b1'));
    reordered.use(withFingerprint('alpha', () => 'a1'));
    const changed = createAiaoRx();
    changed.use(withFingerprint('alpha', () => 'a2'));
    changed.use(withFingerprint('beta', () => 'b1'));

    const fingerprint = first.worktreeTableSetFingerprint(tableSet);

    expect(seen).toEqual([tableSet]);
    expect(reordered.worktreeTableSetFingerprint(tableSet)).toBe(fingerprint);
    expect(changed.worktreeTableSetFingerprint(tableSet)).not.toBe(fingerprint);
    expect(createAiaoRx().worktreeTableSetFingerprint(tableSet)).not.toBe(fingerprint);
  });

  // 影子表与主表一样按实例生效的存储元数据建：只改实例级存储声明，已开的检出位也得整套重建，不然影子表缺列、缺索引
  it('只改 entityStorage：成员多一条生成列、改了生成列的表达式、多一条高级索引，指纹都会变', () => {
    const storageSet = WorktreeTableSet.of('wt_print', [StorageItem]);
    const plain = createAiaoRx().worktreeTableSetFingerprint(storageSet);
    const generated = createAiaoRx([{ entity: StorageItem, generatedColumns: [hot('status')] }]);
    const regenerated = createAiaoRx([{ entity: StorageItem, generatedColumns: [hot('grade')] }]);
    const indexed = createAiaoRx([
      { entity: StorageItem, generatedColumns: [hot('status')], indexes: [{ name: 'hot_lookup', properties: ['hot'] }] }
    ]);

    expect(generated.worktreeTableSetFingerprint(storageSet)).not.toBe(plain);
    expect(regenerated.worktreeTableSetFingerprint(storageSet)).not.toBe(
      generated.worktreeTableSetFingerprint(storageSet)
    );
    expect(indexed.worktreeTableSetFingerprint(storageSet)).not.toBe(generated.worktreeTableSetFingerprint(storageSet));
  });

  it('没有 entityStorage、或只给非成员声明时与改前逐字相同：已开的检出位不会因升级整套重建', () => {
    // 改前开检出位时记在登记行上的值
    const recorded = 'f4cc3d8346151805aae66e02d0b3419d60045f9650aac29525d4f1b4b2a8547c';

    expect(createAiaoRx().worktreeTableSetFingerprint(tableSet)).toBe(recorded);
    expect(
      createAiaoRx([{ entity: StorageItem, generatedColumns: [hot('status')] }]).worktreeTableSetFingerprint(tableSet)
    ).toBe(recorded);
  });
});

describe('AiaoRx.notifyWorktreeTableSetCreated', () => {
  const createAiaoRx = () =>
    new AiaoRx({
      dbName: `worktree-hooks-${Math.random().toString(36).slice(2)}`,
      entities: [Todo],
      sync: { local: { adapter: 'noop' }, type: SyncType.None }
    });
  const executor = {} as TransactionExecutor;
  const tableSet = WorktreeTableSet.of('wt_hooks', [Todo]);

  it('按 use() 的顺序调各插件的钩子，交出同一个执行器与表集；没声明钩子的插件跳过', async () => {
    const rx = createAiaoRx();
    const calls: unknown[][] = [];
    const withHook = (name: Uncapitalize<string>) => (): IAiaoRxPlugin => ({
      name,
      install: () => undefined,
      worktreeTableSet: {
        created: async (...args) => {
          calls.push([name, ...args]);
        },
        fingerprint: () => name
      }
    });
    rx.use(withHook('first'));
    rx.use((): IAiaoRxPlugin => ({ name: 'plain', install: () => undefined }));
    rx.use(withHook('second'));

    await rx.notifyWorktreeTableSetCreated(executor, tableSet);

    expect(calls).toEqual([
      ['first', executor, tableSet],
      ['second', executor, tableSet]
    ]);
  });

  it('钩子抛错原样冒出，后面的插件不再调：建表集的那笔事务随之回滚', async () => {
    const rx = createAiaoRx();
    const boom = new Error('附属对象建不出来');
    const later: string[] = [];
    rx.use((): IAiaoRxPlugin => ({
      name: 'failing',
      install: () => undefined,
      worktreeTableSet: { created: () => Promise.reject(boom), fingerprint: () => 'failing' }
    }));
    rx.use((): IAiaoRxPlugin => ({
      name: 'later',
      install: () => undefined,
      worktreeTableSet: {
        created: async () => {
          later.push('called');
        },
        fingerprint: () => 'later'
      }
    }));

    await expect(rx.notifyWorktreeTableSetCreated(executor, tableSet)).rejects.toBe(boom);
    expect(later).toEqual([]);
  });
});
