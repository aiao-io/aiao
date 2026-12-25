/**
 * @fileoverview 加密的字段被拒：远端的值不写进变更日志，库文件里没有落下明文。
 *
 * 日志里加密的字段存的是信封，写回执这条路不加密。被拒的变更要把记下的旧值换成远端的值，加密的字段因此跳过，旧值留着。
 */
import {
  AiaoRx,
  AiaoRxChange,
  Entity,
  EntityBase,
  type IAiaoRxAdapter,
  type LocalAiaoRxAdapter,
  PropertyType,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AiaoRxAdapterElectron } from '../AiaoRxAdapterElectron.js';
import { ADAPTER_NAME } from '../electron-adapter.interface.js';
import {
  createElectronWorktreeAdapter,
  readElectronDatabaseFile,
  stopElectronTestHost
} from './electron-adapter-factory.js';
import { ReferenceServer, REMOTE, ServerRemote } from './reference-server-fixture.js';

@Entity({
  name: 'ReplaySecret',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'secret', type: PropertyType.string, encrypted: true }
  ]
})
class ReplaySecret extends EntityBase {
  declare title: string;
  declare secret: string;
}

const PLAINTEXT = '远端写下的明文';

const server = new ReferenceServer([{ table: 'ReplaySecret', columns: 'title text, secret text' }]);
let rx: AiaoRx;

beforeAll(async () => {
  await server.start();
  rx = new AiaoRx({
    dbName: `rejected-secret-${crypto.randomUUID()}`,
    context: { clientId: '甲' },
    entities: [ReplaySecret],
    sync: { type: SyncType.Full, local: { adapter: ADAPTER_NAME }, remote: { adapter: REMOTE } }
  });
  rx.adapter(ADAPTER_NAME, createElectronWorktreeAdapter as (db: AiaoRx) => IAiaoRxAdapter);
  rx.adapter(REMOTE, db => new ServerRemote(db, server));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  await rx.connect(ADAPTER_NAME);
  await rx.connect(REMOTE);
}, 60_000);

afterAll(async () => {
  await rx.disconnectAll();
  await server.close();
  stopElectronTestHost();
});

it('记下的旧值还是信封，别的字段换成远端的值，库文件里没有明文', { timeout: 60_000 }, async () => {
  const local = (await rx.getAdapter(ADAPTER_NAME)) as unknown as AiaoRxAdapterElectron & LocalAiaoRxAdapter;
  await local.encryption.unlock({ passphrase: 'correct horse battery staple' });
  const row = Object.assign(new ReplaySecret(), { title: '旧', secret: '原来的' });
  await row.save();
  await rx.syncManager.push();
  await server.lock(row.id);
  await server.overwrite('ReplaySecret', row.id, 'title', '远');
  await server.overwrite('ReplaySecret', row.id, 'secret', PLAINTEXT);
  await Object.assign(row, { title: '我', secret: '改过的' }).save();
  await rx.versionManager.createBranch('feature');
  await rx.versionManager.switchBranch('feature');
  await Object.assign(row, { secret: '子分支的' }).save();
  await rx.syncManager.push();
  expect(rx.syncState.snapshot.lastRejections).toMatchObject([{ entityId: row.id, reason: 'denied' }]);

  const [refused] = await local.transaction(
    executor =>
      executor.getRepository(AiaoRxChange).find({
        where: { combinator: 'and', rules: [{ field: 'rejectedAt', operator: '!=', value: null }] }
      }),
    false
  );
  expect(refused.inversePatch).toMatchObject({ title: '远' });
  expect(String(refused.inversePatch!['secret'])).not.toContain(PLAINTEXT);
  expect(refused.inversePatch!['secret']).not.toBe('原来的');
  const bytes = Buffer.from(await readElectronDatabaseFile(local));
  expect(bytes.includes(Buffer.from('子分支的')), '子分支的').toBe(false);
  expect(bytes.includes(Buffer.from(PLAINTEXT)), PLAINTEXT).toBe(false);
});
