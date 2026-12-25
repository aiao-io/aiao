/**
 * @fileoverview 拉取时先让子行离开，再删父行。
 *
 * 父行的删除和子行的改挂分属两个仓库。两边不在同一个事务里时，先提交的删除会连累还没挪走的子行：`CASCADE` 把它一起删掉、
 * 后面的更新落空而且不报错；`RESTRICT` / `NO ACTION` 让整个事务失败，父表这个仓库从此拉不下来。
 *
 * 所以一轮里要删父行时，先看本地还有没有行挂在它下面。有的话，把那个仓库的变更补拉到这条删除为止；确实要离开的，
 * 就和删除放进同一个事务，先后由核心的重放次序排。补拉到删除为止、不多拉：更后面的变更可能引用着这一轮还没有的行。
 * 补拉之后仍挂着的行照旧跟着父行删，远端的结果也是这样。
 */

import {
  getEntityMetadata,
  OnDeleteAction,
  repositoryKey,
  type EntityType,
  type IRepository,
  type RemoteChange,
  type RepositoryIdentifier
} from '@aiao/rx';
import {
  foreignKeysTo,
  REFERENCE_QUERY_CHUNK,
  referencingWhere,
  type ReferencingForeignKey
} from './bucket-cleanup-references.js';
import { localIdCandidates } from './bucketed-scope-cleanup.js';
import type { DependencyGraph } from './dependency-graph.js';
import { finalRows, rowKey, type FinalRow } from './pull-cycle.js';

/** 挂在这一轮要删的行下面、这一轮里又没有离开的本地行 */
export interface EndangeredRow {
  readonly repository: RepositoryIdentifier;
  /** 同 {@link rowKey} */
  readonly key: string;
  /** 它不走，父行就删不掉（`RESTRICT` / `NO ACTION`）；为假时是跟着父行一起删 */
  readonly blocks: boolean;
}

/** 本地仓库的读取口 */
export type LocalRowReader = (EntityClass: EntityType) => Pick<IRepository<EntityType>, 'find'>;

/** `SET NULL` / `SET DEFAULT` 先删也不丢行，后面的更新照样写得下去 */
const endangersChildren = (action: string | undefined): boolean =>
  action !== OnDeleteAction.SET_NULL && action !== OnDeleteAction.SET_DEFAULT;

const chunked = <T>(items: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(items.length / REFERENCE_QUERY_CHUNK) }, (_, index) =>
    items.slice(index * REFERENCE_QUERY_CHUNK, (index + 1) * REFERENCE_QUERY_CHUNK)
  );

const findInChunks = async <T>(items: readonly T[], find: (chunk: T[]) => Promise<object[]>): Promise<object[]> => {
  const rows: object[] = [];
  for (const chunk of chunked(items)) rows.push(...(await find(chunk)));
  return rows;
};

/** 一个仓库里将被删掉的本地行 */
interface DoomedRows {
  readonly repository: RepositoryIdentifier;
  readonly rows: readonly object[];
}

/** 从这一轮要删的行出发，沿外键往下找还挂着的本地行 */
class EndangeredRowSearch {
  readonly #found = new Map<string, EndangeredRow>();

  constructor(
    readonly entities: readonly EntityType[],
    readonly read: LocalRowReader,
    readonly final: ReadonlyMap<string, FinalRow>
  ) {}

