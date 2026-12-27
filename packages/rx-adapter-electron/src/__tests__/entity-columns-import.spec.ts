/**
 * @fileoverview 加字段之后导入以前的提交（US-045）：提交里没有这个字段的新增，补成什么值，前像就按什么值核对。
 *
 * 工作树插件说明里「给交换提交的应用加字段」的几种补救，都在这里跑一遍。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  type MigrationType,
  PropertyType,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree, type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { evaluate, exampleIn } from './doc-examples.js';
import { migration, REOPENABLE_LOCALS, stopReopenableLocals } from './reopenable-locals.js';

type Row = Record<string, unknown>;

const LEVEL = { name: 'level', type: PropertyType.string } as const;

/** 笔记的一个版本：标题，再加上给的字段 */
const noteWith = (...added: readonly object[]): EntityType => {
  @Entity({
    name: 'Note',
    namespace: 'app',
    tableName: 'note',
    properties: [{ name: 'title', type: PropertyType.string }, ...(added as never[])]
  })
  class Note extends EntityBase {}
  return Note;
};

const BEFORE = noteWith();
const REQUIRED = noteWith(LEVEL);
const REQUIRED_NORMAL = noteWith({ ...LEVEL, default: 'normal' });
const REQUIRED_HIGH = noteWith({ ...LEVEL, default: 'high' });
const NULLABLE = noteWith({ ...LEVEL, nullable: true });
const NULLABLE_NORMAL = noteWith({ ...LEVEL, nullable: true, default: 'normal' });

const AT = '2026-01-02T03:04:05.678Z';
const LATER = '2030-01-01T00:00:00.000Z';
const KEY_VALUE = { type: PropertyType.keyValue, properties: [{ name: 'at', type: PropertyType.date }] };

/** 默认值的几种类型：声明，以及改成的另一个值 */
const TYPED: readonly (readonly [string, object, unknown])[] = [
  ['小数', { type: PropertyType.number, default: 0.25 }, 9],
  ['负小数', { type: PropertyType.number, default: -1.5 }, 9],
  ['很大的数', { type: PropertyType.number, default: 1e21 }, 9],
  ['小数数组', { type: PropertyType.numberArray, default: [1.5, -2] }, [9]],
  ['日期', { type: PropertyType.date, default: new Date(AT) }, new Date(LATER)],
  ['JSON', { type: PropertyType.json, default: { "it's": [1, null, true] } }, {}],
  ['空的 JSON 数组', { type: PropertyType.json, default: [] }, [9]],
  ['JSON 数组', { type: PropertyType.json, default: [1, "it's"] }, []],
  ['JSON 文本', { type: PropertyType.json, default: "it's" }, 9],
  ['带日期文本的键值', { ...KEY_VALUE, default: { at: AT } }, { at: new Date(LATER) }],
  ['带日期对象的键值', { ...KEY_VALUE, default: { at: new Date(AT) } }, { at: new Date(LATER) }]
];

/** 给旧库补上 `level`，旧行统一填成 `normal` */
const fillNormal = (Note: EntityType): MigrationType[] => [
  migration('0001-fill-level', async executor => {
    if (!(await executor.addColumn(Note, { name: 'level', type: PropertyType.string }))) return;
    await executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal'`);
  })
];

