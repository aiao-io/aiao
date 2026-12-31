/**
 * @fileoverview 补列之后重放旧的新增记录（US-045 AC#12）：切分支、恢复删掉的行、挂上可写检出位，新字段都与补列时一样。
 *
 * 旧的新增记录里没有后来加的字段。补列给旧行留空的，重放时也留空，不另外生成一个值。
 */
import {
  AiaoRx,
  AiaoRxBranch,
  AiaoRxChange,
  AiaoRxMigration,
  type AiaoRxOptions,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  type MigrationType,
  PropertyType,
  RelationKind,
  type RemoteChange,
  RX_SYSTEM_SCHEMA_WATERMARK,
  type SwitchVersionActions,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { RecordingRemote, REMOTE } from './recording-remote.js';
import { migration, REOPENABLE_LOCALS, stopReopenableLocals } from './reopenable-locals.js';

const NOTE = { name: 'Note', namespace: 'app', tableName: 'note' } as const;
const TITLE = { name: 'title', type: PropertyType.string } as const;
const STATE = { name: 'state', type: PropertyType.string, nullable: true, default: 'draft' } as const;

let generated = 0;
const generate = () => `生成 ${++generated}`;

@Entity({ ...NOTE, properties: [TITLE] })
class NoteBefore extends EntityBase {}

/** 可空字段的三种默认值：函数、加密、常量；只有常量会写进旧行 */
@Entity({
  ...NOTE,
  properties: [
    TITLE,
    { name: 'token', type: PropertyType.string, nullable: true, default: generate },
    { name: 'secret', type: PropertyType.string, nullable: true, encrypted: true, default: '密文' },
    STATE
  ]
})
class NoteAfter extends EntityBase {}

/** `title` 改名成 `heading`，另外多了一列 */
@Entity({ ...NOTE, properties: [{ name: 'heading', type: PropertyType.string }, STATE] })
class NoteRenamed extends EntityBase {}

/** 必填字段的默认值是函数，列由迁移补 */
@Entity({ ...NOTE, properties: [TITLE, { name: 'token', type: PropertyType.string, default: generate }, STATE] })
class NoteWithRequiredToken extends EntityBase {}

const SEEN_AT = { name: 'seenAt', type: PropertyType.date, default: 'CURRENT_TIMESTAMP' } as const;

/** 默认值是当前时刻：可空的由平台补列，必填的由迁移补 */
@Entity({ ...NOTE, properties: [TITLE, { ...SEEN_AT, nullable: true }] })
class NoteMaybeSeen extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, SEEN_AT] })
class NoteSeen extends EntityBase {}

const STAMP = { type: PropertyType.string, default: 'CURRENT_TIMESTAMP' } as const;

/** 文本字段的默认值也可以是当前时刻，列由迁移补 */
@Entity({
  ...NOTE,
  properties: [TITLE, { ...STAMP, name: 'stamp' }, { ...STAMP, name: 'secretStamp', encrypted: true }]
})
class NoteStamped extends EntityBase {}

const LEVEL = { name: 'level', type: PropertyType.string } as const;

/** 第二版加上带常量默认值的字段，由平台补列 */
@Entity({ ...NOTE, properties: [TITLE, { ...LEVEL, default: '普通' }] })
class NoteLevelled extends EntityBase {}

/** 第三版只改了默认值，表不变 */
@Entity({ ...NOTE, properties: [TITLE, { ...LEVEL, default: '高' }] })
class NoteLevelledHigh extends EntityBase {}

/** 可空字段先没有默认值，下一版才加上 */
@Entity({ ...NOTE, properties: [TITLE, { ...LEVEL, nullable: true }] })
class NoteMaybeLevelled extends EntityBase {}

@Entity({ ...NOTE, properties: [TITLE, { ...LEVEL, nullable: true, default: '普通' }] })
class NoteMaybeLevelledLater extends EntityBase {}

/** 第二版补上 `level` 的几种声明，以及第三版的声明 */
const LEVEL_VERSIONS: readonly (readonly [string, object, object])[] = [
  ['可空，默认值没动', { nullable: true, default: '普通' }, { nullable: true, default: '普通' }],
  ['可空，默认值后来去掉', { nullable: true, default: '普通' }, { nullable: true }],
  ['可空，默认值后来换成函数', { nullable: true, default: '普通' }, { nullable: true, default: generate }],
  ['必填，默认值没动', { default: '普通' }, { default: '普通' }],
  ['必填，默认值后来改了', { default: '普通' }, { default: '高' }]
];

const levelVersion = (declared: object, options: object = {}): EntityType => {
  @Entity({ ...NOTE, properties: [TITLE, { ...LEVEL, ...declared }], ...options })
  class NoteVersion extends EntityBase {}
  return NoteVersion;
};

const TYPED = [
  ['quoted', { type: PropertyType.string }, `it's "好"\\n`, '改过'],
  ['done', { type: PropertyType.boolean }, true, false],
  ['due', { type: PropertyType.date }, new Date('2026-01-02T03:04:05.678Z'), new Date('2030-01-01T00:00:00.000Z')],
  ['kind', { type: PropertyType.enum, enum: ["it's", 'b'] }, "it's", 'b'],
  ['tags', { type: PropertyType.stringArray }, ["it's", 'a,b', '{}'], []],
  ['scores', { type: PropertyType.numberArray }, [1.5, -2], [3]],
  ['meta', { type: PropertyType.json }, { "it's": [1, null, true] }, {}],
  ['emptyList', { type: PropertyType.json }, [], ['改过']],
  ['list', { type: PropertyType.json }, [1, "it's", { a: null }], []],
  ['word', { type: PropertyType.json }, `it's "好"\\n`, '改过'],
  ['pairs', { type: PropertyType.keyValue }, { "it's": '{}' }, {}],
  ['count', { type: PropertyType.integer }, -3, 4],
  ['ratio', { type: PropertyType.number }, 0.25, 1],
  ['total', { type: PropertyType.bigint }, 9007199254740993n, 1n],
  // 二进制的默认值不写进表结构：补列时旧行是空的
  ['file', { type: PropertyType.binary, nullable: true }, new Uint8Array([1, 2]), new Uint8Array([3])]
] as const;

