/**
 * @fileoverview 加密的字段被拒：本机退回远端的值，子分支自己写过的留着，来回切换也一样，库文件里没有落下明文。
 *
 * 远端与变更日志里存的都是信封，退回时一部分字段来自远端的行，一部分来自日志；退回的那一步也要按信封写进日志。
 * 读出来都要是原来的值。
 */
import {
  AiaoRx,
  type AiaoRxChange,
  Entity,
  EntityBase,
  getAiaoRxChangeKey,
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
    { name: 'secret', type: PropertyType.string, encrypted: true },
    { name: 'hint', type: PropertyType.string, encrypted: true }
  ]
})
class ReplaySecret extends EntityBase {
  declare title: string;
  declare secret: string;
  declare hint: string;
}

const server = new ReferenceServer([{ table: 'ReplaySecret', columns: 'title text, secret text, hint text' }]);
let rx: AiaoRx;

type LocalAdapter = AiaoRxAdapterElectron & LocalAiaoRxAdapter;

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
  const { encryption } = (await rx.getAdapter(ADAPTER_NAME)) as LocalAdapter;
  await encryption.unlock({ passphrase: 'correct horse battery staple' });
}, 60_000);

afterAll(async () => {
  await rx.disconnectAll();
  await server.close();
  stopElectronTestHost();
});

/** 当前分支上的这一行，读出来是明文 */
const storedRow = async (id: string): Promise<ReplaySecret | undefined> => {
  const local = (await rx.getAdapter(ADAPTER_NAME)) as LocalAdapter;
  const rows = await local.transaction(
    executor =>
      executor.getRepository(ReplaySecret).find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] }
      }),
    false
  );
  return rows[0];
};

const expectNoPlaintext = async (...values: readonly string[]): Promise<void> => {
  const local = (await rx.getAdapter(ADAPTER_NAME)) as LocalAdapter;
  const bytes = Buffer.from(await readElectronDatabaseFile(local));
  for (const value of values) expect(bytes.includes(Buffer.from(value)), value).toBe(false);
};

it.each([
  ['本机还有这一行', false],
  ['拉取时已经从本机消失', true]
])('改动被拒，%s：读出来都是原来的值，库文件里没有明文', { timeout: 60_000 }, async (_label, isGone) => {
  const local = (await rx.getAdapter(ADAPTER_NAME)) as LocalAdapter;
  await rx.versionManager.switchBranch('main');
  const [original, refused, own] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const row = Object.assign(new ReplaySecret(), { title: '旧', secret: original, hint: original });
  await row.save();
  const { id } = row;
  await rx.syncManager.push();
  await server.lock(id);
  await server.overwrite('ReplaySecret', id, 'title', '远');
  await Object.assign(row, { title: '我', secret: refused, hint: refused }).save();
  await rx.versionManager.createBranch(`feature-${id}`);
  await rx.versionManager.switchBranch(`feature-${id}`);
  await Object.assign(row, { hint: own }).save();
  if (isGone) {
    const key = getAiaoRxChangeKey({ namespace: 'public', entity: 'ReplaySecret', entityId: id } as AiaoRxChange);
    const deletes = new Map([[key, { patch: null, inversePatch: null }]]);
    await local.transaction(executor =>
      executor.mergeChanges({ deletes, updates: new Map(), inserts: new Map() }, undefined, true)
    );
  }
  await rx.syncManager.push();
  expect(rx.syncState.snapshot.lastRejections).toMatchObject([{ entityId: id, reason: 'denied' }]);

  const onFeature = { title: '远', secret: original, hint: own };
  expect(await storedRow(id)).toMatchObject(onFeature);
  for (const [branch, row] of [
    ['main', { title: '远', secret: original, hint: original }],
    [`feature-${id}`, onFeature]
  ] as const) {
    await rx.versionManager.switchBranch(branch);
    expect(await storedRow(id), branch).toMatchObject(row);
  }
  await expectNoPlaintext(original, refused, own);
});

it('删除被拒：补回来的一行，切走再切回来读出来还是原来的值，库文件里没有明文', { timeout: 60_000 }, async () => {
  await rx.versionManager.switchBranch('main');
  const [secret, hint] = [crypto.randomUUID(), crypto.randomUUID()];
  const row = Object.assign(new ReplaySecret(), { title: '旧', secret, hint });
  await row.save();
  const { id } = row;
  await rx.syncManager.push();
  await rx.versionManager.createBranch(`before-${id}`);
  await server.lock(id);
  await row.remove();
  await rx.syncManager.push();
  expect(rx.syncState.snapshot.lastRejections).toMatchObject([{ entityId: id, reason: 'denied' }]);
  for (const branch of ['main', `before-${id}`, 'main']) {
    await rx.versionManager.switchBranch(branch);
    expect(await storedRow(id), branch).toMatchObject({ title: '旧', secret, hint });
  }
  await expectNoPlaintext(secret, hint);
});
