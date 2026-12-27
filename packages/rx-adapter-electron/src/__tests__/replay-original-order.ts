/**
 * @fileoverview 随机对照里的「旧排法」：只有唯一值先让出后接手、子行先离开父行再删这两条先后要求，绕成一圈就拆索引，拆不了就拒绝。
 *
 * 旧排法写得成的批次，现在必须写成同样的结果。这里另写一份、不调用核心：核心改坏了，两边不会一起变。
 * 模型里没有区间排他、没有表达式索引，也没有大小写不分的索引，这几样不在内。
 */
import type { AiaoRxEntityId, EntityMetadata } from '@aiao/rx';
import type { ModelBatch, ModelRemoval, ModelStep, ModelTarget, Row, Value } from './replay-random-model.js';

/** 绕成一圈、圈上的唯一索引又都被外键引用着 */
export class OriginalOrderRefusal extends Error {}

/** 一格：写一行，或删一行 */
interface Slot {
  readonly metadata: EntityMetadata;
  readonly id: AiaoRxEntityId;
  /** 删掉的为 `null` */
  readonly values: Row | null;
  readonly step?: ModelStep;
}

interface Reference {
  readonly fields: readonly string[];
  readonly parent: string;
  readonly parentFields: readonly string[];
  readonly onDelete?: string;
}

/** 一条先后要求：`first` 在 `then` 之前；带 `index` 的来自唯一值换手 */
interface Edge {
  readonly first: Slot;
  readonly then: Slot;
  readonly index?: string;
}

const referencesOf = (metadata: EntityMetadata): Reference[] => [
  ...metadata.foreignKeyRelations.map(({ name, mappedEntity, onDelete }) => ({
    fields: [`${name}Id`],
    parent: mappedEntity,
    parentFields: ['id'],
    onDelete
  })),
  ...metadata.foreignKeys.map(({ properties, mappedEntity, mappedProperties, onDelete }) => ({
    fields: properties,
    parent: mappedEntity,
    parentFields: mappedProperties,
    onDelete
  }))
];

const uniqueIndexesOf = (metadata: EntityMetadata) =>
  [...metadata.indexMap.values()]
    .filter(({ unique, name }) => unique === true && name !== 'id')
    .map(({ name, properties = [name] }) => ({ name, fields: properties }));

const keyOf = (fields: readonly string[], row: Row | undefined): string | undefined => {
  const values = fields.map(field => row?.[field] ?? null);
  return values.includes(null) ? undefined : JSON.stringify(values);
};

/** 深度优先排一遍；绕成一圈时交回那一圈 */
const walk = (slots: readonly Slot[], edges: readonly Edge[]): { order: Slot[]; cycle?: Edge[] } => {
  const waits = Map.groupBy(edges, ({ then }) => then);
  const order: Slot[] = [];
  const placed = new Set<Slot>();
  const path: Slot[] = [];
  const via: Edge[] = [];
  const place = (slot: Slot): Edge[] | undefined => {
    if (placed.has(slot)) return undefined;
    const depth = path.indexOf(slot);
    if (depth >= 0) return via.slice(depth);
    path.push(slot);
    for (const edge of waits.get(slot) ?? []) {
      via.push(edge);
      const cycle = place(edge.first);
      if (cycle) return cycle;
      via.pop();
    }
    path.pop();
    placed.add(slot);
    order.push(slot);
    return undefined;
  };
  for (const slot of slots) {
    const cycle = place(slot);
    if (cycle) return { order, cycle };
  }
  return { order };
};