/** 各种类型的字段都带常量默认值；下一版全部换掉 */
const typedVersion = (defaultAt: 2 | 3): EntityType => {
  @Entity({
    ...NOTE,
    properties: [TITLE, ...TYPED.map(field => ({ name: field[0], ...field[1], default: field[defaultAt] }) as never)]
  })
  class NoteTyped extends EntityBase {}
  return NoteTyped;
};

type Row = Record<string, unknown>;
const all = () => ({ combinator: 'and' as const, rules: [] });

interface OpenOptions {
  readonly migrate?: (Note: EntityType) => MigrationType[];
  readonly unlock?: boolean;
  /** 笔记之外的实体 */
  readonly others?: readonly EntityType[];
  /** 传了就接上远端，拉取交出这些变更 */
  readonly log?: readonly RemoteChange[];
  /** 收到发给宿主的每个请求 */
  readonly observe?: (payload: unknown) => void;
}

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '补列之后重放旧的新增记录（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (name, local) => {
    const opened: AiaoRx[] = [];

    const open = async (dbName: string, Version: EntityType, options: OpenOptions = {}) => {
      const { migrate, unlock, log, observe, others = [] } = options;
      const [Note, ...rest] = cloneEntityClasses([Version, ...others]);
      const sync: AiaoRxOptions['sync'] =
        log ?
          { type: SyncType.Full, local: { adapter: local.adapter }, remote: { adapter: REMOTE } }
        : { type: SyncType.None, local: { adapter: local.adapter } };
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities: [Note, ...rest],
        migrations: migrate?.(Note) ?? [],
        sync
      });
      rx.adapter(local.adapter, db => local.create(db, observe) as unknown as IAiaoRxAdapter);
      rx.use(aiaoRxPluginHistory);
      rx.use(aiaoRxPluginWorkingTree, {
        worktrees: { adapter: db => local.create(db) as unknown as IAiaoRxAdapter }
      });
      if (log) {
        rx.adapter(REMOTE, db => new RecordingRemote(db, [], log));
        rx.use(aiaoRxPluginSync);
      }
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter & {
        encryption: { unlock(options: { keyBytes: Uint8Array; idleTimeoutMs: number }): Promise<void> };
      };
      if (log) await rx.connect(REMOTE);
      if (unlock) await adapter.encryption.unlock({ keyBytes: new Uint8Array(32).fill(17), idleTimeoutMs: 0 });

      const read = <T>(work: (executor: TransactionExecutor) => Promise<T>) => adapter.transaction(work, false);
      const find = async () =>
        (await read(executor => executor.getRepository(Note).find({ where: all() }))) as (EntityBase & Row)[];
      return {
        rx,
        Note,
        read,
        find,
        /** 按标题排好的 [标题, token, secret, state] */
        rows: async () =>
          (await find())
            .map(row => [row['title'], row['token'], row['secret'], row['state']])
            .sort(([a], [b]) => String(a).localeCompare(String(b))),
        create: async (title: string) => {
          const row = Object.assign(new (Note as new () => EntityBase & Row)(), { title });
          await row.save();
          return row;
        },
        createMany: (titles: readonly string[]) =>
          read(executor =>
            executor.saveMany(titles.map(title => Object.assign(new (Note as new () => EntityBase & Row)(), { title })))
          ),
        forgetSystemWatermark: () =>
          read(executor =>
            executor.query(
              `DELETE FROM ${executor.tableRef(AiaoRxMigration)} WHERE "name" = '${RX_SYSTEM_SCHEMA_WATERMARK}'`
            )
          ),
        mainBranchId: async () => {
          const branches = await read(executor => executor.getRepository(AiaoRxBranch).find({ where: all() }));
          return branches.find(({ id }) => id !== 'feature')!.id;
        },
        newestChangeId: async () => {
          const [change] = await read(executor =>
            executor
              .getRepository(AiaoRxChange)
              .find({ where: { combinator: 'and', rules: [] }, orderBy: [{ field: 'id', sort: 'desc' }], limit: 1 })
          );
          return String(change.id);
        }
      };
    };
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    /** 应用自己的触发器记下改过的行 */
    const touched = name === 'SQLite' ? '"touched"' : '"app"."touched"';
    const TOUCH = `INSERT INTO ${touched} (title) VALUES (NEW."title");`;
    const touchTrigger =
      name === 'SQLite' ?
        [`CREATE TRIGGER "touch" AFTER UPDATE ON "app$note" BEGIN ${TOUCH} END`]
      : [
          `CREATE FUNCTION "app"."touch"() RETURNS trigger AS $$ BEGIN ${TOUCH} RETURN NEW; END; $$ LANGUAGE plpgsql`,
          `CREATE TRIGGER "touch" AFTER UPDATE ON "app"."note" FOR EACH ROW EXECUTE FUNCTION "app"."touch"()`
        ];
    const newName = () => `entity-replay-${crypto.randomUUID()}`;
    const table = name === 'SQLite' ? '"app$note"' : '"app"."note"';

    /** 别的设备在加字段之前新建的一行 */
    const pulledLog = [
      {
        id: 1,
        branchId: 'main',
        namespace: 'app',
        entity: 'Note',
        entityId: crypto.randomUUID(),
        type: 'INSERT',
        patch: { title: '别人的旧记录' },
        inversePatch: null,
        clientId: 'other',
        createdAt: new Date(),
        updatedAt: new Date()
      }
    ] as unknown as RemoteChange[];

    /** main 上比 feature 多一行，切走再切回来就要重放它的新增记录 */
    const branchedLibrary = async (): Promise<string> => {
      const dbName = newName();
      const { rx, create } = await open(dbName, NoteBefore);
      await create('分支之前');
      await rx.versionManager.createBranch('feature');
      await create('分支之后');
      await closeAll();
      return dbName;
    };

    /** 留着一行，另一行在补列之前就删了 */
    const deletedBefore = async (): Promise<string> => {
      const dbName = newName();
      const { create } = await open(dbName, NoteBefore);
      await create('留着的');
      await (await create('要删的')).remove();
      await closeAll();
      return dbName;
    };

    afterEach(closeAll);

    it('切走再切回来：旧行的新字段与补列时一样，新建的行保住保存时的值', async () => {
      const dbName = await branchedLibrary();
      const { rx, rows, create } = await open(dbName, NoteAfter, { unlock: true });
      const old = [
        ['分支之后', null, null, 'draft'],
        ['分支之前', null, null, 'draft']
      ].sort(([a], [b]) => String(a).localeCompare(String(b)));
      expect(await rows()).toEqual(old);
      const { token } = (await create('新建')) as Row;
      expect(token, '用户没给值，save() 照旧补默认值').toMatch(/^生成 \d+$/);
      const before = await rows();
      expect(before).toContainEqual(['新建', token, '密文', 'draft']);

      for (let round = 0; round < 2; round++) {
        await rx.versionManager.switchBranch('feature');
        expect(await rows()).toEqual([['分支之前', null, null, 'draft']]);
        await rx.versionManager.switchBranch('main');
        expect(await rows()).toEqual(before);
      }
    });

    it('默认值是当前时刻的可空字段：切走再切回来，旧行仍是空，新建的行保住保存时的时刻', async () => {
      const dbName = await branchedLibrary();
      const { rx, find, create } = await open(dbName, NoteMaybeSeen);
      const { seenAt } = (await create('新建')) as Row;
      expect(seenAt).toBeInstanceOf(Date);
      const seen = async () => Object.fromEntries((await find()).map(row => [row['title'], row['seenAt']]));
      const before = await seen();
      expect(before).toEqual({ 分支之前: null, 分支之后: null, 新建: seenAt });

      await rx.versionManager.switchBranch('feature');
      expect(await seen()).toEqual({ 分支之前: null });
      await rx.versionManager.switchBranch('main');
      expect(await seen()).toEqual(before);
    });

    it('默认值是当前时刻的必填字段：恢复旧行时取恢复的时刻，读出来是时间', async () => {
      const dbName = await deletedBefore();
      const { rx, find, newestChangeId } = await open(dbName, NoteSeen, {
        migrate: Note => [
          migration('0001-add-seen-at', executor =>
            executor.addColumn(Note, { name: 'seenAt', type: PropertyType.date })
          )
        ]
      });
      const [row] = await find();
      await rx.versionManager.restoreEntity(row, { changeId: await newestChangeId() });

      const restored = (await find()).find(candidate => candidate['title'] === '要删的');
      expect(restored?.['seenAt']).toBeInstanceOf(Date);
      expect(Math.abs(Number(restored?.['seenAt']) - Date.now())).toBeLessThan(60_000);
    });

    it('文本字段默认当前时刻：单条、批量新建和恢复的行，存的都是 ISO 时间', async () => {
      const dbName = await deletedBefore();
      const { rx, find, create, createMany, newestChangeId } = await open(dbName, NoteStamped, {
        unlock: true,
        migrate: Note => [
          migration('0001-add-stamps', async executor => {
            await executor.addColumn(Note, { name: 'stamp', type: PropertyType.string });
            await executor.addColumn(Note, { name: 'secretStamp', type: PropertyType.string, encrypted: true });
          })
        ]
      });
      const [row] = await find();
      await rx.versionManager.restoreEntity(row, { changeId: await newestChangeId() });
      await create('单条');
      await createMany(['批量']);

      const added = (await find()).filter(({ title }) => title !== '留着的');
      expect(added).toHaveLength(3);
      const iso = expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
      for (const { stamp, secretStamp } of added)
        expect({ stamp, secretStamp }).toEqual({ stamp: iso, secretStamp: iso });
    });

    it('恢复补列之前删掉的行：新字段与补列时一样', async () => {
      const dbName = await deletedBefore();
      const { rx, rows, find, newestChangeId } = await open(dbName, NoteAfter);
      const [row] = await find();
      await rx.versionManager.restoreEntity(row, { changeId: await newestChangeId() });

      expect(await rows()).toEqual([
        ['留着的', null, null, 'draft'],
        ['要删的', null, null, 'draft']
      ]);
    });

    it('补列之前的可写检出位，里面有没提交的新行：照样挂得上，新开一个也行', async () => {
      const dbName = newName();
      const previous = await open(dbName, NoteBefore);
      const { workingTree, versionManager } = previous.rx;
      await workingTree.enable();
      await previous.create('共有的');
      await versionManager.createBranch('held');
      await versionManager.createBranch('other');
      const { id } = await workingTree.checkouts.add('held');
      await workingTree.checkouts.mount(id);
      await previous.create('没提交的');
      await workingTree.checkouts.mountMain();
      await workingTree.checkouts.release(id);
      await closeAll();

      const { rx, rows } = await open(dbName, NoteAfter, { unlock: true });
      const { checkouts } = rx.workingTree;
      await checkouts.mount(id);
      expect(await rows()).toEqual([
        ['共有的', null, null, 'draft'],
        ['没提交的', null, null, 'draft']
      ]);
      await checkouts.mountMain();
      await checkouts.release(id);
      const other = await checkouts.add('other');
      await checkouts.release(other.id);
    });

    it('0.0.29 的旧库带着可写检出位：迁移里照样能给列改名，检出位挂得上', async () => {
      const dbName = newName();
      const previous = await open(dbName, NoteBefore);
      const { workingTree, versionManager } = previous.rx;
      await workingTree.enable();
      await previous.create('共有的');
      await versionManager.createBranch('held');
      const { id } = await workingTree.checkouts.add('held');
      await workingTree.checkouts.mount(id);
      await workingTree.checkouts.mountMain();
      await workingTree.checkouts.release(id);
      // 那一版的库没有现在的水位：打开时先重建两套表的变更触发器，再跑应用迁移
      await previous.forgetSystemWatermark();
      await closeAll();

      const { rx, find } = await open(dbName, NoteRenamed, {
        migrate: Note => [
          migration('0001-rename-title', executor =>
            executor.query(`ALTER TABLE ${executor.tableRef(Note)} RENAME COLUMN "title" TO "heading"`)
          )
        ]
      });
      expect(await find()).toMatchObject([{ heading: '共有的', state: 'draft' }]);
      await rx.workingTree.checkouts.mount(id);
      expect(await find()).toHaveLength(1);
      await rx.workingTree.checkouts.mountMain();
      await rx.workingTree.checkouts.release(id);
    });

    describe('后来的版本改了常量默认值', () => {
      const levels = (rows: readonly Row[]) => Object.fromEntries(rows.map(row => [row['title'], row['level']]));

      /** 库先经过第二版，旧行得到「普通」 */
      const levelled = async (dbName: string): Promise<string> => {
        const { find } = await open(dbName, NoteLevelled);
        expect(new Set((await find()).map(row => row['level']))).toEqual(new Set(['普通']));
        await closeAll();
        return dbName;
      };

      it('切走再切回来：旧行还是补列时的值，新建的行是新的默认值', async () => {
        const { rx, find, create } = await open(await levelled(await branchedLibrary()), NoteLevelledHigh);
        await create('新建');
        const before = levels(await find());
        expect(before).toEqual({ 分支之前: '普通', 分支之后: '普通', 新建: '高' });

        await rx.versionManager.switchBranch('feature');
        expect(levels(await find())).toEqual({ 分支之前: '普通' });
        await rx.versionManager.switchBranch('main');
        expect(levels(await find())).toEqual(before);
      });

      it('恢复补列之前删掉的行：与留着的行一样', async () => {
        const { rx, find, newestChangeId } = await open(await levelled(await deletedBefore()), NoteLevelledHigh);
        const [row] = await find();
        await rx.versionManager.restoreEntity(row, { changeId: await newestChangeId() });
        expect(levels(await find())).toEqual({ 留着的: '普通', 要删的: '普通' });
      });

      /** 停在 feature 上的库，main 上多出来的那行要从变更记录重放进检出位 */
      const openOnFeature = async () => {
        const dbName = await branchedLibrary();
        const second = await open(dbName, NoteLevelled);
        await second.rx.versionManager.switchBranch('feature');
        await closeAll();
        const library = await open(dbName, NoteLevelledHigh);
        await library.rx.workingTree.enable();
        return { ...library, main: await library.mainBranchId() };
      };

      it('新开一个可写检出位：旧行还是补列时的值', async () => {
        const { rx, find, main } = await openOnFeature();
        const { checkouts } = rx.workingTree;
        const { id } = await checkouts.add(main);
        await checkouts.mount(id);
        expect(levels(await find())).toEqual({ 分支之前: '普通', 分支之后: '普通' });
        await checkouts.mountMain();
        await checkouts.release(id);
      });

      // PGlite 的桌面适配器删不掉自己的存储，开不了只读检出位
      it.runIf(name === 'SQLite')('打开只读检出位：旧行还是补列时的值', async () => {
        const { rx, main } = await openOnFeature();
        const view = await rx.workingTree.checkouts.open({ branchId: main });
        const [Viewed] = view.rx.config.entities;
        const adapter = await firstValueFrom(view.rx.localAdapter$);
        const viewed = await adapter.transaction(
          executor => executor.getRepository(Viewed).find({ where: all() }),
          false
        );
        await view.close();
        expect(levels(viewed as unknown as Row[])).toEqual({ 分支之前: '普通', 分支之后: '普通' });
      });

      it('可空字段后来才加默认值：旧行切走再切回来仍是空', async () => {
        const dbName = await branchedLibrary();
        await open(dbName, NoteMaybeLevelled);
        await closeAll();
        const { rx, find } = await open(dbName, NoteMaybeLevelledLater);
        const before = levels(await find());
        expect(before).toEqual({ 分支之前: null, 分支之后: null });
        await rx.versionManager.switchBranch('feature');
        await rx.versionManager.switchBranch('main');
        expect(levels(await find())).toEqual(before);
      });

      it('各种类型的字段：值与类型都和补列时一样', async () => {
        const dbName = await branchedLibrary();
        const typed = (rows: readonly Row[]) =>
          Object.fromEntries(
            rows.map(row => [row['title'], Object.fromEntries(TYPED.map(([key]) => [key, row[key]]))])
          );
        const filled = {
          ...Object.fromEntries(TYPED.map(([key, , value]) => [key, value])),
          file: null
        };
        const second = await open(dbName, typedVersion(2));
        expect(typed(await second.find())).toEqual({ 分支之前: filled, 分支之后: filled });
        await closeAll();

        const { rx, find } = await open(dbName, typedVersion(3));
        await rx.versionManager.switchBranch('feature');
        await rx.versionManager.switchBranch('main');
        expect(typed(await find())).toEqual({ 分支之前: filled, 分支之后: filled });
      });

      it('同一版发布，旧库由迁移补列、旧行没有填，新库自带这一列：拉取加字段之前的旧记录，两台设备一样', async () => {
        const Version = levelVersion({ nullable: true, default: '普通' });
        const migrate: OpenOptions['migrate'] = Note => [
          migration('0001-add-level', executor =>
            executor.addColumn(Note, { name: 'level', type: PropertyType.string })
          )
        ];
        const upgraded = await open(await branchedLibrary(), Version, { migrate, log: pulledLog });
        // 旧行该填什么由迁移定，平台不替它填
        expect(levels(await upgraded.find())).toEqual({ 分支之前: null, 分支之后: null });
        await upgraded.rx.syncManager.pull();
        expect(levels(await upgraded.find())).toEqual({ 分支之前: null, 分支之后: null, 别人的旧记录: '普通' });

        const installed = await open(newName(), Version, { migrate, log: pulledLog });
        await installed.rx.syncManager.pull();
        expect(levels(await installed.find())).toEqual({ 别人的旧记录: '普通' });
      });

      describe.each([
        ['字段是唯一的', { unique: true }, {}],
        ['字段在唯一索引里', {}, { indexes: [{ name: 'place', properties: ['level'], unique: true }] }]
      ])('带常量默认值的可空字段由迁移补列，%s：几行旧记录都留空，不会撞上', (_what, declared, options) => {
        const Version = levelVersion({ ...declared, nullable: true, default: '' }, options);
        const upgradedWith = async (log?: readonly RemoteChange[]) => {
          const dbName = newName();
          const { rx, create } = await open(dbName, NoteBefore);
          await rx.versionManager.createBranch('feature');
          await rx.versionManager.switchBranch('feature');
          for (const title of ['支甲', '支乙']) await create(title);
          await rx.versionManager.switchBranch('main');
          await closeAll();
          return open(dbName, Version, {
            log,
            migrate: Note => [
              migration('0001-add-level', async executor => {
                await executor.addColumn(Note, { name: 'level', type: PropertyType.string });
              })
            ]
          });
        };

        it('切到那条分支', async () => {
          const { rx, find } = await upgradedWith();
          await rx.versionManager.switchBranch('feature');
          expect(levels(await find())).toEqual({ 支甲: null, 支乙: null });
        });

        it('给那条分支开可写检出位', async () => {
          const { rx, find } = await upgradedWith();
          await rx.workingTree.enable();
          const { id } = await rx.workingTree.checkouts.add('feature');
          await rx.workingTree.checkouts.mount(id);
          expect(levels(await find())).toEqual({ 支甲: null, 支乙: null });
          await rx.workingTree.checkouts.mountMain();
          await rx.workingTree.checkouts.release(id);
        });

        it('拉取两条旧的新增记录', async () => {
          const [record] = pulledLog;
          const second = {
            ...record,
            id: 2,
            entityId: crypto.randomUUID(),
            patch: { title: '另一条' }
          } as RemoteChange;
          const { rx, find } = await upgradedWith([record, second]);
          await rx.syncManager.pull();
          expect(levels(await find())).toEqual({ 别人的旧记录: null, 另一条: null });
        });
      });

      it('必填、带常量默认值的字段由迁移补列，下一版改成可空：旧记录补的还是那个默认值', async () => {
        const dbName = await branchedLibrary();
        const migrate: OpenOptions['migrate'] = Note => [
          migration('0001-add-level', async executor => {
            if (!(await executor.addColumn(Note, { name: 'level', type: PropertyType.string }))) return;
            await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = '回填'`);
          })
        ];
        await open(dbName, levelVersion({ default: '普通' }), { migrate });
        await closeAll();

        const { rx, find } = await open(dbName, levelVersion({ nullable: true, default: '普通' }), {
          migrate,
          log: pulledLog
        });
        await rx.syncManager.pull();

        expect(levels(await find())).toEqual({ 分支之前: '回填', 分支之后: '回填', 别人的旧记录: '普通' });
      });

      // PGlite 不收这样的默认值，打不开
      it.runIf(name === 'SQLite')('UUID 字段的默认值本来就不是 UUID：切走再切回来，旧行不变', async () => {
        const Version = levelVersion({ type: PropertyType.uuid, nullable: true, default: 'system' });
        const { rx, find } = await open(await branchedLibrary(), Version);
        const before = { 分支之前: 'system', 分支之后: 'system' };
        expect(levels(await find())).toEqual(before);

        await rx.versionManager.switchBranch('feature');
        await rx.versionManager.switchBranch('main');

        expect(levels(await find())).toEqual(before);
      });

      it('可空字段由迁移补列、旧行填成默认值：切走再切回来不变；补列不记变更，也不触发应用自己的触发器', async () => {
        const Version = levelVersion({ nullable: true, default: '普通' });
        const dbName = await branchedLibrary();
        const first = await open(dbName, NoteBefore);
        await first.read(executor => executor.query(`CREATE TABLE ${touched} (title text)`));
        for (const sql of touchTrigger) await first.read(executor => executor.query(sql));
        const newest = await first.newestChangeId();
        await closeAll();
        const migrate: OpenOptions['migrate'] = Note => [
          migration('0001-add-level', async executor => {
            await executor.addColumn(Note, { name: 'level', type: PropertyType.string });
          })
        ];
        const added = await open(dbName, Version, { migrate });
        expect(await added.newestChangeId()).toBe(newest);
        const count = async (library: typeof added) =>
          (await library.read(executor => executor.query(`SELECT title FROM ${touched}`))).rows.length;
        expect(await count(added)).toBe(0);
        const [row] = await added.find();
        await Object.assign(row, { level: '普通' }).save();
        expect(await count(added)).toBe(1);
        await closeAll();

        const { rx, find } = await open(dbName, Version, {
          migrate: Note => [
            ...migrate(Note),
            migration('0002-fill', executor => executor.query(`UPDATE ${table} SET "level" = '普通'`))
          ]
        });
        await rx.versionManager.switchBranch('feature');
        await rx.versionManager.switchBranch('main');
        expect(levels(await find())).toEqual({ 分支之前: '普通', 分支之后: '普通' });
      });

      describe('读表结构的次数', () => {
        /** 打开着的第三版，数它读了几次列默认值 */
        const counting = async (dbName: string) => {
          let reads = 0;
          const library = await open(dbName, NoteLevelledHigh, {
            observe: payload => {
              const text = JSON.stringify(payload, (_key, value: unknown) =>
                typeof value === 'bigint' ? String(value) : value
              );
              if (/dflt_value, type FROM pragma_table_xinfo|pg_get_expr\(x\.adbin/.test(text)) reads++;
            }
          });
          const { Note } = library;
          const inserting = (title: string): SwitchVersionActions => ({
            deletes: new Map(),
            updates: new Map(),
            inserts: new Map([[`app:Note:${crypto.randomUUID()}`, { patch: { title }, inversePatch: null }]])
          });
          reads = 0;
          return { ...library, Note, inserting, reads: () => reads };
        };

        it('一次切换读一次', async () => {
          const { rx, reads } = await counting(await levelled(await branchedLibrary()));
          await rx.versionManager.switchBranch('feature');
          expect(reads(), '只删不增').toBe(0);
          await rx.versionManager.switchBranch('main');
          expect(reads()).toBe(1);
        });

        it('记录都给全了字段就不读', async () => {
          const { rx, find, create, reads } = await counting(newName());
          await rx.versionManager.createBranch('feature');
          await create('新建');
          await rx.versionManager.switchBranch('feature');
          await rx.versionManager.switchBranch('main');
          expect(levels(await find())).toEqual({ 新建: '高' });
          expect(reads()).toBe(0);
        });

        it('同一个事务分几批写也只读一次，改过表结构之后重读', async () => {
          const { read, find, inserting, reads, Note } = await counting(await levelled(await branchedLibrary()));
          await read(async executor => {
            await executor.mergeChanges(inserting('第一批'), [], true);
            await executor.mergeChanges(inserting('第二批'), [], true);
            expect(reads()).toBe(1);
            const table = executor.tableRef(Note);
            await executor.query(`ALTER TABLE ${table} RENAME COLUMN "level" TO "old_level"`);
            await executor.query(`ALTER TABLE ${table} ADD COLUMN "level" text NOT NULL DEFAULT '迁移写的'`);
            await executor.mergeChanges(inserting('改表之后'), [], true);
            expect(reads()).toBe(2);
          });
          expect(levels(await find())).toMatchObject({ 改表之后: '迁移写的' });
        });
      });

      it('拉取加字段之前的旧记录：从旧版升上来的设备得到补列时的值，新装的设备得到现在的默认值', async () => {
        const log = pulledLog;
        const upgraded = await open(await levelled(await branchedLibrary()), NoteLevelledHigh, { log });
        await upgraded.rx.syncManager.pull();
        expect(levels(await upgraded.find())).toEqual({ 分支之前: '普通', 分支之后: '普通', 别人的旧记录: '普通' });

        // 新装的设备没有补过列，记录里也没写当时是什么：两台设备就此不同，换默认值之前要知道
        const installed = await open(newName(), NoteLevelledHigh, { log });
        await installed.rx.syncManager.pull();
        expect(levels(await installed.find())).toEqual({ 别人的旧记录: '高' });
      });
    });

    it.each(LEVEL_VERSIONS)('同一条分支合并两次，%s：用户改过的值不会被旧记录盖掉', async (_what, second, third) => {
      const dbName = newName();
      const first = await open(dbName, NoteBefore);
      await first.create('主线');
      await first.rx.versionManager.createBranch('feature');
      await first.rx.versionManager.switchBranch('feature');
      await first.create('分支行');
      await first.rx.versionManager.switchBranch('main');
      await first.rx.versionManager.mergeBranch('feature');
      await closeAll();
      await open(dbName, levelVersion(second));
      await closeAll();

      const { rx, find, create } = await open(dbName, levelVersion(third));
      const levels = async () => Object.fromEntries((await find()).map(row => [row['title'], row['level']]));
      expect(await levels()).toEqual({ 主线: '普通', 分支行: '普通' });
      const merged = (await find()).find(row => row['title'] === '分支行')!;
      await Object.assign(merged, { level: '用户改的' }).save();
      await rx.versionManager.switchBranch('feature');
      const { level } = (await create('分支又一行')) as Row;
      await rx.versionManager.switchBranch('main');
      await rx.versionManager.mergeBranch('feature');
      expect(await levels()).toEqual({ 主线: '普通', 分支行: '用户改的', 分支又一行: level ?? null });
    });

    // 以前的版本建表时，把 JSON 字段的 [] 写成了 '{}'
    it.runIf(name === 'PGlite')(
      'JSON 字段默认是空数组，旧版建的表上存成了空对象：拉取旧记录得到的还是空数组',
      async () => {
        const Version = levelVersion({ type: PropertyType.json, default: [] });
        const dbName = newName();
        const first = await open(dbName, Version);
        await first.read(executor => executor.query(`ALTER TABLE ${table} ALTER COLUMN "level" SET DEFAULT '{}'`));
        await closeAll();

        const { rx, find } = await open(dbName, Version, { log: pulledLog });
        await rx.syncManager.pull();

        expect(await find()).toMatchObject([{ title: '别人的旧记录', level: [] }]);
      }
    );

    describe('列上留着的默认值已经用不上', () => {
      /** 只有 feature 上有一行：切过去就要重放它的新增记录 */
      const rowOnFeature = async (): Promise<string> => {
        const dbName = newName();
        const { rx, create } = await open(dbName, NoteBefore);
        await rx.versionManager.createBranch('feature');
        await rx.versionManager.switchBranch('feature');
        await create('分支行');
        await rx.versionManager.switchBranch('main');
        await closeAll();
        return dbName;
      };

      /** 那一行已经合并进 main */
      const rowMerged = async (): Promise<string> => {
        const dbName = await rowOnFeature();
        await (await open(dbName, NoteBefore)).rx.versionManager.mergeBranch('feature');
        await closeAll();
        return dbName;
      };

      /** 库先经过第二版的声明，再由第三版打开、切到 feature，看那一行的值 */
      const switchedValue = async (second: object, third: object): Promise<unknown> => {
        const dbName = await rowOnFeature();
        await open(dbName, levelVersion(second));
        await closeAll();
        const { rx, find } = await open(dbName, levelVersion(third));
        await rx.versionManager.switchBranch('feature');
        const [row] = await find();
        return row['level'];
      };

      const KIND = { type: PropertyType.enum, enum: ['normal', 'low'], default: 'normal' };
      const NEXT_KIND = { type: PropertyType.enum, enum: ['low', 'high'], nullable: true };

      it.each<[string, object, object, unknown]>([
        ['旧列可空，现在没有默认值', { nullable: true }, {}, null],
        ['旧列可空，现在是函数', { nullable: true }, { default: () => 'low' }, null],
        ['旧列可空，现在是常量', { nullable: true }, { default: 'low' }, null],
        ['旧列非空，现在是函数', {}, { default: () => 'low' }, 'low'],
        ['旧列非空，现在是常量', {}, { default: 'low' }, 'low'],
        ['旧列非空，现在没有默认值，空不了', {}, {}, 'normal']
      ])('枚举去掉了那个值，字段改成可空，%s', async (_what, second, third, expected) => {
        expect(await switchedValue({ ...KIND, ...second }, { ...NEXT_KIND, ...third })).toBe(expected);
      });

      // SQLite 改不了已有列的默认值，换了类型还留着旧的
      it.runIf(name === 'SQLite').each<[string, object, object, unknown]>([
        ['旧列可空，现在没有默认值', { nullable: true }, {}, null],
        ['旧列可空，现在是函数', { nullable: true }, { default: () => ['算的'] }, null],
        ['旧列可空，现在是常量', { nullable: true }, { default: ['常量'] }, null],
        ['旧列非空，现在是函数', {}, { default: () => ['算的'] }, ['算的']],
        ['旧列非空，现在是常量', {}, { default: ['常量'] }, ['常量']]
      ])('空文本换成了可空的数组，%s', async (_what, second, third, expected) => {
        const tags = { type: PropertyType.stringArray, nullable: true };
        expect(await switchedValue({ default: '', ...second }, { ...tags, ...third })).toEqual(expected);
      });

      // 浮点列上的 1 读出来是 1.0，对整数照样是一个值；带小数的不是
      it.runIf(name === 'SQLite').each<[string, object, object, unknown]>([
        ['必填，现在没有默认值', { default: 1 }, {}, 1],
        ['必填，默认值后来改了', { default: 1 }, { default: 2 }, 1],
        ['可空', { default: 1, nullable: true }, { nullable: true }, 1],
        ['默认值带小数，整数用不了', { default: 0.5 }, { default: 3 }, 3]
      ])('小数换成了整数，%s', async (_what, second, third, expected) => {
        const [number, integer] = [{ type: PropertyType.number }, { type: PropertyType.integer }];
        expect(await switchedValue({ ...number, ...second }, { ...integer, ...third })).toBe(expected);
      });

      it.each<[string, object, object, unknown]>([
        ['可空', { nullable: true }, {}, null],
        ['现在是常量', {}, { default: '0198c0de-0000-7000-8000-000000000001' }, '0198c0de-0000-7000-8000-000000000001']
      ])('空文本换成了 UUID，%s', async (_what, second, third, expected) => {
        const uuid = { type: PropertyType.uuid, ...second };
        expect(await switchedValue({ default: '', ...second }, { ...uuid, ...third })).toBe(expected);
      });

      it('空文本换成了可空的外键：切过去是空，不会指着不存在的行', async () => {
        const dbName = await rowOnFeature();
        await open(dbName, levelVersion({ name: 'folderId', nullable: true, default: '' }));
        await closeAll();
        @Entity({ name: 'Folder', namespace: 'app', tableName: 'folder', properties: [TITLE] })
        class Folder extends EntityBase {}
        const folder = {
          name: 'folder',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'Folder',
          mappedNamespace: 'app',
          mappedProperty: 'id',
          nullable: true
        } as const;
        @Entity({ ...NOTE, properties: [TITLE], relations: [folder] })
        class NoteInFolder extends EntityBase {}
        const { rx, find } = await open(dbName, NoteInFolder, { others: [Folder] });

        await rx.versionManager.switchBranch('feature');

        expect(await find()).toMatchObject([{ title: '分支行', folderId: null }]);
      });

      /** 必填、现在又没有默认值的：旧库的列非空，列上还留着旧类型的默认值 */
      const converting =
        (converted: string): OpenOptions['migrate'] =>
        () => [migration('0001-convert', executor => executor.query(`UPDATE "app$note" SET "level" = ${converted}`))];
      const REQUIRED = [
        ['数组', { type: PropertyType.stringArray }, `'["改过"]'`, ['改过']],
        ['json', { type: PropertyType.json }, `'{"a":1}'`, { a: 1 }],
        ['布尔', { type: PropertyType.boolean }, '1', true],
        ['日期', { type: PropertyType.date }, `'2025-01-01T00:00:00.000Z'`, new Date('2025-01-01T00:00:00.000Z')]
      ] as const;

      it.runIf(name === 'SQLite').each(REQUIRED)(
        '空文本换成了必填的%s，又没有默认值：切过去就失败，不留下读不出来的值',
        async (_type, declared, converted) => {
          const dbName = await rowOnFeature();
          await open(dbName, levelVersion({ default: '' }));
          await closeAll();
          const { rx, find } = await open(dbName, levelVersion(declared), { migrate: converting(converted) });

          await expect(rx.versionManager.switchBranch('feature')).rejects.toMatchObject({
            cause: { message: expect.stringContaining('NOT NULL') }
          });

          expect(await find()).toEqual([]);
        }
      );

      it.runIf(name === 'SQLite').each(REQUIRED)(
        '空文本换成了必填的%s，又没有默认值：再合并一次同一条分支，已经有的行不变',
        async (_type, declared, converted, value) => {
          const dbName = await rowMerged();
          await open(dbName, levelVersion({ default: '' }));
          await closeAll();
          const { rx, find } = await open(dbName, levelVersion(declared), { migrate: converting(converted) });

          await rx.versionManager.mergeBranch('feature');

          expect((await find()).map(row => row['level'])).toEqual([value]);
        }
      );

      // PGlite 的桌面适配器删不掉自己的存储，开不了只读检出位
      it.runIf(name === 'SQLite')('加密字段后来改成可空，主表的列还是非空：只读检出位打得开，那一行是空', async () => {
        const dbName = await rowOnFeature();
        await open(dbName, levelVersion({ default: '' }));
        await closeAll();
        const { rx } = await open(dbName, levelVersion({ encrypted: true, nullable: true, default: '密文' }));
        await rx.workingTree.enable();

        const view = await rx.workingTree.checkouts.open({ branchId: 'feature' });

        const [Viewed] = view.rx.config.entities;
        const adapter = await firstValueFrom(view.rx.localAdapter$);
        const viewed = await adapter.transaction(
          executor => executor.getRepository(Viewed).find({ where: all() }),
          false
        );
        await view.close();
        expect(viewed).toMatchObject([{ title: '分支行', level: null }]);
      });

      /** 0.0.28 及更早的版本建表时，把加密字段的默认值明文写在列上 */
      const withPlaintextDefault: OpenOptions['migrate'] = () => [
        migration('0001-add-level', executor =>
          executor.query(
            `ALTER TABLE ${name === 'SQLite' ? '"app$note"' : '"app"."note"'} ADD COLUMN "level" text DEFAULT '明文'`
          )
        )
      ];
      const SecretLevel = levelVersion({ encrypted: true, nullable: true, default: '密文' });

      it('加密的必填字段没有默认值，列上留着明文的：再合并一次，已经有的行不变；新的行写不进去', async () => {
        const table = name === 'SQLite' ? '"app$note"' : '"app"."note"';
        const Version = levelVersion({ encrypted: true });
        const merging = await open(await rowMerged(), Version, {
          unlock: true,
          migrate: () => [
            migration('0001-add-level', async executor => {
              await executor.query(`ALTER TABLE ${table} ADD COLUMN "level" text DEFAULT '明文'`);
              await executor.query(`UPDATE ${table} SET "level" = NULL`);
            })
          ]
        });
        const [merged] = await merging.find();
        await Object.assign(merged, { level: '应用写的' }).save();
        await merging.rx.versionManager.mergeBranch('feature');
        expect(await merging.find()).toMatchObject([{ title: '分支行', level: '应用写的' }]);

        const switching = await open(await rowOnFeature(), Version, {
          migrate: () => [
            migration('0001-add-level', executor =>
              executor.query(`ALTER TABLE ${table} ADD COLUMN "level" text NOT NULL DEFAULT '明文'`)
            )
          ]
        });
        const error = await switching.rx.versionManager.switchBranch('feature').catch((reason: unknown) => reason);
        const { message, cause } = error as Error;
        expect(`${message} ${(cause as Error | undefined)?.message}`).toMatch(/not[- ]null/i);
      });

      it('加密的列上留着明文默认值：切分支、拉取时可空字段留空，不解锁也行', async () => {
        const log = pulledLog;
        const switching = await open(await rowOnFeature(), SecretLevel, { migrate: withPlaintextDefault });
        await switching.rx.versionManager.switchBranch('feature');
        expect(await switching.find()).toMatchObject([{ title: '分支行', level: null }]);

        const pulling = await open(await rowOnFeature(), SecretLevel, { migrate: withPlaintextDefault, log });
        await pulling.rx.syncManager.pull();
        expect(await pulling.find()).toMatchObject([{ title: '别人的旧记录', level: null }]);
      });
    });

    // PGlite 不收这样的列名
    it.runIf(name === 'SQLite')('列名里有英文以外的大写字母：切走再切回来，旧行不变', async () => {
      const cases = [
        [{ nullable: true, default: '普通' }, '普通'],
        [{ default: '普通' }, '高']
      ] as const;
      for (const [declared, later] of cases) {
        const dbName = await branchedLibrary();
        await open(dbName, levelVersion({ ...declared, columnName: 'Статус' }));
        await closeAll();
        const { rx, find } = await open(dbName, levelVersion({ ...declared, columnName: 'Статус', default: later }));
        await rx.versionManager.switchBranch('feature');
        await rx.versionManager.switchBranch('main');
        expect((await find()).map(row => row['level'])).toEqual(['普通', '普通']);
        await closeAll();
      }
    });

    describe.runIf(name === 'SQLite')('列上的默认值不是平台写的', () => {
      const running =
        (...statements: string[]) =>
        (): MigrationType[] => [
          migration('0001', async executor => {
            for (const statement of statements) await executor.query(statement);
          })
        ];

      const DAY = new Date('2026-01-02T00:00:00.000Z');
      const TAGS = { type: PropertyType.stringArray, default: [] };
      const PAIRS = { type: PropertyType.keyValue, default: { a: 1 } };
      const LOW = { type: PropertyType.enum, enum: ['low', 'high'], default: 'low' };
      const ZERO = { type: PropertyType.integer, default: 0 };

      // SQLite 改不了已有列的默认值，换了类型还留着旧的
      it.each<[string, object, object, string, unknown]>([
        ['空文本 → 数组', { default: '' }, TAGS, `'["旧的"]'`, []],
        ['文本 0 → 数组', { default: '0' }, TAGS, `'["旧的"]'`, []],
        ['空文本 → 键值', { default: '' }, PAIRS, `'{}'`, { a: 1 }],
        ['文本 [] → 键值', { default: '[]' }, PAIRS, `'{}'`, { a: 1 }],
        [
          '空文本 → 日期',
          { default: '' },
          { type: PropertyType.date, default: DAY },
          `'2025-01-01T00:00:00.000Z'`,
          DAY
        ],
        ['文本 → 没有它的枚举', { default: 'normal' }, LOW, `'high'`, 'low'],
        ['整数 → 枚举', ZERO, LOW, `'high'`, 'low'],
        ['整数 → 日期', ZERO, { type: PropertyType.date, default: DAY }, `'2025-01-01T00:00:00.000Z'`, DAY],
        ['整数 → 布尔', { ...ZERO, default: 5 }, { type: PropertyType.boolean, default: false }, '1', false]
      ])('字段换过类型（%s）：旧的默认值用不了，取现在声明的', async (_what, old, declared, converted, expected) => {
        const dbName = newName();
        const before = await open(dbName, NoteBefore);
        await before.rx.versionManager.createBranch('feature');
        await before.rx.versionManager.switchBranch('feature');
        await before.create('分支行');
        await before.rx.versionManager.switchBranch('main');
        await closeAll();
        await open(dbName, levelVersion(old));
        await closeAll();
        const migrate = running(`UPDATE "app$note" SET "level" = ${converted}`);
        const { rx, find } = await open(dbName, levelVersion(declared), { migrate });
        await rx.versionManager.switchBranch('feature');
        expect((await find()).map(row => row['level'])).toEqual([expected]);
      });

      const TEXT = { type: PropertyType.string, default: '别的' };
      it.each<[string, object, unknown]>([
        ['DEFAULT normal', TEXT, 'normal'],
        ['DEFAULT [两个 词]', TEXT, '两个 词'],
        ['TEXT DEFAULT 👍', TEXT, '👍'],
        ['TEXT DEFAULT 普通，高', TEXT, '普通，高'],
        ['TEXT DEFAULT 1.10', TEXT, '1.10'],
        ['TEXT DEFAULT -.5', TEXT, '-.5'],
        ['TEXT DEFAULT +5', TEXT, '5'],
        [`TEXT DEFAULT (CAST('low' AS VARCHAR(10)))`, TEXT, 'low'],
        ['INTEGER DEFAULT (0 -- 普通\n)', ZERO, 0],
        [`INTEGER DEFAULT '5'`, ZERO, 5],
        ['DEFAULT (- 1)', ZERO, -1],
        ['DEFAULT 0x10', ZERO, 16],
        ['REAL NOT NULL DEFAULT 0', { type: PropertyType.integer, default: 7 }, 0],
        ['REAL NOT NULL DEFAULT 0', { type: PropertyType.boolean, default: true }, false],
        ['REAL DEFAULT 1152921504606847000', { type: PropertyType.number, default: 7 }, 2 ** 60]
      ])('手写的 %s：切走再切回来，旧行不变', async (written, declared, expected) => {
        const dbName = await branchedLibrary();
        const migrate = running(`ALTER TABLE "app$note" ADD COLUMN "level" ${written}`);
        const { rx, find } = await open(dbName, levelVersion({ ...declared, nullable: true }), { migrate });
        expect((await find()).map(row => row['level'])).toEqual([expected, expected]);
        await rx.versionManager.switchBranch('feature');
        await rx.versionManager.switchBranch('main');
        expect((await find()).map(row => row['level'])).toEqual([expected, expected]);
      });
    });

    it('必填字段的默认值是函数：重放时照旧补，不会留空', async () => {
      const dbName = await deletedBefore();
      const { rx, rows, find, newestChangeId } = await open(dbName, NoteWithRequiredToken, {
        migrate: Note => [
          migration('0001-add-token', executor =>
            executor.addColumn(Note, { name: 'token', type: PropertyType.string })
          )
        ]
      });
      const [row] = await find();
      await rx.versionManager.restoreEntity(row, { changeId: await newestChangeId() });

      expect(await rows()).toContainEqual(['要删的', expect.stringMatching(/^生成 \d+$/), undefined, 'draft']);
    });
  }
);

afterAll(stopReopenableLocals);
