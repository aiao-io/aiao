/**
 * @fileoverview US-305 红测试共用的 {@link TransactionExecutor} 替身。
 *
 * @remarks
 * 它**不是**内存数据库，而且刻意不长成数据库：`find()` 只认
 * `{ combinator: 'and' | 'or', rules: [...] }` 里这一小撮算子——
 * `'=' | '!=' | 'in' | 'notIn' | 'null' | 'notNull' | '>' | '<='`，外加 `orderBy` / `limit`，
 * 遇到别的**直接抛**。
 *
 * 「只支持一点点、其余抛错」是这个替身能被信任的全部理由。若改成「不认识就返回全部」
 * 或「不认识就返回空」，实现里一条写错的 where 会安静地拿到一个看起来合理的结果集，
 * 测试照常绿——那时这个替身就成了第三份真相，而且是骗人的那份。
 *
 * `>` 与 `orderBy` 是被捕获运行时逼出来的，两者都不是「顺手加的」：`readChangesAfter()`
 * 的水位线条件用 `>`，而 `readChangeWatermark()` 是 `ORDER BY id DESC LIMIT 1`——
 * 不实现排序的话它会安静地返回插入序的第一行，于是水位线永远停在最早那条，
 * 捕获把先前的历史一并认领，而用例全程是绿的。
 *
 * 真实 SQL 行为由 `workingTreeCommitConformanceSuite`（T042/T043）在六个后端上验证。
 */

import type { EntityManager, EntityType, IRepository, RuleGroup, TransactionExecutor } from '@aiao/rx';
import { AiaoRxBranch, getEntityColumnName, getEntityMetadata, quoteSqlIdentifier, WorktreeTableSet } from '@aiao/rx';
import { vi } from 'vitest';
import { CommitChangeSet } from '../../../commit/commit-change-set.entity.js';
import { fakeTableRef } from '../../fixtures/fake-table-ref.js';

interface ProbeRule {
  field: string;
  operator: string;
  value?: unknown;
}

interface ProbeGroup {
  combinator: 'and' | 'or';
  rules: (ProbeGroup | ProbeRule)[];
}

const isGroup = (node: ProbeGroup | ProbeRule): node is ProbeGroup => 'combinator' in node;

/**
 * `'>'` 的两种真实操作数：水位线的数字与 diff keyset 游标的 uuid 字符串。
 *
 * @remarks
 * 跨类型比较**直接抛**而不是返回 `false`：JS 会把 `'10' > 9` 悄悄算成 `true`，
 * 让替身替一条写错的 where 兜住底。两边同类型才比，其余一律炸。
 */
const compareGreaterThan = (field: string, actual: unknown, expected: unknown): boolean => {
  if (actual === null || actual === undefined) return false;
  if (typeof expected === 'number' && typeof actual === 'number') return actual > expected;
  if (typeof expected === 'string' && typeof actual === 'string') return actual > expected;
  throw new Error(
    `commit-graph-probe: '>' on field '${field}' compares ${typeof actual} with ${typeof expected}; ` +
      'only number-with-number and string-with-string are supported'
  );
};

const matchesRule = (row: Record<string, unknown>, rule: ProbeRule): boolean => {
  const actual = row[rule.field];
  switch (rule.operator) {
    case '=':
      return actual === rule.value;
    case '!=':
      return actual !== rule.value;
    case 'in':
      return Array.isArray(rule.value) && rule.value.includes(actual);
    case 'notIn':
      return Array.isArray(rule.value) && !rule.value.includes(actual);
    case 'null':
      return actual === null || actual === undefined;
    case 'notNull':
      return actual !== null && actual !== undefined;
    // 水位线增量（`capture-hook.ts` 的 readChangesAfter）与 diff 的 keyset 游标都只用得上
    // `>`，所以这里也只加 `>`。顺手把六个比较运算符补全的话，替身就开始支持实现并不会
    // 发出的查询形状，而「支持的每一种形状都有人真的在用」正是它敢被信任的前提。
    case '>':
      return compareGreaterThan(rule.field, actual, rule.value);
    // 提交时记分叉点（`commit-fork-point.ts`）沿谱系读回滚状态，每一段是「这条分支上不晚于某个变更 id」。
    // 同样只认数字对数字：`<=` 只出现在变更 id 上
    case '<=':
      if (typeof actual !== 'number' || typeof rule.value !== 'number') {
        throw new Error(`commit-graph-probe: '<=' on field '${rule.field}' supports number-with-number only`);
      }
      return actual <= rule.value;
    default:
      throw new Error(`commit-graph-probe: unsupported operator '${rule.operator}' on field '${rule.field}'`);
  }
};

