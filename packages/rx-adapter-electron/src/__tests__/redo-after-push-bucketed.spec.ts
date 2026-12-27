/**
 * @fileoverview 按区同步的表，另一个标签页正在推送时在这边重做新建：那一行仍算待推，下一次推得上去。
 *
 * 按区同步的表里，只留在本机的行删不掉：远端认不出这条删除属于哪个区，整张表从此推不上去。所以这样的行一条都不能留下。
 */
import { AiaoRx, cloneEntityClasses, Entity, EntityBase, type EntityType, PropertyType, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import { BUCKET_COLUMN, BucketedRemote } from './bucketed-remote-fixture.js';
import {
  type LocalDatabase,
  NOTIFYING_DATABASES,
  ReferenceServer,
  REMOTE,
  stopLocalDatabases
} from './reference-server-fixture.js';

/** 名字不能重 */
@Entity({ name: 'AreaTag', properties: [{ name: 'title', type: PropertyType.string, unique: true }] })
class AreaTag extends EntityBase {}

const TABLES = [{ table: 'AreaTag', columns: `title text UNIQUE, ${BUCKET_COLUMN}` }];

/** 同一个库的一个标签页 */
const openTab = async (server: ReferenceServer, { adapter, create }: LocalDatabase, dbName: string) => {
  const entities = cloneEntityClasses([AreaTag]);
  const [Tag] = entities as readonly EntityType[];
  const rx = new AiaoRx({
    dbName,
    context: { clientId: '甲' },
    entities,
    sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
  });
  rx.adapter(adapter, create);
  rx.adapter(REMOTE, db => new BucketedRemote(db, server));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  await rx.connect(adapter);
  await rx.connect(REMOTE);
  await rx.versionManager.getCurrentBranch();

  const find = (id: string): Promise<EntityBase> =>
    firstValueFrom((Tag as unknown as { get(id: string): never }).get(id));
  return {
    rx,
    add: async (title: string): Promise<string> => {
      const id = crypto.randomUUID();
      await Object.assign(new Tag() as EntityBase, { id, title }).save();
      return id;
    },
    rename: async (id: string, title: string): Promise<void> => {
      await Object.assign(await find(id), { title }).save();
    },
    remove: async (id: string): Promise<void> => {
      await (await find(id)).remove();
    },
    historyOf: (id: string) =>
      rx.versionManager.history({ type: 'entity', namespace: 'public', entity: 'AreaTag', entityId: id }),
    /** 推送；交回没推完的原因与这一次被拒的行 */
    push: async () => {
      const seen = rx.syncState.snapshot.lastRejections;
      const { failures } = await rx.syncManager.push();
      const { lastRejections } = rx.syncState.snapshot;
      const refused = lastRejections === seen ? [] : lastRejections;
      return {
        failures: failures.map(({ error }) => String(error)),
        refused: refused.map(({ entityId, reason }) => `${entityId} ${reason}`)
      };
    }
  };
};

describe.each(Object.entries(NOTIFYING_DATABASES))(
  '按区同步的表，推送途中重做新建（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    const server = new ReferenceServer(TABLES);
    let mine: Awaited<ReturnType<typeof openTab>>;
    let tab: typeof mine;
    let other: string;

    const titles = async (): Promise<unknown[]> => (await server.rows('AreaTag')).map(({ title }) => title).sort();

    /** 这张表后面的改动照常推得上去 */
    const expectTableStillPushes = async (): Promise<void> => {
      await tab.rename(other, 'O3');
      expect(await tab.push()).toEqual({ failures: [], refused: [] });
      expect(await titles()).toContain('O3');
    };

    beforeAll(() => server.start(), PGLITE_TEST_TIMEOUT);
    beforeEach(async () => {
      const dbName = `redo-bucketed-${crypto.randomUUID()}`;
      mine = await openTab(server, local, dbName);
      other = await mine.add('O');
      await mine.push();
      tab = await openTab(server, local, dbName);
      const added = await tab.add('N');
      const history = tab.historyOf(added);
      await vi.waitFor(async () => expect(await firstValueFrom(history.undoCount$)).toBe(1), 5000);
      await history.undo();
      await mine.rename(other, 'O2');
      const remote = (await mine.rx.getAdapter(REMOTE)) as unknown as BucketedRemote;
      remote.afterMerge = async () => {
        remote.afterMerge = undefined;
        await history.redo();
      };
      expect(await mine.push()).toEqual({ failures: [], refused: [] });
      expect(await titles()).toEqual(['O2']);
    }, PGLITE_TEST_TIMEOUT);
    afterEach(async () => {
      for (const { rx } of [tab, mine]) await rx.disconnectAll();
      await server.reset();
    }, PGLITE_TEST_TIMEOUT);
    afterAll(async () => {
      await server.close();
      await stopLocalDatabases();
    }, PGLITE_TEST_TIMEOUT);

    it('下一次推送把它带上，这张表后面的改动照常推得上去', async () => {
      expect(await tab.push()).toEqual({ failures: [], refused: [] });
      expect(await titles()).toEqual(['N', 'O2']);
      await expectTableStillPushes();
    });
  }
);
