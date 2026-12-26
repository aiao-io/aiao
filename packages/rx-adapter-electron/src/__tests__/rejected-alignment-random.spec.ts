/**
 * @fileoverview 随机对照：两条真库上随便改、分支、切换，推送时一部分被拒，之后本机该是什么样子。
 *
 * 每个种子是一串固定的操作：甲在几条分支上建、改、挪、删，乙另外改远端，推送时锁住几行。每次推完核对：
 *
 * - 原地拉一次，远端还在、本机推之前也有的行，一条不少；
 * - 还没有分支时，本机和服务器一致；有了分支，停在 `main` 上时没被拒过的行一致；
 * - 切到别的每一条分支再切回来，没被拒过的行不变。被拒过的行只要求每个字段是远端或者本机有过的值，也可以整行不在：
 *   切换照日志原样重放，被拒的改动可能又出现，见 `rejected-replay.spec.ts`；
 * - 每次切换都要切得过去；
 * - 当前分支和它的祖先上，没有哪条改动推完了还没有回执。建了又删、互相抵消的除外。
 *
 * **绕开的**，是原有的问题，与被拒无关：
 *
 * - 拉到的别人的值不进变更日志，本机也改过同一行时，切走再切回会变回本机的旧值；在别人删掉的文件夹里建过、已经推上去的文件，
 *   切回来时撞上外键。所以乙只碰甲没有改过的行，被拒的改动也算改过。
 * - 从自己没有改动的分支上再分一条，切到没有改动的 `main` 时什么都不撤。所以只从改过的分支上分。
 * - 在一条分支上拉到别人的新建、在另一条上拉到它的删除，两条抵消，那一行留在本机。所以乙不删分出分支之后才建的行。
 *
 * **不去碰的**是写在文档里的限制，各有固定的用例：
 *
 * - 停在 `main` 上推送、新建被拒，子分支有行挂在它下面：切不到那条子分支。所以那时不锁还没推过的行。
 * - 删除被拒的任务，切走再切回来又没了，本机再删它的文件夹，`RESTRICT` 让推送停住。所以不删这样的文件夹。
 * - 文件夹删了、里面有一行不让删：`CASCADE` 由远端一起删掉，`RESTRICT` 在 PostgreSQL 18 上推送停住。所以不锁这样的行。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { LOCAL_DATABASES, ReferenceServer, stopLocalDatabases } from './reference-server-fixture.js';
import { Device, serverRows, type Table, TABLES } from './rejected-replay-fixture.js';

/** PGlite 每台设备开一个库，一个种子要几秒，平时只跑一个 */
const DEFAULT_SEEDS: Readonly<Record<string, string>> = { SQLite: '1-3', PGlite: '1-1' };
const seedsOf = (database: string): number[] => {
  const range = (import.meta.env['VITE_REJECTED_SEEDS'] as string | undefined) ?? DEFAULT_SEEDS[database];
  const [first, last] = range.split('-').map(Number);
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
};
const STEPS = 30;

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
}

const OWN_TABLES: readonly Table[] = ['ReplayFolder', 'ReplayFile', 'ReplayFile', 'ReplayTask', 'ReplayShelf'];
/** 装在文件夹里的 */
const INSIDE: ReadonlySet<Table> = new Set(['ReplayFile', 'ReplayTask']);
const LABELS: Readonly<Partial<Record<Table, string>>> = {
  ReplayFolder: '夹',
  ReplayFile: '件',
  ReplayTask: '任务',
  ReplayShelf: '架'
};

interface Item {
  readonly table: Table;
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly folder: string;
}

const itemOf = (table: Table, line: string): Item => {
  const [id, title, note, folder] = line.split(' ');
  return { table, id, title, note, folder };
};

const idOf = (line: string): string => line.split(' ')[0];

/** 一行的每个字段：`行 第几列` 与它的值 */
const fieldsOf = (line: string): [key: string, value: string][] =>
  line.split(' ').map((value, index) => [`${idOf(line)} ${index}`, value]);

