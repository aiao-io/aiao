/**
 * @fileoverview 随机收敛：三台设备同时改、同时推，途中有请求送不到、回执丢了、又接着改。最后三方一致，没人删过的行一条不少。
 *
 * @remarks
 * 与 `push-order-convergence.spec.ts` 的分工：那边两台设备轮流改，结果应该一条不差；这边谁先谁后说不准，不核对每一行最后
 * 是什么样，只核对两件事：
 *
 * - **三方一致**：都推完、拉齐之后，每台设备与服务器逐行相同；
 * - **不多丢**：行不见了，必须说得出是谁删的。一台设备删上级时，它眼里在里面的一起删；别的设备同时放进去的，服务器也会一起
 *   删；别的设备同时在里面新建的，上级先没了就建不成（以 `dependency` 被拒）。除此之外都要在——尤其是删的那台自己先挪走的。
 *
 * 推送停下（请求没送到、唯一冲突）不算错，接着推要推得完。
 *
 * **多跑**：见 `dice-fixture.ts`。失败时打出这个种子做过的每一步。
 *
 * **绕开的**，都与先推什么后推什么无关：
 *
 * - 同一轮里两台设备不改同一行：两边同时改同一行归 `sync-convergence.spec.ts` 管。
 * - 任务（外键 `RESTRICT`）不参加：一台删文件夹、另一台同时往里加任务，PostgreSQL 18 报 23001，参考 SQL 不把它归成拒绝，
 *   推送停住，要先把任务挪走。
 * - 新建的回执丢了，重推之前不删它：本机当它没推过，新建与删除互相抵消，服务器上那一行就留下了。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Dice, SEEDS } from './dice-fixture.js';
import {
  type EntityName,
  expectAllAgree,
  openPushOrderServer,
  PushOrderDevice,
  serverRows
} from './push-order-fixture.js';
import type { ReferenceServer } from './reference-sql-remote-fixture.js';

/** 上级是哪张表；上级删掉时跟着删的为真，只是断开的为假 */
const PARENTS = {
  Folder: ['Folder', true],
  File: ['Folder', true],
  Note: ['Folder', false],
  Team: ['Member', false],
  Member: ['Team', true],
  Shelf: ['Shelf', true],
  Book: ['Shelf', true]
} as const satisfies Partial<Record<EntityName, readonly [EntityName, boolean]>>;
type Kind = keyof typeof PARENTS;
const KINDS = Object.keys(PARENTS) as Kind[];

interface Item {
  readonly entity: Kind;
  readonly title: string;
  readonly parent: string | null;
}
type View = Map<string, Item>;

const viewOf = (lines: readonly string[]): View =>
  new Map(
    lines.map(line => {
      const [entity, id, title, , parent] = line.split(' ');
      return [id, { entity: entity as Kind, title, parent: parent === '-' ? null : parent }];
    })
  );

/** 删掉它会一起没的行，含它自己 */
const subtreeOf = (view: View, id: string): Set<string> => {
  const doomed = new Set([id]);
  for (const parent of doomed) {
    for (const [child, item] of view) if (item.parent === parent && PARENTS[item.entity][1]) doomed.add(child);
  }
  return doomed;
};

interface Placement {
  readonly by: PushOrderDevice;
  readonly child: string;
  readonly parent: string;
}
interface Removal {
  readonly by: PushOrderDevice;
  /** 删的那台眼里一起没的 */
  readonly doomed: ReadonlySet<string>;
  /** 删之前它自己放过位置的行：远端先收到挪动，这几行按它放的位置算 */
  readonly placed: ReadonlySet<string>;
}

let server: ReferenceServer;
beforeAll(async () => void (server = await openPushOrderServer()), 60_000);
afterAll(() => server?.close());

const devices: PushOrderDevice[] = [];
afterEach(async () => {
  for (const device of devices.splice(0)) await device.close();
  await server.reset();
});

class Run {
  readonly #dice: Dice;
  /** 每台各用各的骰子：同时推的时候谁先抽到说不准，共用一个就复现不了 */
  readonly #diceOf = new Map<PushOrderDevice, Dice>();
  readonly #names = new Map<string, string>();
  /** 书架归建它的那台管：名字唯一，别人不改名、不删 */
  readonly #owners = new Map<string, PushOrderDevice>();
  /** 这一轮里谁动过哪一行 */
  readonly #touchedBy = new Map<string, PushOrderDevice>();
  /** 建了、回执可能丢了的 */
  readonly #unsure = new Set<string>();
  readonly #created = new Map<string, Item>();
  readonly #placements: Placement[] = [];
  readonly #removals: Removal[] = [];
  /** 这一轮开始时服务器上的样子 */
  #base: View = new Map();
  readonly steps: string[] = [];

  constructor(seed: number) {
    this.#dice = new Dice(seed);
  }

