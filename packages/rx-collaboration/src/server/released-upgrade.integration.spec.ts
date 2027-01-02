import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamAccessScope, type Identity } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { readApplication } from './application.js';
import { installSetBaseline, verifyInstallSet } from './install-check.js';
import { contentChange, contentOf, digestOf, overridesOf } from './install-digest.testing.js';
import { detectStartPoint, InstallRefused, platformScripts, platformSqlDirectory } from './install.js';
import { readMigrations } from './migrate.js';
import { releasedInstall } from './released-install.testing.js';
import { CollaborationRepository } from './repository.js';
import {
  sampleApplication,
  sampleEntity,
  sampleMigrations,
  sampleNote,
  sampleNotesPush,
  sampleTable,
  type SampleNoteBatch
} from './sample-application.testing.js';
import { asMember, rpcFailure } from './team-members.testing.js';
import { installOn, registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';
import {
  backToPlatform,
  countOf,
  inLogTimes,
  inOneTransaction,
  installWatchingOverrides,
  openPlatformTables,
  person,
  pull,
  scriptsIn,
  serverLogUpgrade,
  storedIn,
  type Held,
  type Partition
} from './upgrade.testing.js';

/**
 * 旧版装的库，里面没有商城，带着一个应用自己的表（US-344 AC#9，平台 US-250 AC#18）。平台的日志同步 SQL 与协作包的迁移取自发布标签，应用是
 * 示例应用（`tests/fixtures/sample-application`）：它有一张推得上去的分区表，换掉了平台的分区函数，在主干记录上挂着触发器。
 * - 重跑一次安装就升好：协作包与应用换掉的平台函数一刻也没有换回默认，不往实时频道发消息，原来就有的每一行都不变（含时间）。
 * - 升级之前推过的改动再推一次认得出来；按区拉取的结果就是业务表；再装两遍什么都不变。
 * - 退回旧版的平台 SQL 用了一阵，再升级也一样。
 * - 宿主模式不执行平台脚本：写明宿主先升级哪几份、按什么次序。
 *
 * 带商城的旧库见 `install-upgrade.integration.spec.ts` 与 `shop-upgrade.integration.spec.ts`。
 */
const installs = await Promise.all(
  ['v0.0.31', 'v0.0.33'].map(async tag => {
    const released = await releasedInstall(tag);
    // 没有标签时跳过，原因写在用例名里；CI 上没有就报错，见 releasedInstall
    return { tag, released, reason: released ? '' : `（跳过：git 里没有 ${tag} 标签，先取来发布标签）` };
  })
);
afterAll(() => Promise.all(installs.map(({ released }) => released?.remove())));

const withSample = { application: sampleApplication };
/** 按协作包加示例应用的基线判定起点。 */
const startPointOf = async (pool: pg.Pool) =>
  (await detectStartPoint(pool, 'standalone', await installSetBaseline({}, await readApplication(sampleApplication))))
    .kind;

for (const { tag, released, reason } of installs)
  describe.skipIf(!released)(`从 ${tag} 装的库带着示例应用升级${reason}`, () => {
    const [admin, alice, bob] = ['admin', 'alice', 'bob'].map(person);
    const workspace = { teamId: randomUUID(), appId: 'assets' };
    const scope = teamAccessScope(workspace);
    const partitions: readonly Partition[] = [
      [alice, `user:${alice.id}`] as const,
      [bob, `user:${bob.id}`] as const,
      [admin, scope] as const
    ].map(([reader, bucket]) => ({ entity: sampleEntity, table: sampleTable, bucket, reader }));
    const [first, second, other, shared] = [
      sampleNote('第一条', `user:${alice.id}`),
      sampleNote('第二条', `user:${alice.id}`),
      sampleNote('别人的', `user:${bob.id}`),
      sampleNote('工作台的', scope)
    ];

    let db: TestDatabase;
    /** 推上去的每一批，和当时每条记录的结果。 */
    const pushed: { who: Identity; args: ReturnType<typeof sampleNotesPush>; statuses: Record<string, string> }[] = [];
    /** 升级之前同步过的设备手里的每个分区，次序与 `partitions` 相同。 */
    let held: Held[];

    async function send(who: Identity, args: ReturnType<typeof sampleNotesPush>): Promise<Record<string, string>> {
      const { entity_results: results } = await asMember<{ entity_results: { entityId: string; status: string }[] }>(
        db.pool,
        who,
        'rx_mutations',
        args
      );
      return Object.fromEntries(results.map(({ entityId, status }) => [entityId, status]));
    }
    async function push(who: Identity, batch: SampleNoteBatch): Promise<void> {
      const args = sampleNotesPush(`phone-${who.id}`, batch);
      const statuses = await send(who, args);
      expect(new Set(Object.values(statuses))).toEqual(new Set(['applied']));
      pushed.push({ who, args, statuses });
    }
    /** 推过的每一批再推一次：结果与当时一样，库里什么都不变。按区拉取的结果就是业务表：接着拉、从头拉都一样。 */
    async function expectDevicesUnaffected(): Promise<void> {
      const before = await digestOf(db.pool);
      for (const { who, args, statuses } of pushed) expect(await send(who, args)).toEqual(statuses);
      expect(await digestOf(db.pool)).toEqual(before);
      for (const [index, partition] of partitions.entries()) {
        const stored = await storedIn(db.pool, partition);
        expect(inLogTimes((await pull(db.pool, partition, held[index])).rows), partition.bucket).toEqual(stored);
        expect((await pull(db.pool, partition)).rows, partition.bucket).toEqual(stored);
      }
    }

    beforeAll(async () => {
      const installOptions = {
        platform: String(released?.platform),
        migrations: String(released?.migrations),
        ...withSample
      };
      db = await startTestDatabase({ name: 'released-upgrade', installOptions });
      await registerUsers(db, [admin, alice, bob]);
      const bench = { ...workspace, name: '升级', bootstrapKey: randomUUID(), admin, schema: assetSchema };
      await new CollaborationRepository(db.pool).initialize(bench);
    }, 240_000);
    afterAll(() => db?.stop());

    it('旧库照常使用：应用的迁移装在协作包之后，没有商城；几个账号推上来增、改、删，应用的触发器管着主干记录', async () => {
      expect(db.install?.application).toEqual(sampleMigrations);
      const own = (await readMigrations()).map(({ name }) => name);
      expect(db.install?.migrations.filter(name => !own.includes(name))).toEqual([]);
      await push(alice, { inserts: [first, second] });
      await push(alice, { updates: [{ id: first.id, title: '改过的第一条' }], deletes: [second] });
      await push(bob, { inserts: [other] });
      await push(admin, { inserts: [shared] });
      held = await Promise.all(partitions.map(partition => pull(db.pool, partition)));
      await push(admin, { updates: [{ id: shared.id, title: '工作台改过的' }] });
      expect(await countOf(db.pool, `public.${sampleTable}`)).toBe(3);
      const merge = (title: string) =>
        db.pool.query(
          `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
         VALUES ($1, $2, 'public', $3, $4, $5)`,
          [workspace.teamId, workspace.appId, sampleEntity, randomUUID(), JSON.stringify({ title })]
        );
      await merge('进了主干');
      expect(await rpcFailure(merge(''))).toMatchObject({ sqlState: 'ZA001', detail: 'title-required' });
    }, 60_000);

    it('不给应用目录：在动库之前就停下，库里没有任何变化', async () => {
      const before = await digestOf(db.pool);
      expect(await startPointOf(db.pool)).toBe('platform-outdated');
      const refused = await installOn(db.pool).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InstallRefused);
      expect((refused as InstallRefused).startPoint.kind).toBe('unknown-application');
      expect(await digestOf(db.pool)).toEqual(before);
    });

    it('重跑一次安装就升好：平台事务提交时三个覆盖函数已经是原来的版本；原来就有的每一行都不变，也没有发实时消息；安装集核对通过', async () => {
      const [before, overrides] = [await contentOf(db.pool), await overridesOf(db.pool)];
      const { report, committed } = await installWatchingOverrides(db.pool, withSample);
      expect(report).toMatchObject({ startPoint: { kind: 'platform-outdated' }, platform: platformScripts.upgrade });
      expect(committed).toEqual(overrides);
      expect(contentChange(before, await contentOf(db.pool))).toEqual(serverLogUpgrade);
      expect(await countOf(db.pool, 'realtime.messages')).toBeGreaterThan(0);
      expect(await verifyInstallSet(db.pool, withSample)).toEqual([]);
    }, 120_000);

    it('升级之前推过的改动再推一次认得出来；按区拉取的结果就是业务表', () => expectDevicesUnaffected(), 60_000);

    it('再装两遍：什么都不变', async () => {
      const before = await digestOf(db.pool);
      for (let round = 0; round < 2; round++)
        expect(await installOn(db.pool, withSample)).toMatchObject({ startPoint: { kind: 'installed' } });
      expect(await digestOf(db.pool)).toEqual(before);
    }, 120_000);

    it('照手册退回旧版的平台 SQL 用了一阵，再升级：三个覆盖不变，不发实时消息，几段时间里推过的都认得出来，拉取的结果就是业务表', async () => {
      const overrides = await overridesOf(db.pool);
      const downgrade = await scriptsIn(await platformSqlDirectory(), ['production/rx-change-log-downgrade.sql']);
      await backToPlatform(db.pool, String(released?.platform), downgrade);
      expect(await startPointOf(db.pool)).toBe('platform-outdated');
      expect(await overridesOf(db.pool)).toEqual(overrides);
      await push(alice, { inserts: [second], updates: [{ id: first.id, title: '退回之后改的' }] });
      await push(bob, { deletes: [other] });

      const messages = await countOf(db.pool, 'realtime.messages');
      const { committed } = await installWatchingOverrides(db.pool, withSample);
      expect(committed).toEqual(overrides);
      expect(await countOf(db.pool, 'realtime.messages')).toBe(messages);
      expect(await verifyInstallSet(db.pool, withSample)).toEqual([]);
      await expectDevicesUnaffected();
    }, 120_000);
  });

