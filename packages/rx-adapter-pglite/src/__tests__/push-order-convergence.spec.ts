/**
 * @fileoverview 随机收敛：移动、删掉旧上级、互相引用、名字用回来，随便攒几步再推，服务器、推的那台、另一台设备三方一致。
 *
 * @remarks
 * 每个种子是一串固定的操作。远端是装了参考 SQL 的真库（`reference-sql-remote-fixture.ts`），先写什么后写什么由它检验。
 * 用例自己记一份「应该剩下什么」：没有行被锁住时，推完必须一条不差；有行被锁住、移动或删除被拒时，没删过的行一条都不能少。
 *
 * 有的几步写在一个事务里。唯一值的让出与用上全在一个事务里、排不出先后的会停下：本机一条不少，照文档说的先换个名字就推得完。
 *
 * 两台设备轮流改，改之前都拉齐了：几台同时改、同时推归 `push-order-concurrent.spec.ts` 管。这里只有一种不轮流的：
 * 一台改完还没推，另一台先删掉一行。原来就有的行一条不少；最后的上级都在的新行，要么推上去、一处不差，要么在被拒清单里
 * （中途待过的上级没了、中间又换过手的，是写在文档里的限制，固定用例在 `push-removed-parent.spec.ts`）。
 *
 * **多跑**：见 `dice-fixture.ts`。失败时打出这个种子做过的每一步；查实是缺陷的，在 `push-write-order.spec.ts` 里写成固定用例。
 *
 * 方案与它的条目不在里面：方案没有上级，带条件的唯一由 `push-write-order.spec.ts` 的固定用例管。
 *
 * **绕开的**，是原有的问题，与先推什么后推什么无关：上级和下级一起删，下级的删除被拒，外键是 `RESTRICT` 的，
 * PostgreSQL 18 报 23001，参考 SQL 不把它归成拒绝，推送停住。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Dice, SEEDS } from './dice-fixture.js';
import {
  type EntityName as AnyEntityName,
  expectAllAgree,
  openPushOrderServer,
  PushOrderDevice,
  serverRows,
  type TogetherStep
} from './push-order-fixture.js';
import type { ReferenceServer } from './reference-sql-remote-fixture.js';

type EntityName = Exclude<AnyEntityName, 'Card' | 'Album' | 'Plan' | 'Item'>;

/** 上级是哪张表；删上级时这一行怎么办 */
const PARENTS = {
  Folder: ['Folder', 'cascade'],
  File: ['Folder', 'cascade'],
  Task: ['Folder', 'restrict'],
  Note: ['Folder', 'release'],
  Team: ['Member', 'release'],
  Member: ['Team', 'cascade'],
  Shelf: ['Shelf', 'cascade'],
  Book: ['Shelf', 'cascade'],
  Tree: ['Tree', 'cascade']
} as const satisfies Record<EntityName, readonly [EntityName, 'cascade' | 'restrict' | 'release']>;
const ENTITY_NAMES = Object.keys(PARENTS) as EntityName[];

const TITLES = ['甲', '乙', '丙', '丁'];

interface Item {
  readonly entity: EntityName;
  title: string;
  parent: string | null;
}

/** `实体 id 标题 < 上级` → 这一行 */
const itemOf = (line: string): [id: string, Item] => {
  const [entity, id, title, , parent] = line.split(' ');
  return [id, { entity: entity as EntityName, title, parent: parent === '-' ? null : parent }];
};

/** 删掉它会一起没的行，含它自己 */
const subtreeOf = (items: ReadonlyMap<string, Item>, id: string): Set<string> => {
  const doomed = new Set([id]);
  for (const parent of doomed) {
    for (const [child, item] of items) {
      if (item.parent === parent && PARENTS[item.entity][1] === 'cascade') doomed.add(child);
    }
  }
  return doomed;
};

/** 改一步用得到的那几样 */
type Editor = Pick<PushOrderDevice, 'create' | 'move' | 'rename' | 'remove'>;