const matches = (row: Record<string, unknown>, node: ProbeGroup | ProbeRule): boolean => {
  if (!isGroup(node)) return matchesRule(row, node);
  if (node.rules.length === 0) return true;
  return node.combinator === 'and' ?
      node.rules.every(child => matches(row, child))
    : node.rules.some(child => matches(row, child));
};

/** `orderBy` 的一项；替身只按单列比大小，多列排序没有调用方要求过。 */
interface OrderBySpec {
  field: string;
  sort?: 'asc' | 'desc';
}

/**
 * 按 `orderBy` 排一遍命中行
 *
 * @remarks
 * 不排的话，`ORDER BY id DESC LIMIT 1` 会退化成「取插入顺序的第一行」——而
 * `readChangeWatermark()` 正是靠这个形状取最大 change id。替身返回一个**看起来合理的**
 * 旧水位线时，捕获会把水位线之前的历史变更一并当成本次事务的产物，测试照常绿。
 */
const sortRows = <T>(rows: readonly T[], orderBy: readonly OrderBySpec[] | undefined): T[] => {
  const first = orderBy?.[0];
  if (!first) return [...rows];
  const direction = first.sort === 'desc' ? -1 : 1;
  return [...rows].sort((left, right) => {
    const a = (left as Record<string, unknown>)[first.field];
    const b = (right as Record<string, unknown>)[first.field];
    if (a === b) return 0;
    if (typeof a === 'number' && typeof b === 'number') return (a - b) * direction;
    return String(a).localeCompare(String(b)) * direction;
  });
};

/**
 * 往探针里塞一行没有父分支的分支行。
 *
 * @param probe - 布景用的探针
 * @param entityManager - 用于 `instantiate()` 的实体管理器
 * @param branchId - 分支 id；与布景里那一行 ref 的 `branchId` 相同
 *
 * @remarks
 * 真实库里每一行 ref 都配一行分支行。`writeCommit` 记分叉点时要沿父链走（US-314），只布 ref 不布分支行的场景
 * 会在那一步报「分支不在库里」——那是布景缺了一行，不是实现的错。
 */
export function seedRootBranch(probe: CommitGraphProbe, entityManager: EntityManager, branchId: string): void {
  const branch = entityManager.instantiate(AiaoRxBranch);
  branch.id = branchId;
  branch.activated = true;
  branch.local = true;
  branch.remote = false;
  branch.parentId = null;
  branch.fromChangeId = null;
  probe.seed(AiaoRxBranch, [branch]);
}

/** 一次 `find()` 的原样记录，供断言「查了哪张表、用了什么条件」。 */
export interface ProbeFindCall {
  readonly entity: string;
  readonly where: RuleGroup;
}

export interface CommitGraphProbe {
  readonly executor: TransactionExecutor;
  /** 按调用顺序记下全部 `find()` */
  readonly finds: ProbeFindCall[];
  /** 经 `executor.query()` 发出的原始语句 */
  readonly statements: string[];
  /**
   * executor 上**每一次**调用的类型标记，按发生顺序。
   *
   * @remarks
   * `finds` 与 `statements` 各自成序，两者之间却没有先后：一个「先发 UPDATE 再读回来」的
   * 实现与一个「先读一遍再发 UPDATE」的实现，在那两个数组上留下的痕迹一模一样，而两者的
   * 区别正是并发下号会不会撞（见 `activation-state.ts` › `allocateBranchGeneration`）。
   *
   * 每一个入口都记，不挑着记：漏掉的那几个会让 `toEqual([...])` 这种全序断言在别人加了一次
   * 调用之后依然通过，而全序断言的全部价值就是不通过。
   */
  readonly trace: string[];
  /** 经 `saveMany()` 落库的行，按调用顺序摊平 */
  readonly saved: InstanceType<EntityType>[];
  /** 往某张表里塞行（测试布景用） */
  seed(EntityClass: EntityType, rows: readonly object[]): void;
  /** 读某张表当前的行 */
  rowsOf(EntityClass: EntityType): object[];
}

