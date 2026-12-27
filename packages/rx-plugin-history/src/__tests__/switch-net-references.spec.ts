import { OnDeleteAction, OnUpdateAction, type EntityMetadata } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { compute_switch_branch_actions } from '../switch-branch-actions.js';
import { MemoryBranchHistory, MEMORY_ENTITY, MEMORY_NAMESPACE } from './fixtures/memory-branch-history.js';

const key = MemoryBranchHistory.keyOf;

/** 自引用的外键：`field` 引用另一行的 `mapped` */
const foreignKey = (
  field: string,
  mapped: string,
  onUpdate = OnUpdateAction.CASCADE,
  onDelete = OnDeleteAction.CASCADE
) => ({
  properties: [field],
  mappedEntity: MEMORY_ENTITY,
  mappedNamespace: MEMORY_NAMESPACE,
  mappedProperties: [mapped],
  onUpdate,
  onDelete
});

const metadataOf = (foreignKeys: unknown[], foreignKeyRelations: unknown[] = []): EntityMetadata =>
  ({ namespace: MEMORY_NAMESPACE, foreignKeys, foreignKeyRelations }) as unknown as EntityMetadata;

const BY_CODE = metadataOf([foreignKey('up', 'code')]);

/** 从 `from` 切到 `to`，下级 `child` 写下的字段；不写时为 `undefined` */
const writtenTo = async (
  history: MemoryBranchHistory,
  metadata: EntityMetadata,
  [from, to]: readonly [string, string],
  child = 'p'
) => {
  const readers = { ...history.readers(), findMetadata: () => metadata };
  return (await compute_switch_branch_actions(readers, to, from)).updates.get(key(child));
};

const kept = (patch: Record<string, unknown>) => ({ patch, inversePatch: patch });

const AT = '2026-01-01T00:00:00.000Z';

/** t1 占 `a`、t2 占 `b`，p 挂在 `a` 上 */
const seeded = (): MemoryBranchHistory => {
  const history = new MemoryBranchHistory();
  history.insert('main', 't1', { code: 'a', createdAt: AT });
  history.insert('main', 't2', { code: 'b', createdAt: AT });
  history.insert('main', 'p', { up: 'a', note: 'x', createdAt: AT });
  history.branch('feature', 'main');
  return history;
};

/** t1 改号到 `c`、t2 接手 `a`，p 改回 `a`；p 的两条是本机记下的级联与手工改回 */
const relay = (): MemoryBranchHistory => {
  const history = seeded();
  history.update('feature', 't1', { code: 'c' });
  history.update('feature', 'p', { up: 'c' });
  history.update('feature', 't2', { code: 'a' });
  history.update('feature', 'p', { up: 'a' });
  return history;
};

describe('净变化里没变的外键列', () => {
  it('占着这个号的上级改了号：照写，来回都一样', async () => {
    const history = relay();

    expect(await writtenTo(history, BY_CODE, ['main', 'feature'])).toEqual(kept({ up: 'a' }));
    expect(await writtenTo(history, BY_CODE, ['feature', 'main'])).toEqual(kept({ up: 'a' }));
  });

  it('和别的字段一起：没变的其它字段仍不写', async () => {
    const history = relay();
    history.update('feature', 'p', { note: 'y' });
    history.update('feature', 'p', { note: 'x' });

    expect(await writtenTo(history, BY_CODE, ['main', 'feature'])).toEqual(kept({ up: 'a' }));
  });

  it('旧上级删掉、号由别人接手：照写', async () => {
    const history = seeded();
    history.update('feature', 'p', { up: null });
    history.delete('feature', 't1');
    history.update('feature', 't2', { code: 'a' });
    history.update('feature', 'p', { up: 'a' });

    expect(await writtenTo(history, BY_CODE, ['main', 'feature'])).toEqual(kept({ up: 'a' }));
  });

  it('改号的是别的上级：不写，拉来的值不会被日志盖掉', async () => {
    const history = seeded();
    history.update('feature', 'p', { up: 'b' });
    history.update('feature', 'p', { up: 'a' });
    history.update('feature', 't2', { code: 'z' });

    expect(await writtenTo(history, BY_CODE, ['main', 'feature'])).toBeUndefined();
  });

  it.each([OnUpdateAction.CASCADE, OnUpdateAction.SET_NULL, OnUpdateAction.SET_DEFAULT, OnUpdateAction.RESTRICT])(
    '上级改号时 %s 会动下级或被下级拦住：照写',
    async onUpdate => {
      const metadata = metadataOf([foreignKey('up', 'code', onUpdate)]);

      expect(await writtenTo(relay(), metadata, ['main', 'feature'])).toEqual(kept({ up: 'a' }));
    }
  );

  it('外键在改号时什么也不做：不写', async () => {
    const metadata = metadataOf([foreignKey('up', 'code', OnUpdateAction.NO_ACTION)]);

    expect(await writtenTo(relay(), metadata, ['main', 'feature'])).toBeUndefined();
  });

  it('放回去的列又带动了下级的下级：一层层照写', async () => {
    const metadata = metadataOf([foreignKey('up', 'code'), foreignKey('over', 'up')]);
    const history = seeded();
    history.insert('main', 'q', { over: 'a', createdAt: AT });
    history.branch('deep', 'main');
    history.update('deep', 't1', { code: 'c' });
    history.update('deep', 'p', { up: 'c' });
    history.update('deep', 'q', { over: 'c' });
    history.update('deep', 't2', { code: 'a' });
    history.update('deep', 'p', { up: 'a' });
    history.update('deep', 'q', { over: 'a' });

    expect(await writtenTo(history, metadata, ['main', 'deep'], 'q')).toEqual(kept({ over: 'a' }));
  });

  it('关系外键：上级删掉又用同一个 id 另建，置空过的外键照写回来', async () => {
    const metadata = metadataOf(
      [],
      [{ name: 'parent', mappedEntity: MEMORY_ENTITY, onDelete: OnDeleteAction.SET_NULL }]
    );
    const history = new MemoryBranchHistory();
    history.insert('main', 't1', { createdAt: AT });
    history.insert('main', 'p', { parentId: 't1', createdAt: AT });
    history.branch('feature', 'main');
    history.delete('feature', 't1');
    history.update('feature', 'p', { parentId: null });
    history.insert('feature', 't1', { createdAt: '2026-02-02T00:00:00.000Z' });
    history.update('feature', 'p', { parentId: 't1' });

    expect(await writtenTo(history, metadata, ['main', 'feature'])).toEqual(kept({ parentId: 't1' }));
  });
});