for (const { tag, released, reason } of installs)
  describe.skipIf(!released)(`宿主模式：宿主的平台 SQL 还是 ${tag} 的${reason}`, () => {
    it.each([
      ['照常装好的', false],
      ['误跑过 01、平台的表对客户端敞着的', true]
    ])(
      '%s：安装停下来，按次序写出宿主要执行的五份脚本，库里没有任何变化；照着升级之后装得上，平台的表不对客户端敞着',
      async (_state, rerun) => {
        const db = await startTestDatabase({ name: 'admin-install-host-upgrade', install: false });
        try {
          const scripts = await scriptsIn(String(released?.platform), platformScripts.first);
          await inOneTransaction(db.pool, scripts);
          if (rerun) await inOneTransaction(db.pool, scripts.slice(0, 1));
          expect((await openPlatformTables(db.pool)).includes('rx_change')).toBe(rerun);

          const before = await digestOf(db.pool);
          const refused = await installOn(db.pool, { mode: 'host' }).catch((error: unknown) => error);
          expect(refused).toBeInstanceOf(InstallRefused);
          const { startPoint, message } = refused as InstallRefused;
          expect(startPoint.kind).toBe('host-platform-outdated');
          expect(startPoint.evidence.some(line => line.includes('row level security disabled on'))).toBe(rerun);
          const advice = message.slice(message.indexOf('the host application upgrades'));
          expect(advice.match(/(?:production\/)?[\w-]+\.sql/g)).toEqual([...platformScripts.upgrade]);
          expect(await digestOf(db.pool)).toEqual(before);

          await inOneTransaction(db.pool, await scriptsIn(await platformSqlDirectory(), platformScripts.upgrade));
          expect(await openPlatformTables(db.pool)).toEqual([]);
          expect((await detectStartPoint(db.pool, 'host')).kind).toBe('host-ready');
          expect(await installOn(db.pool, { mode: 'host' })).toMatchObject({ mode: 'host', platform: [] });
          expect(await verifyInstallSet(db.pool, { mode: 'host' })).toEqual([]);
        } finally {
          await db.stop();
        }
      },
      240_000
    );
  });
