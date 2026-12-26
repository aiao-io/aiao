/**
 * V5（ADMIN-US-226 AC#5）的浏览器层：五类定向场景在 sqlite-wasm 上各跑一遍本机重放。Node 层（`src/client/replay-parity.integration.spec.ts`）
 * 已证明同一个 `mergeRecords()` 与检查规则得到的结果和服务端合并预览逐字一致；这里核对的是 sqlite-wasm 的落库形态：重放写入之后
 * 从空间库读回的记录（日期、数字、空值）与合并结果的规范化文本逐字相同，检查不通过的场景不写入、分支不动。
 */
import { getEntityMetadata, type EntityType } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { checkRecords } from '../../../../../../packages/rx-collaboration/src/checks.js';
import { readLocalRecords } from '../../../../../../packages/rx-collaboration/src/client/local-records.testing.js';
import type { TeamDatabase } from '../../../../../../packages/rx-collaboration/src/client/team-database.js';
import {
  assetEntities,
  manifestOf
} from '../../../../../../packages/rx-collaboration/src/client/team-entities.testing.js';
import type { Records, Resolution } from '../../../../../../packages/rx-collaboration/src/model.js';
import { mergeRecords } from '../../../../../../packages/rx-collaboration/src/records.js';
import { systemFieldOf } from '../../../../../../packages/rx-collaboration/src/schema.js';
import { credentials, exchangeRecord, openSpace } from './space.js';

/** 与空间库同一套资产实体生成的数据模式清单（与产品清单 `collaboration-schema.json` 相同，协作包的一致性用例核对）。 */
const schema = manifestOf(assetEntities);
const system = systemFieldOf(schema);
const userId = 'v5-user';

function canonical(records: Records): string {
  return JSON.stringify(
    Object.keys(records)
      .sort()
      .map(id => [
        id,
        records[id].entity,
        Object.keys(records[id].fields)
          .filter(field => !system(records[id].entity, field))
          .sort()
          .map(field => [field, records[id].fields[field] ?? null])
      ])
  );
}

const typeOf = (space: TeamDatabase, entity: string): EntityType =>
  space.rx.config.entities.find(type => getEntityMetadata(type).name === entity)!;

/** 带系统字段的记录（导入的版本里与客户端形成的一样带审计字段）。 */
function stamped(records: Records): Records {
  const now = new Date().toISOString();
  return Object.fromEntries(
    Object.entries(records).map(([id, row]) => [
      id,
      {
        entity: row.entity,
        fields: { createdAt: now, updatedAt: now, createdBy: userId, updatedBy: userId, ...row.fields }
      }
    ])
  );
}

/** 合并结果相对 T 的差异作为一批写进当前分支（整批成功或整批不写），与 Node 层同一做法。 */
async function writeDiff(space: TeamDatabase, target: Records, merged: Records): Promise<void> {
  const manager = space.rx.entityManager;
  const batch = { create: new Map(), update: new Map(), remove: new Map() } as Parameters<typeof manager.mutations>[0];
  const add = (kind: 'create' | 'update' | 'remove', type: EntityType, instance: unknown) => {
    const set = batch[kind].get(type) ?? new Set();
    set.add(instance as never);
    batch[kind].set(type, set);
  };
  for (const id of new Set([...Object.keys(target), ...Object.keys(merged)])) {
    const before = target[id];
    const after = merged[id];
    if (before && after && canonical({ [id]: before }) === canonical({ [id]: after })) continue;
    const type = typeOf(space, (after ?? before).entity);
    if (!before) {
      const fields = Object.fromEntries(Object.entries(after.fields).filter(([field]) => !system(after.entity, field)));
      add('create', type, manager.instantiate(type, { ...fields, id } as never));
      continue;
    }
    const found = await firstValueFrom(manager.getRepository(type).get(id as never));
    if (!after) {
      add('remove', type, found);
      continue;
    }
    for (const [field, value] of Object.entries(after.fields))
      if (!system(after.entity, field)) Object.assign(found as object, { [field]: value });
    add('update', type, found);
  }
  await manager.mutations(batch);
}

interface Scenario {
  name: string;
  base: Records;
  source: Records;
  target: Records;
  resolutions: Resolution[];
}