/** 一个种子 */
class Run {
  readonly #dice: Dice;
  readonly #server: ReferenceServer;
  readonly #mine: Device;
  readonly #other: Device;
  readonly #tables = new Map<string, Table>();
  readonly #names = new Map<string, string>();
  readonly #branches = ['main'];
  /** 分支 → 从哪条分出来 */
  readonly #parents = new Map<string, string>();
  /** 有自己的改动的分支，见文件头 */
  readonly #edited = new Set(['main']);
  /** 被拒过的行 */
  readonly #refused = new Set<string>();
  /** `行 第几列` → 远端与本机有过的值 */
  readonly #seen = new Map<string, Set<string>>();
  /** 分出分支之后乙才建的 */
  readonly #late = new Set<string>();
  /** 上级文件夹已经被甲删掉的 */
  readonly #doomed = new Set<string>();
  /** 乙写过的 `行 字段`；整行删掉的记 `行 *` */
  readonly #foreign = new Set<string>();
  #branch = 'main';
  #written = 0;
  readonly steps: string[] = [];

  constructor(seed: number, server: ReferenceServer, [mine, other]: readonly Device[]) {
    this.#dice = new Dice(seed);
    this.#server = server;
    this.#mine = mine;
    this.#other = other;
  }

  async play(): Promise<void> {
    for (let index = 0; index < 3; index++) await this.#create(this.#other, index < 2 ? 'ReplayFolder' : 'ReplayFile');
    await this.#other.push();
    await this.#mine.pull();
    for (let step = 0; step < STEPS; step++) await this.#step();
    await this.#push();
  }