/** 先记着，一个事务里一起写 */
class TogetherEditor implements Editor {
  readonly steps: TogetherStep[] = [];

  async create(entity: AnyEntityName, title: string, parentId: string | null = null, id: string): Promise<string> {
    this.steps.push(['create', entity, id, { title, parentId }]);
    return id;
  }

  async move(entity: AnyEntityName, id: string, parentId: string | null): Promise<void> {
    this.steps.push(['update', entity, id, { parentId }]);
  }

  async rename(entity: AnyEntityName, id: string, title: string): Promise<void> {
    this.steps.push(['update', entity, id, { title }]);
  }

  async remove(entity: AnyEntityName, id: string): Promise<void> {
    this.steps.push(['remove', entity, id, {}]);
  }
}

let server: ReferenceServer;
beforeAll(async () => void (server = await openPushOrderServer()), 60_000);
afterAll(() => server?.close());

const devices: PushOrderDevice[] = [];
afterEach(async () => {
  for (const device of devices.splice(0)) await device.close();
  await server.reset();
});

/** 推送时会碰上什么：什么都没有、服务器锁住几行、另一台先删掉一行 */
type Obstacle = '没有' | '锁住几行' | '另一台先删一行';

/** 一个种子：应该剩下什么、做过哪几步 */
class Run {
  readonly #dice: Dice;
  /** 应该剩下的行 */
  readonly #items = new Map<string, Item>();
  readonly #names = new Map<string, string>();
  /** 这一轮有几步写在一个事务里 */
  #hasTogether = false;
  readonly steps: string[] = [];

  constructor(seed: number) {
    this.#dice = new Dice(seed);
  }