/** {@link createCommitGraphProbe} 的可调项。 */
export interface CommitGraphProbeOptions {
  /** `executor.query()` 的固定 `rowsAffected`；CAS 命中与否由它决定。默认 0（未命中） */
  readonly rowsAffected?: number;
  /** 覆盖写入行为，用于「INSERT 撞唯一约束」这一支 */
  readonly saveMany?: (entities: InstanceType<EntityType>[]) => Promise<InstanceType<EntityType>[]>;
  /**
   * 每条 `executor.query()` 发出之后的旁路钩子，拿得到语句与各表当前的行，交回这条语句读到的行。
   *
   * @remarks
   * 替身**不执行 SQL 写入**：钩子不是解释器的入口，而是让**布景**为它认得的那一条
   * 语句补上行的变化、并替它答出结果。谁需要哪条语句留下痕迹，谁自己在自己的布景里写，
   * 替身照旧什么都不懂——没挂钩子、或钩子不认得这一条时，交回去的仍是空结果集。
   *
   * 逼出它的是 `allocateBranchGeneration`：那条 `SET seq = seq + 1` 把加法交给库做，
   * 紧跟着的 SELECT 又把号从库里取回来（见 `activation-state.ts`），于是替身这边单调源永远
   * 停在原地、读回来的永远是 0 行，而下游那几个建分支的用例断言的恰恰是「单调源真的往前走了
   * 一格」。把这两条认进替身里就等于开始长成数据库——语句形状换一种它就得多认一种，
   * `@fileoverview` 里那条「只支持一点点」立刻失守。
   */
  readonly onQuery?: (sql: string, rowsOf: (EntityClass: EntityType) => object[]) => unknown[][];
  /** 本事务落在哪一套业务表上；默认主表集。给影子表集的布景模拟挂在可写检出位上的实例（US-314 B1.4） */
  readonly tableSet?: WorktreeTableSet;
}

/** 只为完整性校验的投影读取提供行；真实 SQL 的跨后端语义仍由一致性套件验证。 */
const readIntegrityProjection = (
  sql: string,
  rowsOf: (EntityClass: EntityType) => object[],
  finds: ProbeFindCall[]
): unknown[][] | undefined => {
  const marker = ` FROM ${fakeTableRef(CommitChangeSet)} WHERE `;
  const markerIndex = sql.indexOf(marker);
  if (!sql.startsWith('SELECT ') || markerIndex < 0) return undefined;
  const metadata = getEntityMetadata(CommitChangeSet);
  const columns = new Map<string, string>();
  for (const field of [...metadata.propertyMap.keys(), ...metadata.foreignKeyNames]) {
    const column = getEntityColumnName(metadata, field);
    if (column) columns.set(quoteSqlIdentifier(column), field);
  }
  const fields = sql
    .slice('SELECT '.length, markerIndex)
    .split(', ')
    .map(column => {
      const field = columns.get(column);
      if (!field) throw new Error(`commit-graph-probe: unsupported integrity column '${column}'`);
      return field;
    });
  const where = sql.slice(markerIndex + marker.length);
  const prefix = `${quoteSqlIdentifier(getEntityColumnName(metadata, 'commitId')!)} IN (`;
  if (!where.startsWith(prefix) || !where.endsWith(')')) {
    throw new Error(`commit-graph-probe: unsupported integrity predicate '${where}'`);
  }
  const values = where.slice(prefix.length, -1);
  const ids = Array.from(values.matchAll(/'((?:''|[^'])*)'/g), match => match[1].replace(/''/g, "'"));
  finds.push({
    entity: metadata.name,
    where: { combinator: 'and', rules: [{ field: 'commitId', operator: 'in', value: ids }] }
  });
  return rowsOf(CommitChangeSet)
    .filter(row => ids.includes((row as Record<string, unknown>)['commitId'] as string))
    .map(row => fields.map(field => (row as Record<string, unknown>)[field]));
};

/**
 * 造一个按实体名分表的 {@link TransactionExecutor} 替身。
 *
 * @param options - 见 {@link CommitGraphProbeOptions}
 */