function scenarios(): Scenario[] {
  const id = () => crypto.randomUUID();
  const category = (name: string) => ({ entity: 'AssetCategory', fields: { name, description: null } });
  const asset = (name: string, categoryId: string, extra: Record<string, unknown> = {}) => ({
    entity: 'Asset',
    fields: {
      name,
      status: '在用',
      purchasePrice: 100.5,
      purchaseDate: '2026-03-04T00:00:00.000Z',
      categoryId,
      ...extra
    }
  });
  const list: Scenario[] = [];
  {
    const [c, x] = [id(), id()];
    const base = { [c]: category(`分类-${c}`), [x]: asset(`资产-${x}`, c) };
    list.push({
      name: 'target-deleted-source-modified',
      base,
      source: { ...base, [x]: asset(`资产-${x}`, c, { status: '维修中' }) },
      target: { [c]: base[c] },
      resolutions: [{ key: `${x}/$record`, choice: 'target' }]
    });
  }
  {
    const [c, x] = [id(), id()];
    const base = { [c]: category(`分类-${c}`), [x]: asset(`资产-${x}`, c) };
    list.push({
      name: 'source-deleted-target-modified',
      base,
      source: { [c]: base[c] },
      target: { ...base, [x]: asset(`资产-${x}`, c, { purchasePrice: 999, purchaseDate: null }) },
      resolutions: [{ key: `${x}/$record`, choice: 'source' }]
    });
  }
  {
    const c = id();
    const base = { [c]: category(`分类-${c}`) };
    list.push({
      name: 'unique-collision',
      base,
      source: { ...base, [id()]: asset(`撞名-${c}`, c) },
      target: { ...base, [id()]: asset(`撞名-${c}`, c) },
      resolutions: []
    });
  }
  {
    const [c, keep] = [id(), id()];
    const base = { [c]: category(`分类-${c}`), [keep]: category(`保留-${keep}`) };
    list.push({
      name: 'dangling-reference',
      base,
      source: { ...base, [id()]: asset(`悬空-${c}`, c) },
      target: { [keep]: base[keep] },
      resolutions: []
    });
  }
  {
    const [c, x] = [id(), id()];
    const base = { [c]: category(`分类-${c}`), [x]: asset(`资产-${x}`, c) };
    list.push({
      name: 'same-field-with-choice',
      base,
      source: {
        ...base,
        [x]: asset(`资产-${x}`, c, { status: '维修中', purchasePrice: 250, purchaseDate: '2026-05-06T00:00:00.000Z' })
      },
      target: { ...base, [x]: asset(`资产-${x}（已盘点）`, c, { status: '闲置' }) },
      resolutions: [{ key: `${x}/status`, choice: 'source' }]
    });
  }
  return list;
}

export async function runV5Browser(): Promise<{ name: string; outcome: string; matches: boolean; detail?: string }[]> {
  const results: { name: string; outcome: string; matches: boolean; detail?: string }[] = [];
  for (const scenario of scenarios()) {
    const space = await openSpace({ userId, teamId: `v5-${crypto.randomUUID()}`, appId: 'assets' }, 'v5');
    try {
      const root = exchangeRecord(crypto.randomUUID(), null, null, '主干起点', {}, {});
      const base = exchangeRecord(crypto.randomUUID(), root.commitId, userId, 'B', {}, stamped(scenario.base));
      const target = exchangeRecord(
        crypto.randomUUID(),
        base.commitId,
        userId,
        'T',
        stamped(scenario.base),
        stamped(scenario.target)
      );
      const imported = await space.tree.importCommits([root, base, target], await credentials(space));
      if (!imported.ok) throw new Error(`import rejected: ${JSON.stringify(imported)}`);
      const created = await space.tree.createBranchFromCommit('replay', target.commitId);
      if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
      await space.switchBranch('replay');
      const stored = () => readLocalRecords(space.rx, space.rx.config.entities, schema);
      const before = await stored();
      const merged = mergeRecords(scenario.base, scenario.source, before, scenario.resolutions, system);
      const checks = checkRecords(schema, merged.records);
      if (checks.length) {
        const status = await space.tree.status();
        const untouched = status.entryCount === 0 && canonical(await stored()) === canonical(before);
        results.push({ name: scenario.name, outcome: 'refused-by-checks', matches: untouched });
        continue;
      }
      await writeDiff(space, before, merged.records);
      const after = await stored();
      const matches = canonical(after) === canonical(merged.records);
      results.push({
        name: scenario.name,
        outcome: 'written',
        matches,
        ...(matches ? {} : { detail: `${canonical(after)}\n!=\n${canonical(merged.records)}` })
      });
    } finally {
      await space.close();
    }
  }
  return results;
}