  /** 两台设备轮流改几轮，每轮推完三方一致 */
  async play(obstacle: Obstacle): Promise<void> {
    for (const name of ['甲', '乙']) devices.push(await PushOrderDevice.open(name, server));
    for (let round = 0; round < 5; round += 1) {
      const device = this.#dice.pick(devices);
      const batchSize = this.#dice.pick([1, 2, 3, 1000]);
      this.steps.push(`—— 第 ${round + 1} 轮，${device.name}，一批 ${batchSize} 条`);
      this.#hasTogether = false;
      const count = 2 + Math.floor(this.#dice.next() * 10);
      for (let step = 0; step < count; step += 1) await this.#act(device);
      if (obstacle === '锁住几行' && round > 0) await this.#pushRefused(device, batchSize);
      else if (obstacle === '另一台先删一行' && round > 0) await this.#pushAfterRemoval(device, batchSize);
      else await this.#pushAll(device, batchSize);
      await expectAllAgree(server, devices);
    }
  }

  outline(): string[] {
    return [...this.#items]
      .map(([id, { entity, title, parent }]) => `${entity} ${id} ${title} < ${parent ?? '-'}`)
      .sort();
  }

  /** 推完一条不差；有时同步途中又改几步，再推一次 */
  async #pushAll(device: PushOrderDevice, batchSize: number): Promise<void> {
    const interruptAt = this.#dice.chance(0.4) ? 1 + Math.floor(this.#dice.next() * 4) : 0;
    const remote = await device.remote();
    let requests = 0;
    remote.beforeMerge = async () => {
      requests += 1;
      if (requests !== interruptAt) return;
      this.steps.push(`推到第 ${requests} 次请求，又改`);
      for (let step = 0; step < 3; step += 1) await this.#act(device);
    };
    await this.#pushThrough(device, batchSize);
    remote.beforeMerge = undefined;
    if (interruptAt > 0 && requests >= interruptAt) {
      this.steps.push('再推');
      await this.#pushThrough(device, batchSize);
    }
    expect(await serverRows(server)).toEqual(this.outline());
  }

  /** 推完为止；有几步写在一个事务里的才许停下，停下时本机一条不少，换个名字再推 */
  async #pushThrough(device: PushOrderDevice, batchSize: number, kept = () => this.outline()): Promise<void> {
    const { failures, rejected } = await device.push(batchSize);
    expect(rejected).toEqual([]);
    if (failures.length === 0) return;
    this.steps.push(`停下：${failures.join('；')}`);
    expect(this.#hasTogether).toBe(true);
    expect(failures.filter(failure => !/unique|dependency/i.test(failure))).toEqual([]);
    expect(await device.rows()).toEqual(kept());
    for (const id of this.#idsOf('Shelf', 'Tree')) await this.#rename(device, id, `换${this.#dice.uuid().slice(0, 6)}`);
    expect(await device.push(batchSize)).toEqual({ failures: [], rejected: [] });
  }

  /** 服务器锁住几行，它们的修改与删除被拒：没删过的行都还在 */
  async #pushRefused(device: PushOrderDevice, batchSize: number): Promise<void> {
    const lockable = (await serverRows(server)).map(itemOf).filter(([id, item]) => this.#isLockable(id, item));
    const locked = [
      ...new Set(lockable.length > 0 ? [this.#dice.pick(lockable)[0], this.#dice.pick(lockable)[0]] : [])
    ];
    this.steps.push(`锁住 ${locked.map(id => this.#nameOf(id)).join('、')}`);
    for (const id of locked) await server.lock(id);
    const { failures } = await device.push(batchSize);
    for (const id of locked) await server.unlock(id);
    if (failures.length > 0) await this.#pushStopped(device, batchSize, failures);
    const after = (await serverRows(server)).map(itemOf);
    const left = new Set(after.map(([id]) => id));
    expect([...this.#items.keys()].filter(id => !left.has(id)).map(id => this.#nameOf(id))).toEqual([]);
    this.#items.clear();
    for (const [id, item] of after) this.#items.set(id, item);
  }

  /** 只有唯一冲突会停下：要的名字还被没删成、没改成的书架占着。这几张表在本机一条没动，解锁之后推得完 */
  async #pushStopped(device: PushOrderDevice, batchSize: number, failures: readonly string[]): Promise<void> {
    this.steps.push(`停下：${failures.join('；')}`);
    expect(failures.filter(failure => !/unique|dependency/i.test(failure))).toEqual([]);
    const stopped = new Set(failures.map(failure => failure.split(':')[0]));
    const ofStopped = (line: string): boolean => stopped.has(line.split(' ')[0]);
    expect((await device.rows()).filter(ofStopped)).toEqual(this.outline().filter(ofStopped));
    const rows = await device.rows();
    await this.#pushThrough(device, batchSize, () => rows);
  }

  /** 另一台先删掉一行、推上去，这一台再推到推完：最后的上级都在的行都在、值也对，不然就是报过被拒的 */
  async #pushAfterRemoval(device: PushOrderDevice, batchSize: number): Promise<void> {
    const before = new Map((await serverRows(server)).map(itemOf));
    await this.#removeElsewhere(
      devices.find(other => other !== device)!,
      before
    );
    const remaining = new Set((await serverRows(server)).map(line => itemOf(line)[0]));
    const expected = this.#expectedAfter(before, remaining);
    const { isUntouched, refused } = await this.#pushUntilDone(device, batchSize);
    const after = new Map((await serverRows(server)).map(itemOf));
    const isExcused = (id: string): boolean => refused.has(id) && !before.has(id);
    const lost = [...expected.keys()].filter(id => !after.has(id) && !isExcused(id));
    expect(lost.map(id => this.#nameOf(id))).toEqual([]);
    const exact = [...expected].filter(([id, isExact]) => isExact && isUntouched && !refused.has(id)).map(([id]) => id);
    expect(exact.map(id => [this.#nameOf(id), after.get(id)])).toEqual(
      exact.map(id => [this.#nameOf(id), this.#items.get(id)])
    );
    this.#items.clear();
    for (const [id, item] of after) this.#items.set(id, item);
  }

  /** 下面挂着任务的不许删，不挑 */
  async #removeElsewhere(other: PushOrderDevice, rows: ReadonlyMap<string, Item>): Promise<void> {
    const removable = [...rows.keys()].filter(id => {
      const doomed = subtreeOf(rows, id);
      return ![...rows.values()].some(({ entity, parent }) => entity === 'Task' && doomed.has(parent!));
    });
    if (removable.length === 0) return;
    const id = this.#dice.pick(removable);
    this.steps.push(`${other.name} 先删掉 ${this.#nameOf(id)}，推上去`);
    await other.remove(rows.get(id)!.entity, id);
    expect(await other.push()).toEqual({ failures: [], rejected: [] });
  }

  /**
   * 推完应该在服务器上的行 → 值是不是也该和本机一样
   *
   * @remarks
   * 原来就有、没被删的都该在，新的要一路往上的上级都在。上级没了的那次挪动会被拒，那一行停在原处，值就不核对了。
   */
  #expectedAfter(before: ReadonlyMap<string, Item>, remaining: ReadonlySet<string>): Map<string, boolean> {
    const gone = new Set([...this.#items.keys()].filter(id => before.has(id) && !remaining.has(id)));
    for (const parent of before.keys()) if (!remaining.has(parent)) gone.add(parent);
    for (const parent of gone) {
      for (const [id, item] of this.#items) if (item.parent === parent && !before.has(id)) gone.add(id);
    }
    const kept = [...this.#items].filter(([id]) => !gone.has(id));
    return new Map(kept.map(([id, { parent }]) => [id, parent === null || !gone.has(parent)]));
  }

  /** 推到什么都不用发为止；停在唯一冲突就照文档说的换个名字，换过了 `isUntouched` 是假。`refused` 是报过被拒的行 */
  async #pushUntilDone(
    device: PushOrderDevice,
    batchSize: number
  ): Promise<{ isUntouched: boolean; refused: ReadonlySet<string> }> {
    let isUntouched = true;
    const refused = new Set<string>();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const sent = server.requests.length;
      const { failures, rejected } = await device.push(batchSize);
      if (rejected.length > 0) this.steps.push(`被拒：${rejected.join('；')}`);
      for (const line of rejected) refused.add(line.split(/[# ]/)[1]);
      if (failures.length === 0 && server.requests.length === sent) return { isUntouched, refused };
      if (failures.length === 0) continue;
      this.steps.push(`停下：${failures.join('；')}`);
      expect(failures.filter(failure => !/unique|dependency/i.test(failure))).toEqual([]);
      isUntouched = false;
      const named = (await device.rows())
        .map(itemOf)
        .filter(([, { entity }]) => entity === 'Shelf' || entity === 'Tree');
      for (const [id, { entity }] of named) await device.rename(entity, id, `换${this.#dice.uuid().slice(0, 6)}`);
    }
    throw new Error('推了五次还没推完');
  }

  /** 不许删上级的那种下级，连同上级一起删掉的不锁，见文件头「绕开的」 */
  #isLockable(id: string, { entity, parent }: Item): boolean {
    return this.#items.has(id) || PARENTS[entity][1] !== 'restrict' || parent === null || this.#items.has(parent);
  }

  async #act(device: PushOrderDevice): Promise<void> {
    if (this.#dice.chance(0.2)) await this.#actTogether(device);
    else if (this.#dice.chance(0.06)) await this.#createTeam(device);
    else await this.#edit(device);
  }

  /** 两三步写在一个事务里 */
  async #actTogether(device: PushOrderDevice): Promise<void> {
    const editor = new TogetherEditor();
    this.steps.push('一个事务开始');
    const count = 2 + Math.floor(this.#dice.next() * 2);
    for (let step = 0; step < count; step += 1) await this.#edit(editor);
    this.steps.push('一个事务结束');
    this.#hasTogether = true;
    await device.together(editor.steps);
  }

  async #edit(editor: Editor): Promise<void> {
    const edit = this.#dice.weighted<(editor: Editor) => Promise<unknown>>([
      [5, target => this.#create(target)],
      [4, target => this.#move(target)],
      [2, target => this.#rename(target)],
      [1, target => this.#remove(target)],
      [3, target => this.#emptyAndRemove(target)],
      [2, target => this.#replaceShelf(target)]
    ]);
    await edit(editor);
  }

  async #create(device: Editor, entity = this.#dice.pick(ENTITY_NAMES)): Promise<string> {
    const id = this.#dice.uuid();
    const parent = this.#parentFor(entity, id);
    const item = { entity, title: this.#titleFor(entity, parent), parent };
    this.#items.set(id, item);
    this.#names.set(id, `${entity}${this.#names.size}`);
    this.steps.push(`建 ${this.#nameOf(id)}「${item.title}」在 ${this.#nameOf(item.parent)}`);
    await device.create(entity, item.title, item.parent, id);
    return id;
  }

  async #move(device: Editor, id = this.#pick(), to?: string | null): Promise<void> {
    if (id === undefined) return;
    const item = this.#items.get(id)!;
    const parent = to === undefined ? this.#parentFor(item.entity, id, item.title) : to;
    if (parent === item.parent) return;
    item.parent = parent;
    this.steps.push(`移 ${this.#nameOf(id)} 到 ${this.#nameOf(parent)}`);
    await device.move(item.entity, id, parent);
  }

  async #rename(device: Editor, id = this.#pick(), to?: string): Promise<void> {
    if (id === undefined) return;
    const item = this.#items.get(id)!;
    const title = to ?? this.#titleFor(item.entity, item.parent);
    if (title === item.title) return;
    item.title = title;
    this.steps.push(`改名 ${this.#nameOf(id)}「${title}」`);
    await device.rename(item.entity, id, title);
  }

  /** 连同下面的一起删；挂在里面的任务不许删上级，先挪走 */
  async #remove(device: Editor, id = this.#pick()): Promise<void> {
    if (id === undefined) return;
    const doomed = this.#subtree(id);
    const tasks = [...this.#items].filter(([, { entity, parent }]) => entity === 'Task' && doomed.has(parent!));
    const refuges = [null, ...this.#idsOf('Folder').filter(folder => !doomed.has(folder))];
    for (const [task] of tasks) if (!doomed.has(task)) await this.#move(device, task, this.#dice.pick(refuges));
    this.steps.push(`删 ${this.#nameOf(id)}`);
    await device.remove(this.#items.get(id)!.entity, id);
    for (const gone of doomed) this.#items.delete(gone);
    for (const item of this.#items.values()) if (item.parent && doomed.has(item.parent)) item.parent = null;
  }

  /** 把里面的一部分移走，再删掉这个上级 */
  async #emptyAndRemove(device: Editor): Promise<void> {
    const old = this.#pick(['Folder', 'Folder', 'Shelf', 'Team', 'Tree', 'Tree']);
    if (old === undefined) return;
    if (this.#dice.chance(0.3)) await this.#create(device, this.#items.get(old)!.entity);
    const inside = [...this.#subtree(old)].filter(id => id !== old);
    for (const id of inside) if (this.#items.has(id) && this.#dice.chance(0.7)) await this.#move(device, id);
    await this.#remove(device, old);
  }

  /** 新书架顶替旧书架：里面的搬过去，删掉旧的，再改成旧名字 */
  async #replaceShelf(device: Editor): Promise<void> {
    const old = this.#pick(['Shelf']);
    if (old === undefined) return;
    const { title } = this.#items.get(old)!;
    const fresh = await this.#create(device, 'Shelf');
    const inside = [...this.#items].filter(([id, { parent }]) => parent === old && id !== fresh);
    for (const [id] of inside) if (!this.#subtree(id).has(fresh)) await this.#move(device, id, fresh);
    if (this.#subtree(old).has(fresh)) await this.#move(device, fresh, null);
    await this.#remove(device, old);
    await this.#rename(device, fresh, title);
  }

  /** 小组与组长互相引用，一个事务里建 */
  async #createTeam(device: PushOrderDevice): Promise<void> {
    const [team, lead] = [this.#dice.uuid(), this.#dice.uuid()];
    this.#items.set(team, { entity: 'Team', title: '组', parent: lead });
    this.#items.set(lead, { entity: 'Member', title: '组长', parent: team });
    for (const id of [team, lead]) this.#names.set(id, `${this.#items.get(id)!.entity}${this.#names.size}`);
    this.steps.push(`一起建 ${this.#nameOf(team)} 与组长 ${this.#nameOf(lead)}`);
    await device.createTogether([
      ['Team', team, '组', lead],
      ['Member', lead, '组长', team]
    ]);
  }

  #nameOf(id: string | null): string {
    return id === null ? '最外层' : (this.#names.get(id) ?? id);
  }

  #idsOf(...entities: readonly EntityName[]): string[] {
    return [...this.#items].filter(([, { entity }]) => entities.includes(entity)).map(([id]) => id);
  }

  #pick(entities: readonly EntityName[] = ENTITY_NAMES): string | undefined {
    const ids = this.#idsOf(...entities);
    return ids.length > 0 ? this.#dice.pick(ids) : undefined;
  }

  /** 挑一个上级：不挑自己下面的，也不挑下面已经有这个名字的 */
  #parentFor(entity: EntityName, id: string, title?: string): string | null {
    const [parentEntity] = PARENTS[entity];
    const own = parentEntity === entity ? this.#subtree(id) : new Set<string>();
    const candidates = this.#idsOf(parentEntity).filter(
      candidate => !own.has(candidate) && (title === undefined || !this.#takenTitles(entity, candidate).has(title))
    );
    return candidates.length > 0 && this.#dice.chance(0.8) ? this.#dice.pick(candidates) : null;
  }

  #titleFor(entity: EntityName, parent: string | null): string {
    const used = this.#takenTitles(entity, parent);
    const free = TITLES.filter(title => !used.has(title));
    return free.length > 0 && this.#dice.chance(0.7) ? this.#dice.pick(free) : `名${this.#dice.uuid().slice(0, 6)}`;
  }

  /** 已经有主的名字：书架全表唯一，目录在同一个上级下面唯一（没有上级的不管） */
  #takenTitles(entity: EntityName, parent: string | null): ReadonlySet<string> {
    const isRival = (item: Item): boolean =>
      item.entity === entity &&
      (entity === 'Shelf' || (entity === 'Tree' && parent !== null && item.parent === parent));
    return new Set([...this.#items.values()].filter(isRival).map(({ title }) => title));
  }

  #subtree(id: string): Set<string> {
    return subtreeOf(this.#items, id);
  }
}

const converges = async (seed: number, obstacle: Obstacle): Promise<void> => {
  const run = new Run(seed);
  try {
    await run.play(obstacle);
  } catch (error) {
    throw new Error(`种子 ${seed}：${String(error)}\n${run.steps.join('\n')}`, { cause: error });
  }
};

describe('随便攒几步再推，服务器、推的那台、另一台设备三方一致', { timeout: 120_000 }, () => {
  it.each(SEEDS)('种子 %s：都推得上去，一条不差', seed => converges(seed, '没有'));

  it.each(SEEDS)('种子 %s：有的行改不动、删不掉，没删过的一条不少', seed => converges(seed, '锁住几行'));

  it.each(SEEDS)('种子 %s：另一台先删掉一行，少了的新行都报过被拒', seed => converges(seed, '另一台先删一行'));
});
