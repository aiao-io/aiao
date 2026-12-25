/**
 * @fileoverview 随机收敛：几台设备随机改同几行、随机推拉，全部推完、拉完之后，各台设备都是远端日志按次序放完的结果。
 *
 * @remarks
 * 每个种子是一串固定的操作，两三台设备各有一个真实的 PGlite 库，共用一个照参考 SQL 写的远端替身
 * （`convergent-remote-fixture.ts`）。一路上每一步之后都核对工作树：HEAD 加未提交的条目，放出来就是业务表。
 *
 * **多跑**：`VITE_SYNC_CONVERGENCE_SEEDS=1000-1999`，只跑这一段种子。失败时打出这个种子做过的每一步。
 * 查实是缺陷的种子，把那串操作写成固定用例，不要只留一个种子号：操作的生成方式一改，同一个号就是另一串操作了。
 *
 * **不在这里测的**。下面这些已经查实、暂时不修，生成操作时绕开，编号是 af5cc6f4 那次独立复查的条目号：
 *
 * - 4、5、6：本机没推的改动和别人的撞在同一行上、改的字段又不一样（或有一边是删除、新建）。整行只判一方赢，
 *   输的那一方多改的字段丢掉或留在原地。所以拉取之前先推这些行；两边只改了同样的字段的，照样留给冲突裁决。
 * - 8、11、12、24～27：按条件同步、按分区同步。两张表都是全量同步。
 * - 9、17：外键是 `CASCADE` 或 `RESTRICT` 的。这里只有 `SET NULL`。
 * - 13：两台设备的本地变更号相同，子分支上把别人的变更认成自己推的。带子分支的场景里各台设备的变更号错开。
 * - 14：同一个库开着两个标签页。
 * - 16：在子分支上删清单，别人在 `main` 上又往它下面加。子分支上不删清单。
 * - 18：清单删掉又用同一个 id 重建。清单不重建；放弃会重建清单的，只在最后核对时做。
 *
 * 发布说明（`requirements/release-plan.md`）的「仍有限制」里已经写明的三条也绕开：
 *
 * - 本机删了清单还没推，别人又往它下面加：先推再拉。
 * - 在 `main` 上新建、没推就分出子分支，又在子分支上删掉：推送先推全部删除、再推新建，远端日志里先删后建，照日志放的设备
 *   会多出这一行。改推送顺序另案处理，这里在子分支上删掉（或放弃）这样的行之前先推；末尾留了一条 `it.fails`，
 *   修好之后它会变红，那时把它和这里的绕开一起去掉。
 * - 切过分支的库里，别人新建的行拉下来没提交就改了，别人又删了它，本机先推、被拒、再拉（`rx-plugin-working-tree` 的
 *   「别人新建的记录，拉下来没提交就改了它」那条）：会记下一条 HEAD 里没有的删除，放弃时把这一行加回来。修正另案处理，
 *   这里碰到时先提交再推，见 `#commitBeforeRefusal`；末尾同样留了一条 `it.fails`，修好之后一起去掉。
 *
 * 来回切分支的那一组还绕开「拉来的内容切分支后带过去」（epic-006）：行里带着别的分支拉来的内容时，不在上面改、也不删，
 * 最后只核对条目的旧值，不核对业务表。
 */
import {
  AiaoRx,
  AiaoRxChange,
  cloneEntityClasses,
  Entity,
  EntityBase,
  MAIN_BRANCH_ID,
  PropertyType,
  RelationKind,
  SyncType,
  type EntityType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import {
  aiaoRxPluginWorkingTree,
  assertColdReplayInvariant,
  replayWorkingTree,
  UNTRACKED_BOOKKEEPING_FIELDS,
  type ColdReplaySnapshot
} from '@aiao/rx-plugin-working-tree';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import {
  CARD_ENTITY,
  ConvergentBackend,
  ConvergentRemote,
  LIST_ENTITY,
  replayLog,
  type ConvergentRow,
  type ConvergentRows
} from './convergent-remote-fixture.js';
import { SCRIPTED_REMOTE_ADAPTER } from './scripted-remote-fixture.js';

@Entity({
  name: LIST_ENTITY,
  properties: [{ name: 'title', type: PropertyType.string }],
  relations: [{ name: 'cards', kind: RelationKind.ONE_TO_MANY, mappedEntity: CARD_ENTITY, mappedProperty: 'list' }]
})
class ConvergentList extends EntityBase {}

@Entity({
  name: CARD_ENTITY,
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'note', type: PropertyType.string }
  ],
  relations: [
    { name: 'list', kind: RelationKind.MANY_TO_ONE, mappedEntity: LIST_ENTITY, mappedProperty: 'cards', nullable: true }
  ]
})
class ConvergentCard extends EntityBase {}

/** 比业务数据时看的字段 */
const FIELDS = { [LIST_ENTITY]: ['title'], [CARD_ENTITY]: ['title', 'note', 'listId'] } as const;
type EntityName = keyof typeof FIELDS;
const ENTITY_NAMES = Object.keys(FIELDS) as EntityName[];

/** 固定种子的随机数（mulberry32） */
class Dice {
  #state: number;