  async run(): Promise<EndangeredRow[]> {
    let doomed = await this.#removedLocally();
    while (doomed.length > 0) {
      const next: DoomedRows[] = [];
      for (const parents of doomed) next.push(...(await this.#childrenOf(parents)));
      doomed = next;
    }
    return [...this.#found.values()];
  }

  /** 这一轮要删、本地还在的行；没有别的仓库引用的实体不读 */
  async #removedLocally(): Promise<DoomedRows[]> {
    const doomed: DoomedRows[] = [];
    for (const EntityClass of this.entities) {
      const { namespace, name } = getEntityMetadata(EntityClass);
      const repository = { namespace, entity: name };
      const prefix = rowKey(namespace, name, '');
      const ids = [...this.final].flatMap(([key, row]) =>
        row.deleted && key.startsWith(prefix) ? localIdCandidates(key.slice(prefix.length)) : []
      );
      if (ids.length === 0 || foreignKeysTo(this.entities, repository, endangersChildren).length === 0) continue;
      const rows = await findInChunks(ids, chunk =>
        this.read(EntityClass).find({
          where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: chunk }] }
        })
      );
      if (rows.length > 0) doomed.push({ repository, rows });
    }
    return doomed;
  }

  /** 记下挂在这些行下面的行；会跟着删的那些接着往下找 */
  async #childrenOf({ repository, rows }: DoomedRows): Promise<DoomedRows[]> {
    const cascaded: DoomedRows[] = [];
    for (const foreignKey of foreignKeysTo(this.entities, repository, endangersChildren)) {
      const complete = rows.filter(row =>
        foreignKey.mappedProperties.every(property => Reflect.get(row, property) != null)
      );
      const children = await findInChunks(complete, chunk =>
        this.read(foreignKey.EntityType).find({ where: referencingWhere(foreignKey, chunk) })
      );
      const staying = children.filter(child => this.#stays(foreignKey, child));
      const blocks = foreignKey.onDelete !== OnDeleteAction.CASCADE;
      for (const child of staying) this.#record(foreignKey.repository, child, blocks);
      if (!blocks && staying.length > 0) cascaded.push({ repository: foreignKey.repository, rows: staying });
    }
    return cascaded;
  }

  /** 这一轮里既没有删掉、也没有改挂，而且是头一次碰到 */
  #stays({ repository, properties }: ReferencingForeignKey, child: object): boolean {
    const key = rowKey(repository.namespace, repository.entity, String(Reflect.get(child, 'id')));
    if (this.#found.has(key)) return false;
    const final = this.final.get(key);
    if (!final) return true;
    if (final.deleted) return false;
    return properties.every(
      property =>
        !final.values.has(property) || String(final.values.get(property)) === String(Reflect.get(child, property))
    );
  }

  #record(repository: RepositoryIdentifier, child: object, blocks: boolean): void {
    const key = rowKey(repository.namespace, repository.entity, String(Reflect.get(child, 'id')));
    this.#found.set(key, { repository, key, blocks });
  }
}

/**
 * 这一轮的删除会连累哪些本地行
 *
 * @param entities - 本实例的全部实体
 * @param read - 本地仓库的读取口
 * @param changes - 这一轮要落库的远端变更
 * @returns 挂在要删的行下面（隔着几层级联也算）、这一轮里又没有离开的行；没有删除时不读库
 */
export async function findEndangeredRows(
  entities: readonly EntityType[],
  read: LocalRowReader,
  changes: readonly RemoteChange[]
): Promise<EndangeredRow[]> {
  if (!changes.some(change => change.type === 'DELETE')) return [];
  return new EndangeredRowSearch(entities, read, finalRows(changes)).run();
}

/** {@link closeDepartures} 需要的远端与本地读；`Repo` 是调用方自己的仓库记录 */
export interface DepartureSource<Repo> {
  /** 见 {@link findEndangeredRows} */
  endangered(changes: readonly RemoteChange[]): Promise<EndangeredRow[]>;
  /** 打开一个不在这一轮里的仓库；拉不了的（同步关着、只在本地、按区同步）交回 `undefined` */
  open(repository: RepositoryIdentifier): Promise<Repo | undefined>;
  /** 这个仓库 id 大于 `sinceId`、不大于 `throughId` 的全部变更 */
  fetchThrough(repo: Repo, sinceId: number, throughId: number): Promise<RemoteChange[]>;
}

/** 一轮拉取：有哪些仓库、拉到了什么 */
export interface PullRound<Repo> {
  /** 仓库键 → 仓库记录与它这一轮的起点水位线 */
  readonly members: ReadonlyMap<string, { readonly repo: Repo; readonly sinceId: number }>;
  readonly changes: readonly RemoteChange[];
  /** 各仓库是同一次查询按 id 截出来的：删除之前的变更都已经在里面，不用再问一遍 */
  readonly complete: boolean;
}

/** 补齐之后的一轮 */
export interface ClosedPullRound<Repo> {
  readonly changes: RemoteChange[];
  /** 本来不在这一轮、要一起落库的仓库 */
  readonly joined: Repo[];
}

const byId = (left: RemoteChange, right: RemoteChange): number => left.id - right.id;

/** 补拉到的变更里，有没有非得和父行的删除放在一起的 */
const mustJoin = (rows: readonly EndangeredRow[], more: readonly RemoteChange[]): boolean => {
  const final = finalRows(more);
  return rows.some(row => {
    const next = final.get(row.key);
    // 远端也删了、本地又会跟着父行删的，不必特意带上；挡着父行的必须带上，否则父行删不掉
    return next !== undefined && (!next.deleted || row.blocks);
  });
};