/** 照旧排法把一批写进去；排不开时抛 {@link OriginalOrderRefusal} */
export const writeInOriginalOrder = (
  target: ModelTarget,
  { removals, steps }: ModelBatch,
  schema: readonly EntityMetadata[]
): void => {
  const rowsOf = new Map<string, ReadonlyMap<string, Row>>(
    schema.map(metadata => [metadata.name, target.rowsOf(metadata)])
  );
  const isRestricting = (child: ModelRemoval, parent: ModelRemoval): boolean =>
    referencesOf(child.metadata).some(
      ({ parent: name, onDelete }) => onDelete === 'RESTRICT' && name === parent.metadata.name
    );
  const orderedRemovals: ModelRemoval[] = [];
  const visited = new Set<ModelRemoval>();
  const visit = (removal: ModelRemoval): void => {
    if (visited.has(removal)) return;
    visited.add(removal);
    for (const child of removals) if (isRestricting(child, removal)) visit(child);
    orderedRemovals.push(removal);
  };
  removals.forEach(visit);

  const removed = orderedRemovals.flatMap(({ metadata, ids }) =>
    Array.from(ids, (id): Slot => ({ metadata, id, values: null }))
  );
  const writes = steps.map((step): Slot => ({
    metadata: step.metadata,
    id: step.row.id,
    values: step.row.values,
    step
  }));
  const current = ({ metadata, id }: Slot): Row | undefined => rowsOf.get(metadata.name)!.get(String(id));

  /** 一行经每条会连累它的外键挂在哪几行下面 */
  const parentsOf = (metadata: EntityMetadata, row: Row, references = referencesOf(metadata)) =>
    references
      .filter(({ onDelete }) => onDelete === 'CASCADE' || onDelete === 'RESTRICT')
      .flatMap(({ fields, parent, parentFields, onDelete }) => {
        const key = keyOf(fields, row);
        const rows = [...rowsOf.get(parent)!.values()].filter(candidate => keyOf(parentFields, candidate) === key);
        // 按主键以外的列引用的父行，只在要删的行里认
        const known =
          parentFields.join() === 'id' ? rows : rows.filter(({ id }) => removedSlot(parent, id) !== undefined);
        return key === undefined ?
            []
          : known.map(({ id }) => ({ entity: parent, id: String(id), restricts: onDelete === 'RESTRICT' }));
      });
  const removedSlot = (entity: string, id: Value): Slot | undefined =>
    removed.find(slot => slot.metadata.name === entity && String(slot.id) === String(id));

  const edges: Edge[] = [];
  const climbed = new Map<string, { entity: string; id: string }>();
  for (const write of writes) {
    const before = current(write);
    if (!before) continue;
    const after = { ...before, ...write.values };
    const left = referencesOf(write.metadata).filter(({ fields }) => keyOf(fields, before) !== keyOf(fields, after));
    for (const from of parentsOf(write.metadata, before, left)) {
      const above = new Map([[`${from.entity} ${from.id}`, { entity: from.entity, id: from.id }]]);
      for (const { entity, id } of above.values()) {
        climbed.set(`${entity} ${id}`, { entity, id });
        const row = rowsOf.get(entity)!.get(id);
        const metadata = schema.find(({ name }) => name === entity)!;
        for (const parent of row ? parentsOf(metadata, row) : []) above.set(`${parent.entity} ${parent.id}`, parent);
      }
      for (const { entity, id } of above.values()) {
        const slot = removedSlot(entity, id);
        if (slot) edges.push({ first: write, then: slot });
      }
    }
  }
  const held = removed.filter(slot => edges.some(({ then }) => then === slot));
  for (const { entity, id } of climbed.values()) {
    const child = removedSlot(entity, id);
    if (!child || !held.includes(child)) continue;
    for (const parent of parentsOf(child.metadata, current(child)!)) {
      const slot = parent.restricts ? removedSlot(parent.entity, parent.id) : undefined;
      if (slot && slot !== child) edges.push({ first: child, then: slot });
    }
  }
  const slots = [...held, ...writes];
  for (const [metadata, group] of Map.groupBy(slots, slot => slot.metadata)) {
    for (const { name, fields } of uniqueIndexesOf(metadata)) {
      const states = group.map(slot => ({
        slot,
        now: keyOf(fields, current(slot)),
        next: slot.values === null ? undefined : keyOf(fields, { ...current(slot), ...slot.values })
      }));
      for (const { slot, now, next } of states) {
        if (next === undefined || next === now) continue;
        const holders = states.filter(other => other.slot !== slot && other.now === next && other.next !== next);
        edges.push(...holders.map(holder => ({ first: holder.slot, then: slot, index: name })));
      }
    }
  }

  const isReferenced = ({ then, index }: Edge): boolean => {
    const { fields } = uniqueIndexesOf(then.metadata).find(({ name }) => name === index)!;
    return schema.some(({ foreignKeys }) =>
      foreignKeys.some(
        ({ mappedEntity, mappedProperties }) =>
          mappedEntity === then.metadata.name && [...mappedProperties].sort().join() === [...fields].sort().join()
      )
    );
  };
  let remaining = edges;
  let result = walk(slots, remaining);
  const lifted = new Map<EntityMetadata, Set<string>>();
  while (result.cycle) {
    const handovers = result.cycle.filter(({ index }) => index !== undefined);
    const free = handovers.find(edge => !isReferenced(edge));
    if (!free && handovers.length > 0) throw new OriginalOrderRefusal('圈上的唯一索引都被外键引用着');
    const [first] = result.cycle;
    const isLifted = ({ then, index }: Edge): boolean => then.metadata === free?.then.metadata && index === free.index;
    if (free)
      (lifted.get(free.then.metadata) ?? lifted.set(free.then.metadata, new Set()).get(free.then.metadata)!).add(
        free.index!
      );
    remaining = remaining.filter(edge => (free ? !isLifted(edge) : edge !== first));
    result = walk(slots, remaining);
  }
  const rebuilds = [...lifted].map(([metadata, names]) => target.lift(metadata, [...names]));
  for (const { metadata, ids } of orderedRemovals) {
    const early = [...ids].filter(id => !held.some(slot => slot.metadata === metadata && slot.id === id));
    if (early.length > 0) target.remove(metadata, early);
  }
  for (const slot of result.order) {
    if (slot.step) target.write(slot.step);
    else target.remove(slot.metadata, [slot.id]);
  }
  for (const rebuild of rebuilds) rebuild();
};
