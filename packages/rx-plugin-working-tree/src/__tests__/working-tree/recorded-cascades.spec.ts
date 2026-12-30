import type { EntityMetadata, TransactionExecutor } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import {
  committedCascadesOf,
  loggedUnitsOf,
  recordedCascadesOf,
  undoesLast,
  type RecordedUnit
} from '../../working-tree/recorded-cascades.js';

const METADATA: Readonly<Record<string, Pick<EntityMetadata, 'foreignKeys'>>> = {
  Room: { foreignKeys: [] },
  Goods: {
    foreignKeys: [
      { properties: ['slot'], mappedNamespace: 'public', mappedEntity: 'Room', mappedProperties: ['slot'] }
    ] as unknown as EntityMetadata['foreignKeys']
  }
};

/** 本库里同步过的实体，与提交里有拉来的单元的实体 */
interface Library {
  readonly synced?: readonly string[];
  readonly pulled?: readonly string[];
}

/** 只答两样：同步记录，与提交里拉来的单元属于哪些实体 */
const judgeOf = ({ synced = [], pulled = [] }: Library = {}) => {
  let reads = 0;
  const executor = {
    getRepository: () => ({ find: async () => synced.map(entity => ({ namespace: 'public', entity })) }),
    tableRef: () => 'rx_commit_change_set',
    query: async () => {
      reads++;
      return { rows: pulled.map(entity => ['public', entity]) };
    }
  } as unknown as TransactionExecutor;
  const codec = { resolveTargetMetadata: (entity: string) => METADATA[entity] as EntityMetadata | undefined };
  return {
    judge: recordedCascadesOf(executor, codec),
    isCommitted: committedCascadesOf(executor, codec),
    isLogged: loggedUnitsOf(executor, codec),
    codec,
    readsSoFar: () => reads
  };
};

const unit = (entity: string, patch: RecordedUnit['patch'], origin: RecordedUnit['origin'] = 'local') =>
  ({ namespace: 'public', entity, patch, origin }) satisfies RecordedUnit;

const RENAMED = [unit('Room', { slot: 'B' }), unit('Goods', { slot: 'B' })];

describe('recordedCascadesOf：这一批的级联改动记齐了没有', () => {
  it('都在本机写的：记齐了；写好几批只读一遍库', async () => {
    const { judge, readsSoFar } = judgeOf();
    expect(await judge(RENAMED)).toBe(true);
    expect(await judge(RENAMED)).toBe(true);
    expect(readsSoFar()).toBe(1);
  });

  it.each<[string, Library, readonly RecordedUnit[]]>([
    ['有一条是拉来的', {}, [unit('Room', { slot: 'B' }, 'remote_sync'), unit('Goods', { slot: 'A' })]],
    ['其中一个实体同步过', { synced: ['Room'] }, RENAMED],
    ['提交里有拉来的单元', { pulled: ['Room'] }, RENAMED]
  ])('%s：没记齐', async (_title, library, units) => {
    expect(await judgeOf(library).judge(units)).toBe(false);
  });

  it('同步过的、拉来过的是不相干的实体：不影响', async () => {
    expect(await judgeOf({ synced: ['Note'], pulled: ['Memo'] }).judge(RENAMED)).toBe(true);
  });

  it.each<[string, readonly RecordedUnit[]]>([
    ['只有一条', [unit('Goods', { slot: 'B' })]],
    ['没有谁写外键', [unit('Room', { slot: 'B' }), unit('Goods', { note: 'x' }), unit('Goods', null)]],
    ['实体没注册', [unit('Gone', { slot: 'B' }), unit('Room', { slot: 'B' })]]
  ])('%s：用不着判断，不读库', async (_title, units) => {
    const { judge, readsSoFar } = judgeOf();
    expect(await judge(units)).toBe(false);
    expect(readsSoFar()).toBe(0);
  });
});

describe('照提交写的一批，还要看单元的次序', () => {
  const left = { ...unit('Room', { slot: 'B' }), inversePatch: { slot: 'A' } };
  const attached = { ...unit('Goods', { slot: 'A' }), inversePatch: null };

  it('导入：下级排在让出那个号的上级前面的，不算记齐，也不用读库', async () => {
    const { isCommitted, readsSoFar } = judgeOf();
    expect(await isCommitted([attached, left])).toBe(false);
    expect(readsSoFar()).toBe(0);
    expect(await isCommitted([left, attached])).toBe(true);
    expect(await judgeOf({ pulled: ['Goods'] }).isCommitted([left, attached])).toBe(false);
  });

  it('撤回去：每个提交各看各的次序', () => {
    const { codec } = judgeOf();
    const restored = { ...unit('Goods', null), inversePatch: { slot: 'B' } };
    expect(
      undoesLast(codec, [
        [left, attached],
        [left, restored]
      ])
    ).toBe(true);
    expect(
      undoesLast(codec, [
        [left, attached],
        [restored, left]
      ])
    ).toBe(false);
  });

  it('只有一条的：没有谁带动谁，不算记齐；要核对外键的，一条也要核对', async () => {
    const { judge, isLogged } = judgeOf();
    expect(await judge([attached])).toBe(false);
    expect(await isLogged([attached])).toBe(true);
  });
});
