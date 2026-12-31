/**
 * @fileoverview 重放用例的内存假库：唯一索引、CHECK、外键动作都逐行即时执行，与两个真实后端相同。
 *
 * 行写成 `'实体 主键' → 几列`，一眼看得出谁挂在谁下面。
 */
import { matchCheckRuleGroup } from '../../../entity/check-rule-match.js';
import type { EntityMetadata } from '../../../entity/metadata.interface.js';
import { OnDeleteAction, OnUpdateAction } from '../../../entity/relation-types.interface.js';
import type { CurrentRowsReader } from '../../../system/current-rows.js';
import type { UniqueWriteTarget } from '../../../system/temporary-handover.js';
import { uniqueWriteFieldsOf } from '../../../system/unique-handover.js';
import { orderUniqueWrites } from '../../../system/unique-write-order.js';

export type Row = Record<string, unknown>;
/** `'实体 主键'` → 几列 */
export type Rows = Readonly<Record<string, Row>>;

/** 一批净变更：`null` 是删除，带 `+` 的是插入 */
export type Batch = Readonly<Record<string, Row | null>>;

interface Step {
  readonly metadata: EntityMetadata;
  /** 与两个适配器一样，`values` 只有排次序要看的列 */
  readonly row?: { readonly id: string; readonly values: Row; readonly inserted: boolean };
  /** 写下去的全部列 */
  readonly written: Row;
}

interface Removal {
  readonly metadata: EntityMetadata;
  readonly ids: ReadonlySet<string>;
}

type Reference = EntityMetadata['foreignKeys'][number];

const isNull = (value: unknown): boolean => value === null || value === undefined;

export interface ReplayOptions {
  /** 级联改动是不是都记在这一批里 */
  readonly includesCascades?: boolean;
  /** `RESTRICT` 是不是当场就拦；PGlite 如此，SQLite 推迟到提交 */
  readonly restricts?: boolean;
  /** 只数步数的大批量：不逐行查重，也不找下级 */
  readonly countsOnly?: boolean;
  /** 每写一步之后再做一件事，演练触发器一类的意外 */
  readonly afterWrite?: (database: MemoryReplayDatabase) => void;
}

/** 装着几张表的假库 */
export class MemoryReplayDatabase {
  readonly #schema: readonly EntityMetadata[];
  readonly #options: ReplayOptions;
  #lifted: readonly string[] = [];
  readonly rows = new Map<string, Row>();
  /** 一共写了几条语句，级联改动不算 */
  statements = 0;
  /** 没有主键的步骤各在第几条语句之后执行 */
  readonly readBacks: number[] = [];

  constructor(schema: readonly EntityMetadata[], rows: Rows, options: ReplayOptions) {
    this.#schema = schema;
    this.#options = options;
    for (const [key, row] of Object.entries(rows)) this.rows.set(key, { ...row });
  }

  readonly read: CurrentRowsReader = async (metadata, ids, fields) =>
    ids.flatMap(id => {
      const row = this.rows.get(`${metadata.name} ${String(id)}`);
      return row ? [[id, Object.fromEntries(fields.map(field => [field, row[field] ?? null]))] as const] : [];
    });

  /** 照排好的次序写一批 */
  async replay(batch: Batch): Promise<'一次写成' | '从上级到下级'> {
    const { removals, steps } = this.#parse(batch);
    let way: '一次写成' | '从上级到下级' = '一次写成';
    const plan = await orderUniqueWrites(removals, steps, this.read, () => this.#schema);
    const target: UniqueWriteTarget<Removal, Step> = {
      read: this.read,
      includesCascades: this.#options.includesCascades ?? true,
      write: async ({ metadata, row, written }) => {
        if (row) this.#write(`${metadata.name} ${row.id}`, written, row.inserted);
        else this.readBacks.push(this.statements);
      },
      patch: async ({ metadata, id, values }) => this.#write(`${metadata.name} ${String(id)}`, values),
      remove: async ({ metadata }, ids) => ids.forEach(id => this.#remove(`${metadata.name} ${String(id)}`)),
      restrictedBy: error => (error instanceof RestrictedError ? `外键 ${error.message}` : undefined),
      attempt: work => this.#attempt(work),
      mergeLog: async work => {
        way = '从上级到下级';
        await work();
      }
    };
    if ('write' in plan) {
      this.#lift(plan.lifted.map(({ constraint }) => constraint.name));
      await plan.write(target);
      return way;
    }
    this.#lift(plan.lifted.map(({ constraint }) => constraint.name));
    for (const step of plan.order) {
      if ('write' in step) await target.write(step.write);
      else await target.remove(step.removal, step.ids);
    }
    return way;
  }

  async #attempt(work: () => Promise<void>): Promise<void> {
    const before = new Map([...this.rows].map(([key, row]) => [key, { ...row }]));
    try {
      await work();
    } catch (error) {
      this.rows.clear();
      for (const [key, row] of before) this.rows.set(key, row);
      throw error;
    }
  }

  #lift(names: readonly string[]): void {
    this.#lifted = names;
  }