  async play(): Promise<void> {
    for (const name of ['甲', '乙', '丙']) {
      const device = await PushOrderDevice.open(name, server);
      devices.push(device);
      this.#diceOf.set(device, new Dice(Math.floor(this.#dice.next() * 2 ** 31)));
    }
    for (let round = 0; round < 4; round += 1) {
      this.steps.push(`—— 第 ${round + 1} 轮`);
      await this.#startRound();
      const count = 6 + Math.floor(this.#dice.next() * 14);
      for (let step = 0; step < count; step += 1) await this.#act(this.#dice.pick(devices));
      await Promise.all(devices.map(device => this.#pushAll(device)));
      // 拉下来的可能让本机的改动有了新结论，再各推一次
      for (const device of devices) {
        await device.pull();
        expect(await this.#push(device), `${device.name} 拉完再推`).toEqual([]);
      }
      await expectAllAgree(server, devices);
      this.#expectNothingElseLost(viewOf(await serverRows(server)));
    }
  }

  async #startRound(): Promise<void> {
    this.#base = viewOf(await serverRows(server));
    this.#touchedBy.clear();
    this.#created.clear();
    this.#placements.length = 0;
    this.#removals.length = 0;
  }

  /** 推到推完为止；第一次多半会断在某一次请求上，断了再改几步 */
  async #pushAll(device: PushOrderDevice): Promise<void> {
    const remote = await device.remote();
    const dice = this.#diceOf.get(device)!;
    const requestAt = (probability: number): number => (dice.chance(probability) ? 1 + Math.floor(dice.next() * 4) : 0);
    const [failAt, changeAt] = [requestAt(0.5), requestAt(0.4)];
    const isLost = dice.chance(0.4);
    let requests = 0;
    const fail = (): never => {
      throw new Error('网络断了');
    };
    remote.beforeMerge = async () => {
      requests += 1;
      if (requests === changeAt) await this.#act(device);
      if (requests === failAt && !isLost) fail();
    };
    remote.afterMerge = async () => {
      if (requests === failAt && isLost) fail();
    };
    const unsure = isLost ? [...this.#created.keys()].filter(id => this.#touchedBy.get(id) === device) : [];
    for (const id of unsure) this.#unsure.add(id);
    const failures = await this.#push(device);
    remote.beforeMerge = undefined;
    remote.afterMerge = undefined;
    if (failures.length > 0) {
      this.steps.push(`${device.name} 停在第 ${failAt} 次请求${isLost ? '，回执丢了' : ''}`);
      for (let step = 0; step < 3; step += 1) await this.#act(device);
    }
    expect(await this.#push(device), `${device.name} 接着推`).toEqual([]);
    for (const id of unsure) this.#unsure.delete(id);
  }

  async #push(device: PushOrderDevice): Promise<string[]> {
    const { failures } = await device.push(this.#diceOf.get(device)!.pick([1, 2, 3, 1000]));
    return failures;
  }

  #expectNothingElseLost(after: View): void {
    const excused = new Set(this.#removals.flatMap(removal => [...this.#lostWith(removal)]));
    const lost = [...this.#base.keys(), ...this.#created.keys()].filter(id => !after.has(id) && !excused.has(id));
    expect(lost.map(id => this.#nameOf(id))).toEqual([]);
  }

  /** 这一次删除说得过去的损失：删的那台眼里的，加上别人同时放进去的，和跟着它们一起没的 */
  #lostWith({ by, doomed, placed }: Removal): Set<string> {
    const lost = new Set(doomed);
    for (const parent of lost) {
      for (const placement of this.#placements) {
        // 删的那台自己放的，只有放进它没看到会没的行下面才算
        const isUnseen = placement.by !== by || !doomed.has(parent);
        if (placement.parent === parent && isUnseen) lost.add(placement.child);
      }
      for (const [child, item] of this.#base) {
        if (item.parent === parent && PARENTS[item.entity][1] && !placed.has(child)) lost.add(child);
      }
    }
    return lost;
  }

  async #act(device: PushOrderDevice): Promise<void> {
    const view = viewOf(await device.rows());
    const act = this.#diceOf.get(device)!.weighted<(device: PushOrderDevice, view: View) => Promise<unknown>>([
      [5, (target, rows) => this.#create(target, rows)],
      [4, (target, rows) => this.#move(target, rows, this.#pick(target, rows))],
      [2, (target, rows) => this.#rename(target, rows)],
      [3, (target, rows) => this.#emptyAndRemove(target, rows)],
      [2, (target, rows) => this.#replaceShelf(target, rows)]
    ]);
    await act(device, view);
  }

  async #create(device: PushOrderDevice, view: View, kind?: Kind): Promise<string> {
    const dice = this.#diceOf.get(device)!;
    const [entity, id] = [kind ?? dice.pick(KINDS), dice.uuid()];
    const item = { entity, title: `名${id.slice(0, 6)}`, parent: this.#parentFor(dice, view, entity, id) };
    this.#names.set(id, `${entity}${this.#names.size}`);
    this.#created.set(id, item);
    if (entity === 'Shelf') this.#owners.set(id, device);
    this.#write(device, view, id, item);
    this.steps.push(`${device.name} 建 ${this.#nameOf(id)} 在 ${this.#nameOf(item.parent)}`);
    await device.create(entity, item.title, item.parent, id);
    return id;
  }

  async #move(device: PushOrderDevice, view: View, id: string | undefined, to?: string | null): Promise<void> {
    const item = id === undefined ? undefined : view.get(id);
    if (id === undefined || !item) return;
    const parent = to === undefined ? this.#parentFor(this.#diceOf.get(device)!, view, item.entity, id) : to;
    if (parent === item.parent) return;
    this.#write(device, view, id, { ...item, parent });
    this.steps.push(`${device.name} 移 ${this.#nameOf(id)} 到 ${this.#nameOf(parent)}`);
    await device.move(item.entity, id, parent);
  }

  async #rename(device: PushOrderDevice, view: View, id = this.#pick(device, view), to?: string): Promise<void> {
    const item = id === undefined ? undefined : view.get(id);
    if (id === undefined || !item) return;
    const title = to ?? `名${this.#diceOf.get(device)!.uuid().slice(0, 6)}`;
    this.#write(device, view, id, { ...item, title });
    this.steps.push(`${device.name} 改名 ${this.#nameOf(id)}「${title}」`);
    await device.rename(item.entity, id, title);
  }

  /** 把里面的一部分移走，再删掉这个上级 */
  async #emptyAndRemove(device: PushOrderDevice, view: View): Promise<void> {
    const old = this.#pick(device, view, ['Folder', 'Shelf', 'Team', 'File', 'Note']);
    if (old === undefined) return;
    for (const id of subtreeOf(view, old)) {
      if (id !== old && this.#isFree(device, id) && this.#diceOf.get(device)!.chance(0.7))
        await this.#move(device, view, id);
    }
    await this.#remove(device, view, old);
  }

  /** 新书架顶替旧书架：里面的搬过去，删掉旧的，再改成旧名字 */
  async #replaceShelf(device: PushOrderDevice, view: View): Promise<void> {
    const old = this.#pick(device, view, ['Shelf']);
    if (old === undefined) return;
    const { title } = view.get(old)!;
    const inside = [...view].filter(([, { parent }]) => parent === old).map(([id]) => id);
    const fresh = await this.#create(device, new Map(), 'Shelf');
    view.set(fresh, this.#created.get(fresh)!);
    for (const id of inside) if (this.#isFree(device, id)) await this.#move(device, view, id, fresh);
    if (await this.#remove(device, view, old)) await this.#rename(device, view, fresh, title);
  }

  /** 里面有别人的书架、别人这一轮动过的行、回执可能丢了的行时不删 */
  async #remove(device: PushOrderDevice, view: View, id: string): Promise<boolean> {
    const doomed = subtreeOf(view, id);
    if ([...doomed].some(gone => !this.#isFree(device, gone) || this.#unsure.has(gone))) return false;
    const placed = this.#placements.filter(({ by }) => by === device).map(({ child }) => child);
    const outside = [...this.#base.keys()].filter(child => this.#touchedBy.get(child) === device && !doomed.has(child));
    this.#removals.push({ by: device, doomed, placed: new Set([...placed, ...outside]) });
    for (const gone of doomed) this.#touchedBy.set(gone, device);
    this.steps.push(`${device.name} 删 ${this.#nameOf(id)}`);
    await device.remove(view.get(id)!.entity, id);
    for (const gone of doomed) view.delete(gone);
    return true;
  }

  #write(device: PushOrderDevice, view: View, id: string, item: Item): void {
    view.set(id, item);
    this.#touchedBy.set(id, device);
    // 只是断开的那几种外键，挪进去被拒会退回原处，新建被拒就没有这一行了
    if (item.parent !== null && (PARENTS[item.entity][1] || this.#created.has(id))) {
      this.#placements.push({ by: device, child: id, parent: item.parent });
    }
  }

  /** 这一轮别人没动过；书架只有建它的那台能动 */
  #isFree(device: PushOrderDevice, id: string): boolean {
    return (this.#touchedBy.get(id) ?? device) === device && (this.#owners.get(id) ?? device) === device;
  }

  #pick(device: PushOrderDevice, view: View, kinds: readonly Kind[] = KINDS): string | undefined {
    const ids = [...view].filter(([id, { entity }]) => kinds.includes(entity) && this.#isFree(device, id));
    return ids.length > 0 ? this.#diceOf.get(device)!.pick(ids)[0] : undefined;
  }

  /** 挑一个上级，不挑自己下面的 */
  #parentFor(dice: Dice, view: View, entity: Kind, id: string): string | null {
    const own = subtreeOf(view, id);
    const candidates = [...view].filter(([other, item]) => item.entity === PARENTS[entity][0] && !own.has(other));
    return candidates.length > 0 && dice.chance(0.8) ? dice.pick(candidates)[0] : null;
  }

  #nameOf(id: string | null): string {
    return id === null ? '最外层' : (this.#names.get(id) ?? id);
  }
}

describe('三台设备同时改、同时推，途中断开又接着改', { timeout: 120_000 }, () => {
  it.each(SEEDS)('种子 %s：三方一致，没人删过的一条不少', async seed => {
    const run = new Run(seed);
    try {
      await run.play();
    } catch (error) {
      throw new Error(`种子 ${seed}：${String(error)}\n${run.steps.join('\n')}`, { cause: error });
    }
  });
});