  constructor(seed: number) {
    this.#state = seed;
  }

  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(this.#state ^ (this.#state >>> 15), 1 | this.#state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  /** 按权重挑一个 */
  weighted<T>(items: readonly (readonly [weight: number, item: T])[]): T {
    let left = this.next() * items.reduce((sum, [weight]) => sum + weight, 0);
    return items.find(([weight]) => (left -= weight) < 0)![1];
  }

  uuid(): string {
    const hex = Array.from({ length: 32 }, () => Math.floor(this.next() * 16).toString(16)).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
  }
}

const sorted = (rows: ConvergentRows): [string, ConvergentRow][] =>
  [...rows]
    .map(([key, row]): [string, ConvergentRow] => {
      const fields = FIELDS[key.split(':')[1] as EntityName];
      return [key, Object.fromEntries(fields.map(field => [field, row[field] ?? null]))];
    })
    .sort(([left], [right]) => left.localeCompare(right));

/**
 * 比工作树时不看的列：簿记列不进工作树；两个审计列只读，拉来的修改与放弃都写不到它们，已经写明是这样
 * （见 `import-precondition.ts`、`discard-command.ts`）
 */
const untracked = new Set<string>(['id', 'createdBy', 'updatedBy', ...UNTRACKED_BOOKKEEPING_FIELDS]);
const tracked = (fields: ConvergentRow): ConvergentRow =>
  Object.fromEntries(Object.entries(fields).filter(([field]) => !untracked.has(field)));

type Pending = Pick<AiaoRxChange, 'entity' | 'entityId' | 'type' | 'patch'>;
const editedFields = (changes: readonly Pick<AiaoRxChange, 'patch'>[]): string =>
  [...new Set(changes.flatMap(({ patch }) => Object.keys(patch ?? {})))]
    .filter(field => ['title', 'note', 'listId'].includes(field))
    .sort()
    .join();

/** 拉取的走法：整库一起，或一个仓库一个仓库 */
type PullPath = 'pull()' | 'pullRepository()';

const instances: AiaoRx[] = [];
afterEach(async () => {
  for (const rx of instances.splice(0)) await rx.disconnectAll();
});

/** 一台设备：自己的库、自己的工作树，和别人共用一个远端 */
class Device {
  readonly #rx: AiaoRx;
  readonly #backend: ConvergentBackend;
  readonly #entities: ReadonlyMap<EntityName, EntityType>;
  /** 每条分支 HEAD 的数据 */
  readonly #heads = new Map<string, ColdReplaySnapshot>([[MAIN_BRANCH_ID, []]]);

  get #head(): ColdReplaySnapshot {
    return this.#heads.get(this.branchIds[0])!;
  }

  readonly name: string;
  /** 当前分支及其全部祖先 */
  branchIds: readonly string[] = [MAIN_BRANCH_ID];

  get onChildBranch(): boolean {
    return this.branchIds.length > 1;
  }