/** 往一轮里补仓库、补变更，直到没有还要离开的行 */
class DepartureClosure<Repo extends { readonly lastPullRemoteChangeId: number }> {
  #changes: RemoteChange[];
  readonly #members: Map<string, { repo: Repo; sinceId: number }>;
  readonly #joined: Repo[] = [];
  /** 已经补拉到删除为止的仓库 */
  readonly #complete: Set<string>;

  constructor(
    round: PullRound<Repo>,
    readonly graph: DependencyGraph,
    readonly source: DepartureSource<Repo>,
    readonly throughId: number
  ) {
    this.#changes = [...round.changes];
    this.#members = new Map(round.members);
    this.#complete = new Set(round.complete ? round.members.keys() : []);
  }

  async run(): Promise<ClosedPullRound<Repo>> {
    for (;;) {
      const endangered = (await this.source.endangered(this.#changes)).filter(
        row => !this.#complete.has(repositoryKey(row.repository))
      );
      if (endangered.length === 0) return { changes: this.#changes, joined: this.#joined };
      for (const { repository } of endangered) await this.#include(repository, more => mustJoin(endangered, more));
    }
  }

  /** 把一个仓库补拉到删除为止；`accept` 不要的不带进来 */
  async #include(repository: RepositoryIdentifier, accept: (more: RemoteChange[]) => boolean): Promise<void> {
    const key = repositoryKey(repository);
    if (this.#complete.has(key)) return;
    this.#complete.add(key);
    const member = this.#members.get(key);
    const repo = member?.repo ?? (await this.source.open(repository));
    if (!repo) return;
    const sinceId = member?.sinceId ?? repo.lastPullRemoteChangeId;
    const cursor = this.#cursorOf(key, sinceId);
    if (cursor >= this.throughId) return;
    const more = await this.source.fetchThrough(repo, cursor, this.throughId);
    if (more.length === 0 || !accept(more)) return;
    this.#changes = [...this.#changes, ...more].sort(byId);
    if (member) return;
    this.#members.set(key, { repo, sinceId });
    this.#joined.push(repo);
    // 它的变更可能引用着别的上级在删除之前新建的行，提交时那些行也得在
    for (const parent of this.graph.get(key)?.dependsOn ?? []) await this.#include(parent, () => true);
  }

  #cursorOf(key: string, sinceId: number): number {
    return this.#changes.reduce(
      (last, change) => (`${change.namespace}:${change.entity}` === key && change.id > last ? change.id : last),
      sinceId
    );
  }
}

/**
 * 把要离开的子行带进删父行的这一轮
 *
 * @param graph - 依赖图
 * @param round - 已经拉到的一轮
 * @param source - 远端与本地读
 * @returns 补齐之后的变更（按 id 升序），以及一起落库的仓库
 *
 * @remarks
 * 没有删除、或本地没有行挂在要删的行下面时原样交回，不向远端多要一次。
 */
export async function closeDepartures<Repo extends { readonly lastPullRemoteChangeId: number }>(
  graph: DependencyGraph,
  round: PullRound<Repo>,
  source: DepartureSource<Repo>
): Promise<ClosedPullRound<Repo>> {
  const throughId = round.changes.reduce(
    (last, change) => (change.type === 'DELETE' && change.id > last ? change.id : last),
    0
  );
  if (throughId === 0) return { changes: [...round.changes], joined: [] };
  return new DepartureClosure(round, graph, source, throughId).run();
}

/**
 * 几个仓库各拉一页时，截到同一个 id 为止
 *
 * @param pages - 每个仓库的一页，按 id 升序
 * @param limit - 一页的上限：拉满的那一页后面可能还有
 * @returns 所有仓库都拉到了的那一段
 *
 * @remarks
 * 不截的话，父表的删除会比子表的改挂先到，子表也可能引用着父表下一页才有的行。
 * 拉得最近的那个满页整页留下，所以每一轮都有进展。
 */
export function commonPrefix(pages: readonly RemoteChange[][], limit: number): RemoteChange[] {
  const reached = pages.reduce(
    (nearest, page) => (page.length >= limit ? Math.min(nearest, page[page.length - 1].id) : nearest),
    Infinity
  );
  return pages.flat().filter(change => change.id <= reached);
}
