/**
 * @fileoverview 补列之后重放旧的新增记录（US-045 AC#12）：切分支、恢复删掉的行、挂上可写检出位，新字段都与补列时一样。
 *
 * 旧的新增记录里没有后来加的字段。补列给旧行留空的，重放时也留空，不另外生成一个值。
 */
import {
  AiaoRx,
  AiaoRxChange,
  AiaoRxMigration,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  type MigrationType,
  PropertyType,
  RX_SYSTEM_SCHEMA_WATERMARK,
  SyncType,
  type TransactionExecutor
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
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

type Row = Record<string, unknown>;
const ALL = { combinator: 'and', rules: [] } as const;

interface OpenOptions {
  readonly migrate?: (Note: EntityType) => MigrationType[];
  readonly unlock?: boolean;
}

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '补列之后重放旧的新增记录（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const opened: AiaoRx[] = [];

    const open = async (dbName: string, Version: EntityType, { migrate, unlock }: OpenOptions = {}) => {
      const [Note] = cloneEntityClasses([Version]);
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device' },
        entities: [Note],
        migrations: migrate?.(Note) ?? [],
        sync: { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(local.adapter, db => local.create(db) as unknown as IAiaoRxAdapter);
      rx.use(aiaoRxPluginHistory);
      rx.use(aiaoRxPluginWorkingTree);
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter & {
        encryption: { unlock(options: { keyBytes: Uint8Array; idleTimeoutMs: number }): Promise<void> };
      };
      if (unlock) await adapter.encryption.unlock({ keyBytes: new Uint8Array(32).fill(17), idleTimeoutMs: 0 });

      const read = <T>(work: (executor: TransactionExecutor) => Promise<T>) => adapter.transaction(work, false);
      const find = async () =>
        (await read(executor => executor.getRepository(Note).find({ where: ALL }))) as (EntityBase & Row)[];
      return {
        rx,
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
    const newName = () => `entity-replay-${crypto.randomUUID()}`;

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