  #metadataOf(name: string): EntityMetadata {
    return this.#schema.find(metadata => metadata.name === name)!;
  }

  #parse(batch: Batch): { readonly removals: Removal[]; readonly steps: Step[] } {
    const entries = Object.entries(batch).map(([key, values]) => {
      const [name, id = ''] = key.replace(/^\+ /, '').split(' ');
      return { metadata: this.#metadataOf(name), id, values, inserted: key.startsWith('+ ') };
    });
    return {
      removals: entries.flatMap(({ metadata, id, values }) => (values ? [] : [{ metadata, ids: new Set([id]) }])),
      steps: entries.flatMap(({ metadata, id, values, inserted }) => {
        if (!values) return [];
        if (id === '') return [{ metadata, written: values }];
        const watched = uniqueWriteFieldsOf(metadata).filter(field => field in values);
        const row = { id, values: Object.fromEntries(watched.map(field => [field, values[field]])), inserted };
        return [{ metadata, row, written: values }];
      })
    };
  }

  #write(key: string, values: Row, inserted = false): void {
    this.statements++;
    if (inserted || this.rows.has(key)) this.#update(key, values);
    this.#options.afterWrite?.(this);
  }

  #update(key: string, values: Row): void {
    const before = this.rows.get(key);
    const after = { ...before, ...values };
    const metadata = this.#metadataOf(key.split(' ')[0]);
    for (const { name, rule } of metadata.checkMap.values()) {
      if (matchCheckRuleGroup(metadata, rule, after) === false)
        throw new Error(`CHECK constraint failed: ${name}（${key}）`);
    }
    this.rows.set(key, after);
    if (this.#options.countsOnly) return;
    this.#expectUnique(metadata, key, after);
    if (before) this.#moveChildren(metadata, before, after);
  }

  #rowsOf(name: string): Array<[key: string, row: Row]> {
    return [...this.rows].filter(([key]) => key.startsWith(`${name} `));
  }

  #expectUnique(metadata: EntityMetadata, key: string, row: Row): void {
    for (const { name, unique, properties = [name] } of metadata.indexMap.values()) {
      if (unique !== true || name === 'id' || this.#lifted.includes(name)) continue;
      const isTaken = this.#rowsOf(metadata.name).some(
        ([other, theirs]) =>
          other !== key && properties.every(field => !isNull(row[field]) && theirs[field] === row[field])
      );
      if (isTaken) throw new Error(`UNIQUE constraint failed: ${metadata.name}.${name}（${key}）`);
    }
  }

  /** 引用着这一行的下级 */
  #childrenOf(parent: EntityMetadata, row: Row): Array<{ readonly key: string; readonly reference: Reference }> {
    return this.#schema.flatMap(({ name, foreignKeys }) =>
      foreignKeys
        .filter(({ mappedEntity }) => mappedEntity === parent.name)
        .flatMap(reference => {
          const { properties, mappedProperties } = reference;
          return this.#rowsOf(name)
            .filter(([, child]) =>
              properties.every((field, index) => !isNull(child[field]) && child[field] === row[mappedProperties[index]])
            )
            .map(([key]) => ({ key, reference }));
        })
    );
  }

  #moveChildren(metadata: EntityMetadata, before: Row, after: Row): void {
    for (const { key, reference } of this.#childrenOf(metadata, before)) {
      const { name, properties, mappedProperties, onUpdate } = reference;
      if (mappedProperties.every(field => before[field] === after[field])) continue;
      if (onUpdate === OnUpdateAction.RESTRICT && this.#options.restricts) throw new RestrictedError(name);
      const isCleared = onUpdate === OnUpdateAction.SET_NULL;
      if (!isCleared && onUpdate !== OnUpdateAction.CASCADE) continue;
      const next = properties.map((field, index) => [field, isCleared ? null : after[mappedProperties[index]]]);
      this.#update(key, Object.fromEntries(next) as Row);
    }
  }

  #remove(key: string): void {
    const row = this.rows.get(key);
    if (!row) return;
    this.rows.delete(key);
    for (const child of this.#childrenOf(this.#metadataOf(key.split(' ')[0]), row)) {
      if (child.reference.onDelete === OnDeleteAction.CASCADE) this.#remove(child.key);
    }
  }
}

/** 还有下级引用着旧值，外键又不让改 */
class RestrictedError extends Error {}