describe.each(Object.entries(REOPENABLE_LOCALS))(
  '加字段之后导入以前的提交（%s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (name, local) => {
    const opened: AiaoRx[] = [];
    const closeAll = async (): Promise<void> => {
      for (const rx of opened.splice(0)) await rx.disconnectAll();
    };
    afterEach(closeAll);

    const newName = () => `entity-import-${crypto.randomUUID()}`;

    const open = async (dbName: string, Version: EntityType, migrate: (Note: EntityType) => MigrationType[]) => {
      const [Note] = cloneEntityClasses([Version]);
      const rx = new AiaoRx({
        dbName,
        context: { clientId: 'device', userId: 'me' },
        entities: [Note],
        migrations: migrate(Note),
        sync: { type: SyncType.None, local: { adapter: local.adapter } }
      });
      rx.adapter(local.adapter, db => local.create(db) as unknown as IAiaoRxAdapter);
      rx.use(aiaoRxPluginHistory);
      rx.use(aiaoRxPluginWorkingTree);
      opened.push(rx);
      const adapter = (await rx.connect(local.adapter)) as unknown as LocalAiaoRxAdapter;
      const { workingTree } = rx;
      if (!(await workingTree.isEnabled())) await workingTree.enable();

      const credentials = async () => {
        const status = await workingTree.status();
        return {
          expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
          expectedHeadRevision: status.headRevision,
          expectedWorkingTreeRevision: status.workingTreeRevision
        };
      };
      const find = async () =>
        (await adapter.transaction(
          executor => executor.getRepository(Note).find({ where: { combinator: 'and', rules: [] } }),
          false
        )) as (EntityBase & Row)[];
      return {
        create: (title: string) => Object.assign(new (Note as new () => EntityBase & Row)(), { title }).save(),
        update: async (title: string, values: Row) =>
          Object.assign(
            (await find()).find(row => row['title'] === title)!,
            values
          ).save(),
        remove: async (title: string) => (await find()).find(row => row['title'] === title)!.remove(),
        levels: async () => Object.fromEntries((await find()).map(row => [row['title'], row['level']])),
        /** 主表的行，每一列都是库里存着的样子 */
        stored: async (): Promise<Row[]> => {
          const { columns, rows } = await adapter.transaction(
            executor => executor.query(`SELECT * FROM ${executor.tableRef(Note)} ORDER BY "id"`),
            false
          );
          return rows.map(row => Object.fromEntries(columns.map((column, index) => [column, row[index]])));
        },
        commit: async (message: string) =>
          expect(
            await workingTree.commit(message, {
              ...(await credentials()),
              operationId: crypto.randomUUID(),
              authorId: 'me'
            })
          ).toMatchObject({ ok: true }),
        history: async () => (await workingTree.exportCommits()).commits,
        import: async (commits: readonly CommitExchangeRecord[]) => {
          const result = await workingTree.importCommits(commits, await credentials());
          return result.ok ? 'ok' : result.reason;
        }
      };
    };

    /** 作者先建两行并提交，再升级到 `Version`，改其中一行的 `level` 并提交 */
    const authored = async (
      Version: EntityType,
      migrate = fillNormal,
      changed: unknown = 'low'
    ): Promise<readonly CommitExchangeRecord[]> => {
      const dbName = newName();
      const first = await open(dbName, BEFORE, () => []);
      await first.create('改过的');
      await first.create('没改的');
      await first.commit('两行');
      await closeAll();
      const second = await open(dbName, Version, migrate);
      await second.update('改过的', { level: changed });
      await second.commit('改 level');
      const history = await second.history();
      await closeAll();
      return history;
    };

    /** 在 `Version` 那一版上建的库，导入失败过 */
    const failedOn = async (Version: EntityType, history: readonly CommitExchangeRecord[]): Promise<string> => {
      const dbName = newName();
      expect(await (await open(dbName, Version, fillNormal)).import(history)).toBe('precondition_mismatch');
      await closeAll();
      return dbName;
    };

    const importedOn = async (dbName: string, Version: EntityType, history: readonly CommitExchangeRecord[]) => {
      const library = await open(dbName, Version, fillNormal);
      const outcome = await library.import(history);
      return { outcome, levels: await library.levels() };
    };
    const imported = { outcome: 'ok', levels: { 改过的: 'low', 没改的: 'normal' } };

    /** 导入之后主表的行。被改过的那一行，`updatedAt` 是各台设备导入的时刻，不比 */
    const rowsAfterImport = async (dbName: string, Version: EntityType, history: readonly CommitExchangeRecord[]) => {
      const library = await open(dbName, Version, fillNormal);
      expect(await library.import(history)).toBe('ok');
      return (await library.stored()).map(row =>
        row['title'] === '改过的' ? { ...row, updatedAt: '导入的时刻' } : row
      );
    };

    it('必填字段补上常量默认值：新建的库与导入失败过的库都能导入', async () => {
      const history = await authored(REQUIRED);
      const failed = await failedOn(REQUIRED, history);
      expect(await importedOn(newName(), REQUIRED_NORMAL, history)).toEqual(imported);
      expect(await importedOn(failed, REQUIRED_NORMAL, history)).toEqual(imported);
    });

    it('可空字段带着常量默认值，列由迁移补、旧行填成默认值：旧版升上来的库与新建的库都能导入', async () => {
      const history = await authored(NULLABLE_NORMAL);
      const older = newName();
      await open(older, BEFORE, () => []);
      await closeAll();
      expect(await importedOn(older, NULLABLE_NORMAL, history)).toEqual(imported);
      expect(await importedOn(newName(), NULLABLE_NORMAL, history)).toEqual(imported);
    });

    it('已经改成可空的字段补上常量默认值：新建的库、必填的那一版上导入失败过的库都能导入，可空的那一版上失败过的不行', async () => {
      const history = await authored(REQUIRED);
      const failedRequired = await failedOn(REQUIRED, history);
      const failedNullable = await failedOn(NULLABLE, history);
      expect(await importedOn(newName(), NULLABLE_NORMAL, history)).toEqual(imported);
      // 那个库里的列还是非空的，写不了空，补的是现在声明的默认值
      expect(await importedOn(failedRequired, NULLABLE_NORMAL, history)).toEqual(imported);
      expect((await importedOn(failedNullable, NULLABLE_NORMAL, history)).outcome).toBe('precondition_mismatch');
    });

    it('字段出现之前建的库，升到必填的那一版导入失败：字段仍是必填的，再导入就行；已经改成可空的，要换一个库', async () => {
      const history = await authored(REQUIRED);
      for (const [Version, outcome] of [
        [REQUIRED_NORMAL, 'ok'],
        [NULLABLE_NORMAL, 'precondition_mismatch']
      ] as const) {
        const dbName = newName();
        await open(dbName, BEFORE, () => []);
        await closeAll();
        expect((await importedOn(dbName, REQUIRED, history)).outcome).toBe('precondition_mismatch');
        await closeAll();
        expect((await importedOn(dbName, Version, history)).outcome).toBe(outcome);
        await closeAll();
      }
    });

    it.each<[string, EntityType]>([
      ['字段仍是必填', REQUIRED_NORMAL],
      ['字段已经改成可空', NULLABLE_NORMAL]
    ])('必填的那一版上导入失败过的库，%s：导入的行与新建的库逐列一样', async (_what, Version) => {
      const history = await authored(REQUIRED);
      const failed = await failedOn(REQUIRED, history);
      const expected = await rowsAfterImport(newName(), Version, history);
      expect(expected).toHaveLength(2);
      expect(await rowsAfterImport(failed, Version, history)).toEqual(expected);
    });

    it('字段改成可空之后有人清空过它：必填的那一版上建的库，列还是非空的，导入报错、什么都没写；新建的库能导入', async () => {
      const failed = await failedOn(REQUIRED, await authored(REQUIRED));
      const history = await authored(NULLABLE_NORMAL, fillNormal, null);
      expect(await importedOn(newName(), NULLABLE_NORMAL, history)).toEqual({
        outcome: 'ok',
        levels: { 改过的: null, 没改的: 'normal' }
      });
      const library = await open(failed, NULLABLE_NORMAL, fillNormal);
      await expect(library.import(history)).rejects.toThrow(/not[ -]null constraint/i);
      expect(await library.stored()).toEqual([]);
    });

    describe('照文档「必填改成可空」放开旧列', () => {
      const SCHEMA_DOC = 'website/docs/migration/schema.md';
      const before =
        name === 'SQLite' ?
          '更低的 SQLite 没有这一句（`rx-adapter-sqliteai` 是 3.50.4，`rx-adapter-tauri` 是 3.48.0），要换成一个新列：'
        : 'PGlite 直接放开：';
      const relaxed =
        (columnDefault?: string) =>
        async (Note: EntityType): Promise<MigrationType> => {
          const code = exampleIn(SCHEMA_DOC, '在迁移里改名、删列', before);
          const relax = await evaluate<MigrationType>(
            `return ${columnDefault ? code.replace(/const byDefault = .*;/, `const byDefault = " DEFAULT ${columnDefault}";`) : code}`,
            { Note, PropertyType }
          );
          if (!columnDefault || name === 'SQLite') return relax;
          return migration(relax.name, async executor => {
            await relax.up(executor);
            await executor.query(
              `ALTER TABLE ${executor.tableRef(Note)} ALTER COLUMN "level" SET DEFAULT ${columnDefault}`
            );
          });
        };
      /** 必填的那一版上导入失败过的库，升级到 `Version` 并放开旧列，再导入 */
      const importRelaxed = async (
        Version: EntityType,
        history: readonly CommitExchangeRecord[],
        columnDefault?: string
      ) => {
        const failed = await failedOn(REQUIRED, await authored(REQUIRED));
        const [Declared] = cloneEntityClasses([Version]);
        const relax = await relaxed(columnDefault)(Declared);
        const library = await open(failed, Version, Note => [...fillNormal(Note), relax]);
        return { outcome: await library.import(history), levels: await library.levels() };
      };

      it('迁移里统一填成默认值、后来有人清空过：不用换库', async () => {
        const history = await authored(NULLABLE_NORMAL, fillNormal, null);
        expect(await importRelaxed(NULLABLE_NORMAL, history, "'normal'")).toEqual({
          outcome: 'ok',
          levels: { 改过的: null, 没改的: 'normal' }
        });
      });

      it('连接之后回填并提交的：不用换库', async () => {
        const history = await authored(NULLABLE, () => []);
        expect(await importRelaxed(NULLABLE, history)).toEqual({
          outcome: 'ok',
          levels: { 改过的: 'low', 没改的: null }
        });
      });
    });

    it('在可空的那一版上导入成功过：再发一条迁移把空着的行填上，之后的改动别人导入得了', async () => {
      const author = newName();
      const first = await open(author, BEFORE, () => []);
      await first.create('改过的');
      await first.create('没改的');
      await first.commit('两行');
      const history = await first.history();
      await closeAll();

      const phone = newName();
      expect(await importedOn(phone, NULLABLE, history)).toEqual({
        outcome: 'ok',
        levels: { 改过的: null, 没改的: null }
      });
      await closeAll();
      const fillEmpty = (Note: EntityType): MigrationType[] => [
        ...fillNormal(Note),
        migration('0002-fill-empty', executor =>
          executor.query(`UPDATE ${executor.tableRef(Note)} SET "level" = 'normal' WHERE "level" IS NULL`)
        )
      ];
      const upgraded = await open(phone, NULLABLE_NORMAL, fillEmpty);
      expect(await upgraded.levels()).toEqual({ 改过的: 'normal', 没改的: 'normal' });
      await upgraded.update('改过的', { level: 'low' });
      await upgraded.commit('改 level');
      const continued = await upgraded.history();
      await closeAll();
      expect(await importedOn(newName(), NULLABLE_NORMAL, continued)).toEqual(imported);
    });

    it.each(TYPED)('默认值是%s：平台补列之后的改动，新建的库能导入', async (_what, field, changed) => {
      const Version = noteWith({ name: 'level', ...field });
      const history = await authored(Version, () => [], changed);
      const library = await open(newName(), Version, () => []);
      expect(await library.import(history)).toBe('ok');
    });

    it('默认值是二进制的可空字段：旧行是空，补列之后删掉它的提交，新建的库能导入', async () => {
      const Version = noteWith({
        name: 'level',
        type: PropertyType.binary,
        nullable: true,
        default: new Uint8Array([1, 2])
      });
      const dbName = newName();
      const first = await open(dbName, BEFORE, () => []);
      await first.create('删掉的');
      await first.create('留着的');
      await first.commit('两行');
      await closeAll();
      const second = await open(dbName, Version, () => []);
      expect(await second.levels()).toEqual({ 删掉的: null, 留着的: null });
      await second.remove('删掉的');
      await second.commit('删一行');
      const history = await second.history();
      await closeAll();

      const library = await open(newName(), Version, () => []);
      expect(await library.import(history)).toBe('ok');
      expect(await library.levels()).toEqual({ 留着的: null });
    });

    describe('去掉一个字段', () => {
      const dropLevel = (Note: EntityType): MigrationType[] => [
        migration('0001-drop-level', async executor => void (await executor.dropColumn(Note, 'level')))
      ];

      /**
       * 新建一行、改过 `level`、又删了一行的历史，与只导入了第一个提交的旧设备
       *
       * @param level - 第一个提交里那一行的 `level`
       * @param Installed - 旧设备是在哪一版上装的
       */
      const exchanged = async (Version = NULLABLE, level = 'normal', Installed = Version) => {
        const author = await open(newName(), Version, () => []);
        await author.create('改过的');
        await author.create('删掉的');
        await author.update('改过的', { level });
        await author.commit('两行');
        const earlier = await author.history();
        await author.update('改过的', { level: 'low' });
        await author.commit('改 level');
        await author.remove('删掉的');
        await author.commit('删一行');
        const history = await author.history();
        await closeAll();
        const behind = newName();
        expect(await (await open(behind, Installed, () => [])).import(earlier)).toBe('ok');
        await closeAll();
        return { behind, rest: history.slice(earlier.length), history };
      };

      it.each([
        ['可空', NULLABLE],
        ['可空、带常量默认值', NULLABLE_NORMAL],
        ['必填、带常量默认值', REQUIRED_NORMAL]
      ])(
        '不再声明%s的字段：全新的设备、落后的设备都导入不了；列还在的，照原样加回来就能导入',
        async (_what, Version) => {
          const { behind, rest, history } = await exchanged(Version);
          expect(await (await open(newName(), BEFORE, () => [])).import(history)).toBe('precondition_mismatch');
          expect(await (await open(behind, BEFORE, () => [])).import(rest)).toBe('precondition_mismatch');
          await closeAll();

          const restored = await open(behind, Version, () => []);
          expect(await restored.import(rest)).toBe('ok');
          expect(await restored.levels()).toEqual({ 改过的: 'low' });
        }
      );

      it('列已经在迁移里删了，再把声明加回来：全新的设备能导入，落后的设备换一个库才行', async () => {
        const { behind, rest } = await exchanged();
        await open(behind, BEFORE, dropLevel);
        await closeAll();
        // 重新补出来的列是空的，对不上提交里记的旧值
        expect(await (await open(behind, NULLABLE, dropLevel)).import(rest)).toBe('precondition_mismatch');
        await closeAll();

        for (const Version of [NULLABLE, NULLABLE_NORMAL, REQUIRED_NORMAL]) {
          const { history } = await exchanged(Version);
          const installed = await open(newName(), Version, dropLevel);
          expect(await installed.import(history)).toBe('ok');
          expect(await installed.levels()).toEqual({ 改过的: 'low' });
          await closeAll();
        }
      });

      it.each([
        ['可空', NULLABLE],
        ['可空、带常量默认值', NULLABLE_NORMAL],
        ['必填、带常量默认值', REQUIRED_NORMAL]
      ])(
        '去掉%s的字段期间才安装的设备，从来没有存过旧值：把声明加回来也导入不了，换一个库才行',
        async (_what, Version) => {
          const { behind, rest, history } = await exchanged(Version, 'high', BEFORE);
          expect(await (await open(behind, Version, () => [])).import(rest)).toBe('precondition_mismatch');
          await closeAll();

          const replaced = await open(newName(), Version, () => []);
          expect(await replaced.import(history)).toBe('ok');
          expect(await replaced.levels()).toEqual({ 改过的: 'low' });
        }
      );
    });

    it('改了常量默认值：早先建的库照样能导入，新建的库前像对不上', async () => {
      const history = await authored(REQUIRED_NORMAL, () => []);
      const dbName = newName();
      await open(dbName, REQUIRED_NORMAL, () => []);
      await closeAll();
      expect(await importedOn(dbName, REQUIRED_HIGH, history)).toEqual(imported);
      expect((await importedOn(newName(), REQUIRED_HIGH, history)).outcome).toBe('precondition_mismatch');
    });
  }
);

afterAll(stopReopenableLocals);