  #step(): Promise<unknown> {
    const roll = this.#dice.next();
    if (roll < 0.5) return this.#edit();
    if (roll < 0.58) return this.#fork();
    if (roll < 0.74) return this.#switch(this.#dice.pick(this.#branches));
    if (roll < 0.84) return this.#theirs();
    return this.#push();
  }

  async #edit(): Promise<void> {
    const items = await this.#items(this.#mine);
    const roll = this.#dice.next();
    if (items.length === 0 || roll < 0.25) {
      await this.#create(this.#mine, this.#dice.pick(OWN_TABLES));
      return;
    }
    const { table, id } = this.#dice.pick(items);
    if (roll < 0.4) {
      // 还挂着任务的文件夹删不掉
      if (items.some(item => item.table === 'ReplayTask' && item.folder === id)) return;
      if (this.#branch !== 'main' && [...this.#foreign].some(key => key.startsWith(id))) return;
      const inside = (await serverRows(this.#server)).filter(line => line.endsWith(` ${id}`)).map(idOf);
      if (inside.some(child => this.#refused.has(child) && this.#tables.get(child) === 'ReplayTask')) return;
      this.#log(`删 ${this.#nameOf(id)}`);
      this.#edited.add(this.#branch);
      for (const child of inside) this.#doomed.add(child);
      await this.#mine.remove(table, id);
      return;
    }
    const field = this.#dice.pick(['title', 'note', ...(INSIDE.has(table) ? ['folderId'] : [])]);
    if (this.#branch !== 'main' && this.#foreign.has(`${id} ${field}`)) return;
    const value = field === 'folderId' ? await this.#folder(this.#mine) : this.#text(table, field, items);
    if (value === undefined) return;
    this.#log(`${this.#nameOf(id)}.${field} = ${this.#nameOf(String(value))}`);
    await this.#mine.update(table, id, { [field]: value });
    this.#edited.add(this.#branch);
  }

  async #create(device: Device, table: Table): Promise<void> {
    const id = this.#uuid();
    const title = this.#text(table, 'title', await this.#items(device));
    if (title === undefined) return;
    this.#names.set(id, `${LABELS[table]}${this.#names.size}`);
    this.#tables.set(id, table);
    const folderId = INSIDE.has(table) ? await this.#folder(device) : undefined;
    this.#log(
      `${device === this.#other ? '乙' : ''}建 ${this.#nameOf(id)}「${title}」在 ${this.#nameOf(folderId ?? '')}`
    );
    if (device === this.#mine) this.#edited.add(this.#branch);
    else if (this.#branches.length > 1) this.#late.add(id);
    await device.create(table, { title, note: 'n', ...(INSIDE.has(table) ? { folderId } : {}) }, id);
  }

  async #folder(device: Device): Promise<string | null> {
    // 甲可能在别的分支上删掉了它，乙不往里放：切过去再切回来，里面的就没了
    const touched = device === this.#other ? await this.#mine.touchedRows() : new Set<string>();
    const folders = (await this.#items(device)).filter(
      ({ table, id }) => table === 'ReplayFolder' && !this.#foreign.has(`${id} *`) && !touched.has(id)
    );
    return folders.length > 0 && this.#dice.chance(0.85) ? this.#dice.pick(folders).id : null;
  }

  async #fork(): Promise<void> {
    if (this.#branches.length > 3 || !this.#edited.has(this.#branch)) return;
    const branch = `b${this.#branches.length}`;
    this.#branches.push(branch);
    this.#parents.set(branch, this.#branch);
    this.#log(`分出 ${branch}`);
    await this.#mine.rx.versionManager.createBranch(branch);
    if (this.#dice.chance(0.6)) await this.#switch(branch);
  }

  /** 当前分支和它的祖先：推送管的是这几条 */
  #lineage(): string[] {
    const lineage = [this.#branch];
    for (let parent = this.#parents.get(this.#branch); parent; parent = this.#parents.get(parent)) lineage.push(parent);
    return lineage;
  }

  async #switch(branch: string): Promise<void> {
    if (branch === this.#branch) return;
    this.#log(`切 ${this.#branch} → ${branch}`);
    this.#remember(await this.#mine.rows());
    await this.#mine.switchTo(branch);
    this.#branch = branch;
  }

  /** 乙改一处，推上去；还没有别的分支时，甲有时抢着也改同一处，见文件头。之后甲拉取 */
  async #theirs(): Promise<void> {
    await this.#other.pull();
    const touched = await this.#mine.touchedRows();
    const items = (await this.#items(this.#other)).filter(({ id }) => !touched.has(id));
    const roll = this.#dice.next();
    if (items.length === 0 || roll < 0.2)
      await this.#create(this.#other, this.#dice.pick(['ReplayFolder', 'ReplayFile'] as const));
    else {
      const { table, id } = this.#dice.pick(items);
      const all = await this.#items(this.#other);
      const isEmpty = !all.some(({ folder }) => folder === id);
      if (roll < 0.4 && isEmpty && !this.#late.has(id)) {
        this.#log(`乙删 ${this.#nameOf(id)}`);
        this.#foreign.add(`${id} *`);
        await this.#other.remove(table, id);
      } else {
        const field = this.#dice.pick(['title', 'note']);
        const value = `远${this.#value()}`;
        this.#log(`乙 ${this.#nameOf(id)}.${field} = ${value}`);
        this.#foreign.add(`${id} ${field}`);
        await this.#other.update(table, id, { [field]: value });
        await this.#other.push();
        const isHere = (await this.#items(this.#mine)).some(item => item.id === id);
        if (this.#branches.length === 1 && isHere && this.#dice.chance(0.6)) {
          const contested = this.#value();
          this.#log(`甲抢着改 ${this.#nameOf(id)}.${field} = ${contested}`);
          await this.#mine.update(table, id, { [field]: contested });
        }
      }
    }
    await this.#other.push();
    this.#log('拉');
    await this.#mine.pull();
  }

  async #push(): Promise<void> {
    const onServer = await serverRows(this.#server);
    const isFresh = (id: string): boolean => !onServer.some(line => line.startsWith(id));
    const isAvoided = (id: string): boolean =>
      this.#doomed.has(id) || (this.#branch === 'main' && this.#branches.length > 1 && isFresh(id));
    const before = await this.#mine.rows();
    const ids = new Set([...onServer, ...before].map(idOf));
    const locked = [...ids].filter(id => this.#dice.chance(0.4) && !isAvoided(id));
    for (const id of locked) await this.#server.lock(id);
    this.#remember([...onServer, ...before]);
    this.#log(`推；锁住 ${locked.map(id => this.#nameOf(id)).join('、') || '无'}`);
    const { failures, refused } = await this.#mine.tryPush();
    // 名字要给别人、改名却被拒：推送停下，解锁之后推得完
    if (failures.length > 0) this.#log(`停下：${failures.join('；')}`);
    expect(failures.filter(failure => !/unique|still held|dependency/i.test(failure))).toEqual([]);
    if (failures.length > 0) for (const id of locked) await this.#server.unlock(id);
    // 往返期间没人改，第二次把留下的结清
    refused.push(...(await this.#mine.push()));
    await expect.poll(() => this.#mine.pendingCount()).toBe(0);
    const unanswered = await this.#mine.unanswered(this.#lineage());
    expect(unanswered.map(line => line.replace(/^\S+/, id => this.#nameOf(id)))).toEqual([]);
    for (const id of locked) await this.#server.unlock(id);
    this.#log(`推；被拒 ${refused.map(line => line.replace(/^\S+/, id => this.#nameOf(id))).join('、') || '无'}`);
    for (const line of refused) this.#refused.add(idOf(line));
    await this.#checkPulled(before);
    await this.#checkSwitching();
  }

  /** 原地拉一次，见文件头 */
  async #checkPulled(before: readonly string[]): Promise<void> {
    await this.#mine.pull();
    const [rows, pushed] = [await this.#mine.rows(), await serverRows(this.#server)];
    this.#log(`  服务器 ${this.#show(pushed)}`);
    this.#log(`  本机 ${this.#show(rows)}`);
    this.#remember([...pushed, ...rows]);
    const [had, left] = [new Set(before.map(idOf)), new Set(rows.map(idOf))];
    const lost = pushed.filter(line => had.has(idOf(line)) && !left.has(idOf(line)));
    expect(this.#show(lost), '远端还在，本机少了').toEqual('');
    if (this.#branches.length === 1) expect(this.#show(rows)).toEqual(this.#show(pushed));
    else if (this.#branch === 'main') this.#expectAlike(pushed, rows, '`main` 与服务器');
  }

  /** 切到别的每一条分支再切回来，见文件头 */
  async #checkSwitching(): Promise<void> {
    const home = this.#branch;
    const rows = await this.#mine.rows();
    for (const branch of this.#branches) {
      if (branch === home) continue;
      await this.#switch(branch);
      await this.#switch(home);
      this.#expectAlike(rows, await this.#mine.rows(), `${home} → ${branch} → ${home}`);
    }
  }

  /** 没被拒过的行一样；被拒过的，每个字段都是有过的值 */
  #expectAlike(expected: readonly string[], actual: readonly string[], label: string): void {
    const settled = (lines: readonly string[]): string =>
      this.#show(lines.filter(line => !this.#refused.has(idOf(line))));
    expect(settled(actual), label).toEqual(settled(expected));
    const strange = actual.filter(line => fieldsOf(line).some(([key, value]) => !this.#seen.get(key)?.has(value)));
    expect(this.#show(strange), `${label}，从来没有过的值`).toEqual('');
  }

  #remember(lines: readonly string[]): void {
    for (const [key, value] of lines.flatMap(fieldsOf)) {
      const values = this.#seen.get(key) ?? new Set();
      this.#seen.set(key, values.add(value));
    }
  }

  async #items(device: Device): Promise<Item[]> {
    return (await device.rows()).map(line => itemOf(this.#tables.get(line.split(' ')[0])!, line));
  }

  #show(rows: readonly string[]): string {
    const named = rows.map(row =>
      row
        .split(' ')
        .map(part => this.#nameOf(part))
        .join(' ')
    );
    return named.sort().join('；');
  }

  #nameOf(id: string): string {
    return this.#names.get(id) ?? id;
  }

  /** 书架的名字从几个里挑还没用的，好让它们互相占；都用上了就没有 */
  #text(table: Table, field: string, items: readonly Item[]): string | undefined {
    if (table !== 'ReplayShelf' || field !== 'title') return this.#value();
    const used = new Set(items.filter(item => item.table === 'ReplayShelf').map(({ title }) => title));
    const free = ['子', '丑', '寅', '卯'].filter(title => !used.has(title));
    return free.length > 0 ? this.#dice.pick(free) : undefined;
  }

  #value(): string {
    this.#written += 1;
    return `v${this.#written}`;
  }

  #uuid(): string {
    const hex = Array.from({ length: 32 }, () => Math.floor(this.#dice.next() * 16).toString(16)).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
  }

  #log(step: string): void {
    this.steps.push(step);
  }
}

describe.each(Object.entries(LOCAL_DATABASES))(
  '随机：推送被拒之后，拉取与切换都不丢行（本地 %s）',
  { timeout: 120_000 },
  (name, local) => {
    const server = new ReferenceServer(TABLES);
    const devices: Device[] = [];

    beforeAll(() => server.start(), 120_000);
    afterEach(async () => {
      for (const { rx } of devices.splice(0)) await rx.disconnectAll();
      await server.reset();
    });
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    });

    it.each(seedsOf(name))('种子 %s', async seed => {
      for (const owner of ['甲', '乙']) devices.push(await Device.open(owner, server, local));
      const run = new Run(seed, server, devices);
      try {
        await run.play();
      } catch (error) {
        throw new Error(`种子 ${seed}：${String(error)}\n${run.steps.join('\n')}`, { cause: error });
      }
    });
  }
);
