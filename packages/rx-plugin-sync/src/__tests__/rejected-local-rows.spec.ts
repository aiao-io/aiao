/**
 * @fileoverview 结清被拒时照别的分支看行：行数翻倍，要做的事也只翻倍。写回执的事务占着库，几千行逐个比要停好几秒
 */
import {
  Entity,
  EntityBase,
  type EntityType,
  getAiaoRxChangeKey,
  getEntityMetadata,
  OnUpdateAction,
  PropertyType,
  repositoryKey,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import type { BranchReach } from '@aiao/rx-plugin-history';
import { describe, expect, it } from 'vitest';
import { Cascades } from '../rejected-cascades.js';
import { RejectedLocalRows } from '../rejected-local-rows.js';

@Entity({
  name: 'ScaleShelf',
  namespace: 'scale',
  properties: [{ name: 'code', type: PropertyType.string, unique: true }]
})
class ScaleShelf extends EntityBase {}

@Entity({
  name: 'ScaleBox',
  namespace: 'scale',
  properties: [{ name: 'shelf', type: PropertyType.string }],
  foreignKeys: [
    {
      name: 'scale_box_shelf',
      properties: ['shelf'],
      mappedEntity: 'ScaleShelf',
      mappedProperties: ['code'],
      onUpdate: OnUpdateAction.CASCADE
    }
  ]
})
class ScaleBox extends EntityBase {}

const repositoryOf = (entity: EntityType): string => {
  const { namespace, name } = getEntityMetadata(entity);
  return repositoryKey({ namespace, entity: name });
};

const keyOf = (entity: EntityType, entityId: string): string => {
  const { namespace, name } = getEntityMetadata(entity);
  return getAiaoRxChangeKey({ namespace, entity: name, entityId } as never);
};

const patchesOf = (entity: EntityType, count: number, rowOf: (index: number) => object) =>
  new Map(
    Array.from({ length: count }, (_, index) => {
      return [keyOf(entity, String(index)), { patch: rowOf(index), inversePatch: null } as never] as const;
    })
  );

const NOTHING: SwitchVersionActions = { deletes: new Map(), updates: new Map(), inserts: new Map() };

/** 业务表是空的，行都在切过去才新建的里面；`queries` 是问了几次库 */
const branchOf = (inserts: SwitchVersionActions['inserts']) => {
  const seen = { queries: 0 };
  const find = async () => {
    seen.queries += 1;
    return [];
  };
  const executor = { getRepository: () => ({ find }) } as unknown as TransactionExecutor;
  const entities = [ScaleShelf, ScaleBox] as unknown as EntityType[];
  const rows = new RejectedLocalRows(executor, entities, ['main'], new Set()).seenAfter({ ...NOTHING, inserts });
  return { rows, seen };
};

describe('照别的分支看行', () => {
  it('一次找几百个值：每行只换算一次，不和要找的逐个比', async () => {
    const count = 300;
    let conversions = 0;
    const counted = (text: string) => ({
      toString: () => {
        conversions += 1;
        return text;
      }
    });
    const { rows } = branchOf(patchesOf(ScaleBox, count, index => ({ shelf: counted(`架${index}`) })));

    const found = await rows.find(repositoryOf(ScaleBox), {
      shelf: Array.from({ length: count }, (_, index) => counted(`架${index}`))
    });

    expect(found).toHaveLength(count);
    expect(conversions).toBeLessThanOrEqual(count * 2);
  });

  it('几百个上级一起退回编号：下级一起查，不是一个上级查一次', async () => {
    const count = 300;
    const { rows, seen } = branchOf(
      new Map([
        ...patchesOf(ScaleShelf, count, index => ({ code: `新${index}` })),
        ...patchesOf(ScaleBox, count, index => ({ shelf: `新${index}` }))
      ])
    );
    const actions = { ...NOTHING, updates: patchesOf(ScaleShelf, count, index => ({ code: `旧${index}` })) };

    const cascades = await Cascades.along(rows, { id: 'main' } as BranchReach, actions);

    expect(cascades.writeInto(actions)).toHaveLength(count);
    expect(actions.updates.get(keyOf(ScaleBox, '7'))).toMatchObject({ patch: { shelf: '旧7' } });
    expect(seen.queries).toBeLessThan(10);
  });
});