export function createCommitGraphProbe(options: CommitGraphProbeOptions = {}): CommitGraphProbe {
  const rawQueryResult = { rowsAffected: options.rowsAffected ?? 0 };
  const tables = new Map<string, object[]>();
  const finds: ProbeFindCall[] = [];
  const statements: string[] = [];
  const trace: string[] = [];
  const saved: InstanceType<EntityType>[] = [];

  const tableOf = (EntityClass: EntityType): object[] => {
    const { name } = getEntityMetadata(EntityClass);
    const rows = tables.get(name) ?? [];
    tables.set(name, rows);
    return rows;
  };

  const executor: TransactionExecutor = {
    id: 'commit-graph-probe',
    state: 'active',
    tableSet: options.tableSet ?? WorktreeTableSet.MAIN,
    query: vi.fn(async (sql: string) => {
      trace.push('query');
      statements.push(sql);
      const provided = options.onQuery?.(sql, tableOf);
      return { ...rawQueryResult, rows: readIntegrityProjection(sql, tableOf, finds) ?? provided ?? [], columns: [] };
    }),
    tableRef: fakeTableRef,
    mutations: vi.fn(async () => {
      trace.push('mutations');
      return [];
    }),
    getRepository: <T extends EntityType>(EntityClass: T): IRepository<T> => {
      const { name } = getEntityMetadata(EntityClass);
      const rows = tableOf(EntityClass);
      return {
        find: vi.fn(async options => {
          trace.push(`find:${name}`);
          finds.push({ entity: name, where: options.where as RuleGroup });
          const hits = rows.filter(row =>
            matches(row as Record<string, unknown>, options.where as unknown as ProbeGroup)
          );
          const ordered = sortRows(hits, options.orderBy as OrderBySpec[] | undefined);
          return ordered.slice(0, options.limit ?? ordered.length) as InstanceType<T>[];
        }),
        count: vi.fn(async options => {
          trace.push(`count:${name}`);
          finds.push({ entity: name, where: options.where as RuleGroup });
          return rows.filter(row => matches(row as Record<string, unknown>, options.where as unknown as ProbeGroup))
            .length;
        }),
        create: vi.fn(async entity => {
          trace.push(`create:${name}`);
          rows.push(entity as object);
          return entity;
        }),
        update: vi.fn(async (entity, patch) => {
          trace.push(`update:${name}`);
          return Object.assign(entity as object, patch) as InstanceType<T>;
        }),
        remove: vi.fn(async entity => {
          trace.push(`remove:${name}`);
          const index = rows.indexOf(entity as object);
          if (index >= 0) rows.splice(index, 1);
          return entity;
        })
      };
    },
    saveMany: (async (entities: InstanceType<EntityType>[]) => {
      trace.push('saveMany');
      // 记轨迹这一步包在外面，不写进默认实现里：`options.saveMany` 覆盖掉的正是默认实现，
      // 于是「INSERT 撞唯一约束」那一支会在轨迹上凭空少一行。
      if (options.saveMany) return options.saveMany(entities);
      for (const entity of entities) {
        tableOf(entity.constructor as EntityType).push(entity);
        saved.push(entity);
      }
      return entities;
    }) as TransactionExecutor['saveMany'],
    // 真的把行从表里摘掉。返回入参却不动表的桩会让「提交后工作树清空」这类断言
    // 在实现根本没删干净时照样绿——批量删除是 commit / discard 的收尾动作，
    // 这里说谎，整个阶段 B 的原子性用例就都是空转。
    removeMany: vi.fn(async (entities: InstanceType<EntityType>[]) => {
      trace.push('removeMany');
      for (const entity of entities) {
        const rows = tableOf(entity.constructor as EntityType);
        const index = rows.indexOf(entity as object);
        if (index >= 0) rows.splice(index, 1);
      }
      return entities;
    }) as TransactionExecutor['removeMany'],
    mergeChanges: vi.fn(async () => {
      trace.push('mergeChanges');
      return undefined;
    }),
    run: fn => fn(executor)
  };

  return {
    executor,
    finds,
    statements,
    trace,
    saved,
    seed(EntityClass, rows) {
      tableOf(EntityClass).push(...(rows as object[]));
    },
    rowsOf(EntityClass) {
      return tableOf(EntityClass);
    }
  };
}

/** 空白归一 + 小写，便于对语句形状做断言。 */
export const normalizeSql = (sql: string): string => sql.replace(/\s+/g, ' ').trim().toLowerCase();

/** 取 `SET` 与 `WHERE` 之间那一段。 */
export const setClauseOf = (sql: string): string => /\bset\b(.*?)\bwhere\b/s.exec(normalizeSql(sql))?.[1] ?? '';

/** 取 `WHERE` 之后那一段。 */
export const whereClauseOf = (sql: string): string => /\bwhere\b(.*)$/s.exec(normalizeSql(sql))?.[1] ?? '';