  /** 除了 `main`，本地还有的那条分支 */
  get childBranch(): string | undefined {
    return [...this.#heads.keys()].find(branchId => branchId !== MAIN_BRANCH_ID);
  }

  private constructor(name: string, rx: AiaoRx, backend: ConvergentBackend, entities: readonly EntityType[]) {
    this.name = name;
    this.#rx = rx;
    this.#backend = backend;
    this.#entities = new Map(ENTITY_NAMES.map((entity, index) => [entity, entities[index]]));
  }

  /** @param firstChangeId - 本地变更号从几开始 */
  static async open(name: string, backend: ConvergentBackend, firstChangeId: number): Promise<Device> {
    const entities = cloneEntityClasses([ConvergentList, ConvergentCard]);
    const rx = new AiaoRx({
      dbName: `sync-convergence-${crypto.randomUUID()}`,
      context: { userId: `user-${name}`, clientId: name },
      entities,
      sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: SCRIPTED_REMOTE_ADAPTER } }
    });
    rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
    rx.adapter(SCRIPTED_REMOTE_ADAPTER, db => new ConvergentRemote(db, backend));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    rx.use(aiaoRxPluginWorkingTree);
    instances.push(rx);
    await rx.connect('pglite');
    await rx.connect(SCRIPTED_REMOTE_ADAPTER);
    await rx.versionManager.getCurrentBranch();
    await rx.workingTree.enable();
    const device = new Device(name, rx, backend, entities);
    if (firstChangeId > 1) await device.#startChangesAt(firstChangeId);
    return device;
  }

  /** 本地库里的行，不经实体缓存，按 id 排好 */
  async rows(): Promise<ColdReplaySnapshot> {
    return this.#transaction(async executor => {
      const snapshot: ColdReplaySnapshot[number][] = [];
      for (const [entity, EntityClass] of this.#entities) {
        const { columns, rows } = await executor.query(`SELECT * FROM ${executor.tableRef(EntityClass)} ORDER BY "id"`);
        for (const row of rows as unknown[][]) {
          const fields = Object.fromEntries(columns.map((column, index) => [column, row[index]]));
          snapshot.push({ namespace: 'public', entity, entityId: String(fields['id']), fields: tracked(fields) });
        }
      }
      return snapshot;
    });
  }

  async data(): Promise<ConvergentRows> {
    return new Map((await this.rows()).map(({ entity, entityId, fields }) => [`public:${entity}:${entityId}`, fields]));
  }

  async idsOf(entity: EntityName): Promise<string[]> {
    return (await this.rows()).filter(row => row.entity === entity).map(row => row.entityId);
  }

  async create(entity: EntityName, id: string, values: ConvergentRow): Promise<void> {
    const EntityClass = this.#entities.get(entity)!;
    await Object.assign(new EntityClass() as EntityBase, { id, ...values }).save();
  }

  async edit(entity: EntityName, id: string, values: ConvergentRow): Promise<void> {
    await Object.assign(await this.#find(entity, id), values).save();
  }

  async remove(entity: EntityName, id: string): Promise<void> {
    await (await this.#find(entity, id)).remove();
  }

  /** @returns 没推成的仓库与原因 */
  async tryPush(): Promise<string[]> {
    const { failures } = await this.#rx.syncManager.push();
    return failures.map(({ repository, error }) => `${repository?.entity}: ${String(error)}`);
  }

  async push(): Promise<void> {
    expect(await this.tryPush()).toEqual([]);
  }

  async pull(path: PullPath, options: { limit: number; fetchAll: boolean }, cardsFirst: boolean): Promise<void> {
    if (path === 'pull()') return void (await this.#rx.syncManager.pull(options));
    const order = cardsFirst ? [CARD_ENTITY, LIST_ENTITY] : [LIST_ENTITY, CARD_ENTITY];
    for (const entity of order) await this.#rx.syncManager.pullRepository('public', entity, options);
  }

  /** 从当前分支分出一条，切过去；没提交的改动跟着过去 */
  async fork(branchId: string): Promise<void> {
    await this.#rx.versionManager.createBranch(branchId);
    this.#heads.set(branchId, this.#head);
    await this.switchTo(branchId);
  }

  async switchTo(branchId: string): Promise<void> {
    await this.#rx.versionManager.switchBranch(branchId);
    this.branchIds = branchId === MAIN_BRANCH_ID ? [MAIN_BRANCH_ID] : [branchId, MAIN_BRANCH_ID];
  }

  async drop(branchId: string): Promise<void> {
    await this.#rx.versionManager.removeBranch(branchId);
    this.#heads.delete(branchId);
  }

  async entries() {
    const { entries } = await this.#rx.workingTree.diff();
    return entries.map(entry => ({ ...entry, patch: entry.patch && tracked(entry.patch) }));
  }

  async commit(): Promise<void> {
    // 不照业务表记：别的分支拉来的内容可能还留在行里，它们不在这次提交里
    const committed = replayWorkingTree(this.#head, (await this.entries()) as never);
    const result = await this.#rx.workingTree.commit('随便提交一次', {
      ...(await this.#expected()),
      authorId: this.name,
      operationId: crypto.randomUUID()
    });
    expect(result.ok).toBe(true);
    this.#heads.set(this.branchIds[0], committed);
  }

  /** 放弃全部未提交的改动，核对回到了 HEAD */
  async discard(): Promise<void> {
    const result = await this.#rx.workingTree.discard(await this.#expected());
    expect(result.ok).toBe(true);
    const byId = (rows: ColdReplaySnapshot) =>
      rows.toSorted((left, right) => (left.entityId < right.entityId ? -1 : 1));
    expect(byId(await this.rows())).toEqual(byId(this.#head));
    expect(await this.entries()).toEqual([]);
  }

  /** 条目记的旧值就是 HEAD 里的值；记成新建的，HEAD 里没有 */
  async expectEntriesOverHead(): Promise<void> {
    const head = new Map(this.#head.map(row => [row.entityId, row.fields]));
    for (const { entity, entityId, operation, inversePatch } of await this.entries()) {
      const committed = head.get(entityId);
      const where = `${this.name} ${operation} ${entity} ${entityId}`;
      expect(operation === 'insert', where).toBe(committed === undefined);
      if (!committed) continue;
      const fields = FIELDS[entity as EntityName].filter(field => Object.hasOwn(inversePatch ?? {}, field));
      const valuesOf = (row: ConvergentRow) => Object.fromEntries(fields.map(field => [field, row[field] ?? null]));
      expect(valuesOf(inversePatch!), where).toEqual(valuesOf(committed));
      if (operation === 'delete') expect(fields, where).toEqual(FIELDS[entity as EntityName]);
    }
  }

  /** 业务表里的这一行不是 HEAD 加条目：带着别的分支拉来的内容，或切分支撤销时写回了旧值 */
  async isOffBranch(entityId: string): Promise<boolean> {
    const replayed = replayWorkingTree(this.#head, (await this.entries()) as never);
    const [expected, actual] = [replayed, await this.rows()].map(rows => {
      const row = rows.find(candidate => candidate.entityId === entityId);
      return row && FIELDS[row.entity as EntityName].map(field => row.fields[field] ?? null).join('|');
    });
    return expected !== actual;
  }

  /**
   * 放弃之后，条目里的每一行都回到 HEAD；别的行可能还是别的分支带过来的样子，不看。
   * 条目是修改、行却已经不在的也不看：别的分支拉到了删除，切过来把它带走了，放弃一条修改补不回整行
   */
  async discardOverHead(): Promise<void> {
    const present = new Set((await this.rows()).map(({ entityId }) => entityId));
    const entries = (await this.entries()).filter(
      ({ entityId, operation }) => operation !== 'update' || present.has(entityId)
    );
    expect((await this.#rx.workingTree.discard(await this.#expected())).ok).toBe(true);
    const head = new Map(this.#head.map(row => [row.entityId, row.fields]));
    const rows = new Map((await this.rows()).map(row => [row.entityId, row.fields]));
    for (const { entity, entityId, inversePatch } of entries) {
      const fields = FIELDS[entity as EntityName].filter(field => Object.hasOwn(inversePatch ?? {}, field));
      const valuesOf = (row: ConvergentRow | undefined) => row && fields.map(field => [field, row[field] ?? null]);
      expect(valuesOf(rows.get(entityId)), `${this.name} ${entity} ${entityId}`).toEqual(valuesOf(head.get(entityId)));
    }
  }

  /** 这条分支的变更全拉到之后，HEAD 加条目就是业务表；`carried` 里的行有别的分支带过来的内容，不看 */
  async expectWorkingTreeExcept(carried: ReadonlySet<string>): Promise<void> {
    const kept = <T extends { entityId: string }>(items: readonly T[]): T[] =>
      items.filter(({ entityId }) => !carried.has(entityId));
    const [entries, actual] = [kept(await this.entries()), kept(await this.rows())];
    assertColdReplayInvariant({ head: kept(this.#head), entries: entries as never, actual });
  }

  /** HEAD 加未提交的条目，放出来就是业务表；计数也对得上 */
  async expectWorkingTree(): Promise<void> {
    const entries = await this.entries();
    expect(await this.#rx.workingTree.status()).toMatchObject({
      entryCount: entries.length,
      clean: entries.length === 0
    });
    assertColdReplayInvariant({ head: this.#head, entries: entries as never, actual: await this.rows() });
  }

  /** 还没推的变更，按分支分开 */
  async pending(): Promise<ReadonlyMap<string, readonly Pending[]>> {
    const { changeRepository } = await this.#rx.versionManager.getLocalRepositories();
    const pushedTo = new Map<string, number>();
    for (const entity of ENTITY_NAMES) {
      const status = await this.#rx.syncManager.getRepositorySyncStatus('public', entity);
      pushedTo.set(entity, status.lastPushedChangeId ?? 0);
    }
    const unsent = await changeRepository.find({
      where: {
        combinator: 'and',
        rules: [
          { field: 'remoteId', operator: '=', value: null },
          { field: 'rejectedAt', operator: '=', value: null },
          { field: 'revertChangeId', operator: '=', value: null },
          { field: 'branchId', operator: 'in', value: [...this.branchIds] }
        ]
      }
    });
    return Map.groupBy(
      unsent.filter(({ id, entity }) => id > (pushedTo.get(entity) ?? 0)),
      ({ branchId }) => branchId!
    );
  }

  /** 远端日志里别人的、这台设备还没拉的 */
  async unpulled() {
    const pulledTo = new Map<string, number>();
    for (const entity of ENTITY_NAMES) {
      const status = await this.#rx.syncManager.getRepositorySyncStatus('public', entity);
      pulledTo.set(entity, status.lastPullRemoteChangeId ?? 0);
    }
    return this.#backend.log.filter(
      ({ id, entity, branchId, clientId }) =>
        clientId !== this.name && this.branchIds.includes(branchId!) && id > (pulledTo.get(entity) ?? 0)
    );
  }

  async #find(entity: EntityName, id: string): Promise<EntityBase> {
    const EntityClass = this.#entities.get(entity)! as unknown as { get(id: string): never };
    return (await firstValueFrom(EntityClass.get(id))) as EntityBase;
  }

  async #expected() {
    const { branchId, activationRevision, headRevision, workingTreeRevision } = await this.#rx.workingTree.status();
    return {
      expectedBranch: { branchId, activationRevision },
      expectedHeadRevision: headRevision,
      expectedWorkingTreeRevision: workingTreeRevision
    };
  }

  async #transaction<T>(run: Parameters<AiaoRxAdapterPGlite['transaction']>[0]): Promise<T> {
    const adapter = (await this.#rx.getAdapter('pglite')) as AiaoRxAdapterPGlite;
    return adapter.transaction(run) as Promise<T>;
  }

  async #startChangesAt(firstChangeId: number): Promise<void> {
    await this.#transaction(async executor => {
      const table = executor.tableRef(AiaoRxChange);
      await executor.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), ${firstChangeId - 1})`);
    });
  }
}

interface Scenario {
  readonly seed: number;
  readonly path: PullPath;
  /** 一页几条 */
  readonly limit: number;
  /** 中途有一台设备从 `main` 分出子分支，分出来时 `main` 上还有没推的 */
  readonly forked: boolean;
  /** 在 `main` 与子分支之间来回切，两边都拉；子分支也会删掉、另分一条 */
  readonly wanders: boolean;
}

/** 走法、页大小、分不分子分支都由种子定，连续 12 个种子覆盖全部组合 */
const scenarioOf = (seed: number): Scenario => ({
  seed,
  path: seed % 2 === 0 ? 'pull()' : 'pullRepository()',
  limit: [1, 2, 5][seed % 3],
  forked: Math.floor(seed / 2) % 2 === 1,
  wanders: false
});

const STEPS = 36;

/** 一个种子对应的那一串操作 */
class Run {
  readonly #backend = new ConvergentBackend();
  readonly #dice: Dice;
  readonly #scenario: Scenario;
  readonly #devices: Device[] = [];
  /** 每台设备见过的卡片：不在了的可以用原来的 id 重建 */
  readonly #seen = new Map<Device, Set<string>>();
  #count = 0;
  /** 分出过几条子分支；两台设备可以分出同名的，共用一条 */
  #branches = 0;
  /** 做过的每一步，失败时打出来 */
  readonly trace: string[] = [];

  constructor(scenario: Scenario) {
    this.#dice = new Dice(scenario.seed);
    this.#scenario = scenario;
  }

  async play(): Promise<void> {
    await this.#open();
    const forkAt = this.#scenario.forked ? 4 + Math.floor(this.#dice.next() * 8) : -1;
    for (let step = 0; step < STEPS; step += 1) {
      const device = this.#dice.pick(this.#devices);
      if (step === forkAt) await this.#fork(device);
      else if (this.#scenario.wanders && this.#dice.chance(0.25)) await this.#wander(device);
      else await this.#act(device);
      await this.#afterStep(device);
    }
    if (this.#scenario.wanders) return this.#comeHome();
    await this.#settle();
    await this.#verify();
  }

  /** 第一台设备建好两个清单、三张卡片，大家都拉到、都提交过 */
  async #open(): Promise<void> {
    const names = this.#dice.chance(0.5) ? ['甲', '乙', '丙'] : ['甲', '乙'];
    for (const [index, name] of names.entries()) {
      this.#devices.push(
        await Device.open(
          name,
          this.#backend,
          this.#scenario.forked || this.#scenario.wanders ? index * 100_000 + 1 : 1
        )
      );
    }
    const [first] = this.#devices;
    const lists = [this.#dice.uuid(), this.#dice.uuid()];
    for (const id of lists) await first.create(LIST_ENTITY, id, { title: this.#text(first) });
    for (const listId of [...lists, null]) {
      await first.create(CARD_ENTITY, this.#dice.uuid(), { ...this.#cardValues(first), listId });
    }
    await first.push();
    for (const device of this.#devices) {
      await device.pull('pull()', { limit: 1000, fetchAll: true }, false);
      if ((await device.entries()).length > 0) await device.commit();
      await this.#afterStep(device);
    }
  }

  /** 每次写的字都不一样，对不上时看得出是谁哪一次写的 */
  #text(device: Device): string {
    this.#count += 1;
    return `${device.name}${this.#count}`;
  }

  #cardValues(device: Device): ConvergentRow {
    return { title: this.#text(device), note: this.#text(device) };
  }

  #log(device: Device, action: string, detail: unknown = ''): void {
    this.trace.push(`${device.name}${device.onChildBranch ? '（子分支）' : ''} ${action} ${JSON.stringify(detail)}`);
  }

  async #afterStep(device: Device): Promise<void> {
    const seen = this.#seen.get(device) ?? new Set();
    for (const id of await device.idsOf(CARD_ENTITY)) seen.add(id);
    this.#seen.set(device, seen);
    if (!this.#scenario.wanders) return device.expectWorkingTree();
    await device.expectEntriesOverHead();
  }

  /** 换一条分支：没推的先推；在 `main` 上时，有子分支就切过去或删掉，没有就分一条 */
  async #wander(device: Device): Promise<void> {
    await this.#push(device);
    const { childBranch } = device;
    if (device.onChildBranch) {
      this.#log(device, '切回 main');
      return device.switchTo(MAIN_BRANCH_ID);
    }
    if (!childBranch) {
      const shared = this.#devices.map(other => other.childBranch).find(branchId => branchId !== undefined);
      const branchId = shared ?? `work-${(this.#branches += 1)}`;
      this.#log(device, '从 main 分出子分支', branchId);
      return device.fork(branchId);
    }
    const drops = this.#dice.chance(0.4);
    this.#log(device, drops ? '删掉子分支' : '切到子分支', childBranch);
    await (drops ? device.drop(childBranch) : device.switchTo(childBranch));
  }

  /** 都回到 `main`、推完拉完，再核对工作树；最后放弃，条目里的行都回到 HEAD */
  async #comeHome(): Promise<void> {
    const { path, limit } = this.#scenario;
    for (const device of this.#devices) {
      await this.#push(device);
      this.#log(device, '切回 main');
      if (device.onChildBranch) await device.switchTo(MAIN_BRANCH_ID);
      await this.#push(device);
    }
    for (const device of this.#devices) {
      this.#log(device, '拉完');
      await device.pull(path, { limit, fetchAll: true }, this.#dice.chance(0.5));
      await this.#afterStep(device);
      const elsewhere = this.#backend.log.filter(({ branchId }) => branchId !== MAIN_BRANCH_ID);
      await device.expectWorkingTreeExcept(new Set(elsewhere.map(({ entityId }) => String(entityId))));
      this.#log(device, '最后放弃');
      await device.discardOverHead();
    }
  }

  async #act(device: Device): Promise<void> {
    const dice = this.#dice;
    const lists = await device.idsOf(LIST_ENTITY);
    const cards = await device.idsOf(CARD_ENTITY);
    const gone = [...(this.#seen.get(device) ?? [])].filter(id => !cards.includes(id)).sort();
    const listId = dice.pick([...lists, null]);
    const card = dice.pick([...cards, undefined]);
    const list = dice.pick([...lists, undefined]);
    const action = dice.weighted([
      [6, 'edit'],
      [3, 'move'],
      [1, 'create'],
      [2, 'recreate'],
      [2, 'remove'],
      [1, 'list'],
      [1, 'rename'],
      [device.onChildBranch || this.#scenario.wanders ? 0 : 1, 'removeList'],
      [3, 'commit'],
      [2, 'discard'],
      [5, 'push'],
      [6, 'pull']
    ] as const);
    if (action === 'pull') return this.#pull(device);
    if (action === 'push') return this.#push(device);
    if (action === 'commit') return this.#commit(device);
    if (action === 'discard') return this.#discard(device);
    if (action === 'edit' && card) {
      const both = this.#cardValues(device);
      return this.#write(
        device,
        'edit',
        CARD_ENTITY,
        card,
        dice.pick([{ title: both['title'] }, { note: both['note'] }, both])
      );
    }
    if (action === 'move' && card) return this.#write(device, 'edit', CARD_ENTITY, card, { listId });
    if (action === 'create') {
      return this.#write(device, 'create', CARD_ENTITY, dice.uuid(), { ...this.#cardValues(device), listId });
    }
    if (action === 'recreate' && gone.length > 0) {
      return this.#write(device, 'create', CARD_ENTITY, dice.pick(gone), { ...this.#cardValues(device), listId });
    }
    if (action === 'remove' && card) return this.#remove(device, CARD_ENTITY, card);
    if (action === 'list') {
      return this.#write(device, 'create', LIST_ENTITY, dice.uuid(), { title: this.#text(device) });
    }
    if (action === 'rename' && list) {
      return this.#write(device, 'edit', LIST_ENTITY, list, { title: this.#text(device) });
    }
    if (action === 'removeList' && list) return this.#remove(device, LIST_ENTITY, list);
  }

  async #write(device: Device, action: 'edit' | 'create', entity: EntityName, id: string, values: ConvergentRow) {
    if (this.#scenario.wanders && (await device.isOffBranch(id))) return;
    this.#log(device, `${action === 'edit' ? '改' : '建'} ${entity} ${id}`, values);
    await device[action](entity, id, values);
  }

  async #remove(device: Device, entity: EntityName, id: string): Promise<void> {
    if (this.#scenario.wanders && (await device.isOffBranch(id))) return;
    await this.#pushBeforeRemoving(device, new Set([id]));
    this.#log(device, `删 ${entity} ${id}`);
    await device.remove(entity, id);
  }

  /** 推送顺序那一条（见文件头）：`main` 上新建、还没推的，在子分支上删掉之前先推 */
  async #pushBeforeRemoving(device: Device, ids: ReadonlySet<string>): Promise<void> {
    if (!device.onChildBranch) return;
    const unsent = (await device.pending()).get(MAIN_BRANCH_ID) ?? [];
    if (unsent.some(({ type, entityId }) => type === 'INSERT' && ids.has(String(entityId)))) await this.#push(device);
  }

  async #commit(device: Device): Promise<void> {
    if ((await device.entries()).length === 0) return;
    this.#log(device, '提交');
    await device.commit();
  }

  /** 会把清单重建出来的不放弃（18）；子分支上会删掉清单的也不放弃（16） */
  async #discard(device: Device): Promise<void> {
    const entries = await device.entries();
    const lists = entries.filter(({ entity }) => entity === LIST_ENTITY);
    const skipped = lists.some(
      ({ operation }) => operation === 'delete' || (device.onChildBranch && operation === 'insert')
    );
    if (skipped) return;
    const added = entries.filter(({ operation }) => operation === 'insert').map(({ entityId }) => entityId);
    await this.#pushBeforeRemoving(device, new Set(added));
    this.#log(device, '放弃');
    await (this.#scenario.wanders ? device.discardOverHead() : device.discard());
  }

  /** 推了会被拒、又没提交过的那一条（见文件头）：改过的行远端已经没有了，HEAD 里也没有，先提交 */
  async #commitBeforeRefusal(device: Device): Promise<void> {
    if (!this.#scenario.wanders) return;
    const unsent = Map.groupBy((await device.pending()).get(MAIN_BRANCH_ID) ?? [], ({ entityId }) => String(entityId));
    const added = (await device.entries()).filter(({ operation }) => operation === 'insert');
    const isRefused = ({ entity, entityId }: { entity: string; entityId: string }): boolean => {
      const own = unsent.get(entityId);
      if (!own || this.#backend.rows.has(`public:${entity}:${entityId}`)) return false;
      return own.every(({ type }) => type === 'UPDATE');
    };
    if (added.some(isRefused)) await this.#commit(device);
  }

  async #push(device: Device): Promise<void> {
    await this.#commitBeforeRefusal(device);
    const from = this.#backend.log.length;
    const refused = this.#backend.rejections.length;
    await device.push();
    const pushed = this.#backend.log.slice(from).map(({ id, type, entityId, patch }) => {
      const values = Object.entries(patch ?? {}).filter(([field]) => ['title', 'note', 'listId'].includes(field));
      return [id, type, entityId, Object.fromEntries(values)];
    });
    this.#log(device, '推', { pushed, refused: this.#backend.rejections.slice(refused) });
  }

  async #pull(device: Device): Promise<void> {
    if (await this.#mustPushFirst(device)) await this.#push(device);
    const { path, limit } = this.#scenario;
    const options = { limit, fetchAll: this.#dice.chance(0.6) };
    const cardsFirst = this.#dice.chance(0.5);
    this.#log(device, '拉', { ...options, cardsFirst });
    await device.pull(path, options, cardsFirst);
  }

  /** 4、5、6 与「本机删了清单还没推」：先推再拉 */
  async #mustPushFirst(device: Device): Promise<boolean> {
    const pending = await device.pending();
    const removesList = [...pending.values()]
      .flat()
      .some(({ entity, type }) => entity === LIST_ENTITY && type === 'DELETE');
    if (removesList) return true;
    const mine = Map.groupBy(pending.get(device.branchIds[0]) ?? [], ({ entityId }) => String(entityId));
    return (await device.unpulled()).some(theirs => {
      const own = mine.get(String(theirs.entityId));
      if (!own) return false;
      const edits = [theirs, ...own].every(({ type }) => type === 'UPDATE');
      return !edits || editedFields([theirs]) !== editedFields(own);
    });
  }

  async #fork(device: Device): Promise<void> {
    const [card] = await device.idsOf(CARD_ENTITY);
    if (card) await this.#write(device, 'edit', CARD_ENTITY, card, { title: this.#text(device) });
    else await this.#write(device, 'create', CARD_ENTITY, this.#dice.uuid(), this.#cardValues(device));
    this.#log(device, '从 main 分出子分支');
    await device.fork('work');
  }

  /** 全部推完、拉完：第一轮推完之后，第二轮才拉得全 */
  async #settle(): Promise<void> {
    const { path, limit } = this.#scenario;
    for (const device of [...this.#devices, ...this.#devices]) {
      await this.#push(device);
      this.#log(device, '拉完');
      await device.pull(path, { limit, fetchAll: true }, this.#dice.chance(0.5));
      await this.#afterStep(device);
    }
  }

  async #verify(): Promise<void> {
    // 替身自己先对得上：业务表就是日志放完的结果
    expect(sorted(this.#backend.rows)).toEqual(sorted(replayLog(this.#backend.log, [MAIN_BRANCH_ID])));
    for (const device of this.#devices) {
      expect([...(await device.pending()).values()].flat()).toEqual([]);
      expect(await device.unpulled()).toEqual([]);
      const expected = replayLog(this.#backend.log, device.branchIds);
      expect(sorted(await device.data()), device.name).toEqual(sorted(expected));
      this.#log(device, '最后放弃');
      await device.discard();
    }
  }
}

const converges = async (scenario: Scenario): Promise<void> => {
  const run = new Run(scenario);
  try {
    await run.play();
  } catch (error) {
    if (error instanceof Error) error.message = `${error.message}\n\n${run.trace.join('\n')}`;
    throw error;
  }
};

/** `起-止`，含两端 */
const seedsOf = (range: string): number[] => {
  const [from, to] = range.split('-').map(Number);
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
};
const SEEDS = seedsOf((import.meta.env['VITE_SYNC_CONVERGENCE_SEEDS'] as string | undefined) ?? '1-4');

describe('全部推完、拉完，各台设备都是远端日志放完的结果', () => {
  it.each(SEEDS.map(scenarioOf))('种子 $seed：$path，一页 $limit 条，有子分支 $forked', converges);
});

describe('在 main 与子分支之间来回切，两边都拉', () => {
  const wandering = SEEDS.map(seed => ({ ...scenarioOf(seed), forked: false, wanders: true }));
  it.each(wandering)('种子 $seed：$path，一页 $limit 条：条目的旧值就是 HEAD', converges);
});

describe('随机跑出来的，留成固定的', () => {
  /** 每台设备都是远端日志放完的结果，工作树对得上，放弃之后回到 HEAD */
  const expectConverged = async (backend: ConvergentBackend, devices: readonly Device[]): Promise<void> => {
    for (const device of devices) {
      expect(sorted(await device.data()), device.name).toEqual(sorted(replayLog(backend.log, device.branchIds)));
      await device.expectWorkingTree();
      await device.discard();
    }
  };

  // 推送先推删除再推新建，日志里删清单排在往它下面加卡片前面；外键置空的那一条落在下一页
  it('加了卡片又删掉它的清单，一起推上去：别人那一页停在置空之前，不卡住', async () => {
    const backend = new ConvergentBackend();
    const [mine, theirs] = [await Device.open('甲', backend, 1), await Device.open('丙', backend, 1)];
    const [list, other, card] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    await theirs.create(LIST_ENTITY, list, { title: '清单' });
    await theirs.push();
    await mine.pull('pull()', { limit: 2, fetchAll: true }, false);

    await theirs.create(CARD_ENTITY, other, { title: '占一条', note: '', listId: null });
    await theirs.create(CARD_ENTITY, card, { title: '卡片', note: '', listId: list });
    await theirs.remove(LIST_ENTITY, list);
    await theirs.push();
    expect(backend.log.slice(1).map(({ type, entityId }) => [type, entityId])).toEqual([
      ['DELETE', list],
      ['INSERT', other],
      ['INSERT', card],
      ['UPDATE', card]
    ]);
    await mine.pull('pull()', { limit: 2, fetchAll: true }, false);
    await expectConverged(backend, [mine, theirs]);
  });

  describe('别人新建的卡片，拉下来没提交就改了它，别人又把它删了', () => {
    const ALL = { limit: 100, fetchAll: true } as const;
    /** 停在乙改完、甲删完，都等着乙同步的那一刻 */
    const editedThenRemoved = async (isSwitched: boolean) => {
      const backend = new ConvergentBackend();
      const [mine, theirs] = [await Device.open('乙', backend, 100_001), await Device.open('甲', backend, 1)];
      if (isSwitched) {
        await mine.fork('work');
        await mine.switchTo(MAIN_BRANCH_ID);
      }
      const card = crypto.randomUUID();
      await theirs.create(CARD_ENTITY, card, { title: '甲1', note: '甲2', listId: null });
      await theirs.push();
      await mine.pull('pull()', ALL, false);
      await mine.edit(CARD_ENTITY, card, { title: '乙1' });
      await theirs.remove(CARD_ENTITY, card);
      await theirs.push();
      return { backend, mine };
    };

    /** 推送被拒之后再拉：工作树里不多出 HEAD 没有的删除，放弃不会把别人删掉的加回来 */
    const expectStaysRemoved = async ({ backend, mine }: Awaited<ReturnType<typeof editedThenRemoved>>) => {
      await mine.push();
      await mine.pull('pull()', ALL, false);
      await mine.expectEntriesOverHead();
      await expectConverged(backend, [mine]);
    };

    it('从没切过分支，先推后拉：不会加回来', async () => {
      await expectStaysRemoved(await editedThenRemoved(false));
    });

    it('切过分支，先拉后推：不会加回来', async () => {
      const devices = await editedThenRemoved(true);
      await devices.mine.pull('pull()', ALL, false);
      await expectStaysRemoved(devices);
    });

    it('切过分支，先提交再推：条目的旧值就是 HEAD', async () => {
      const devices = await editedThenRemoved(true);
      await devices.mine.commit();
      await expectStaysRemoved(devices);
    });

    // 已知限制，写在发布说明里（见文件头）：修好之后这条会变红，连同 `#commitBeforeRefusal` 一起去掉
    it.fails('切过分支，先推后拉：不会加回来', async () => {
      await expectStaysRemoved(await editedThenRemoved(true));
    });
  });

  describe('在 main 上改了没推就分出子分支，子分支又动了同一行，一起推上去', () => {
    const ALL = { limit: 100, fetchAll: true } as const;
    /** 甲、乙都有同一张卡片，都提交过；本地变更号错开 */
    const twoWithCard = async () => {
      const backend = new ConvergentBackend();
      const [mine, theirs] = [await Device.open('乙', backend, 100_001), await Device.open('甲', backend, 1)];
      const card = crypto.randomUUID();
      await theirs.create(CARD_ENTITY, card, { title: '甲1', note: '甲2', listId: null });
      await theirs.push();
      await mine.pull('pull()', ALL, false);
      for (const device of [mine, theirs]) await device.commit();
      return { backend, mine, theirs, card };
    };

    it('别人删掉了这一行，子分支拉到之后再推：推得完，不会每次都报错', async () => {
      const { backend, mine, theirs, card } = await twoWithCard();
      await theirs.remove(CARD_ENTITY, card);
      await theirs.push();
      await mine.edit(CARD_ENTITY, card, { title: '乙1' });
      await mine.fork('work');
      await mine.pull('pull()', ALL, false);
      const failures = [await mine.tryPush(), await mine.tryPush()];
      expect(failures).toEqual([[], []]);
      await expectConverged(backend, [mine]);
    });

    it('别人删掉了这一行，子分支上又用同一个 id 建了：main 那条被拒，不删子分支上的', async () => {
      const { backend, mine, theirs, card } = await twoWithCard();
      await theirs.remove(CARD_ENTITY, card);
      await theirs.push();
      await mine.edit(CARD_ENTITY, card, { title: '乙1' });
      await mine.fork('work');
      await mine.pull('pull()', ALL, false);
      await mine.create(CARD_ENTITY, card, { title: '乙2', note: '乙3', listId: null });
      await mine.push();
      await expectConverged(backend, [mine]);
    });

    it.fails('main 上新建、子分支上删掉：远端日志里先建后删', async () => {
      const { backend, mine } = await twoWithCard();
      const fresh = crypto.randomUUID();
      await mine.create(CARD_ENTITY, fresh, { title: '乙1', note: '乙2', listId: null });
      await mine.fork('work');
      await mine.remove(CARD_ENTITY, fresh);
      await mine.push();
      expect(backend.log.filter(({ entityId }) => entityId === fresh).map(({ type }) => type)).toEqual([
        'INSERT',
        'DELETE'
      ]);
      await expectConverged(backend, [mine]);
    });
  });
});
