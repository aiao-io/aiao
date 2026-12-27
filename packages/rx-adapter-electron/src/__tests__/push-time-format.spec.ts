/**
 * @fileoverview 服务端写进日志的时间，和设备自己写的是同一种写法（US-250）。
 *
 * SQLite 本地库按文本存时间、按文本比较：拉来的写法不一样，等值查不到，排序与范围也会错。
 * A 推上去、B 拉下来之后，两台按时间查询与排序的结果要一致；B 用 SQLite 与 PGlite 各走一遍。
 */
import { AiaoRx, cloneEntityClasses, Entity, EntityBase, type EntityType, PropertyType, SyncType } from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import {
  LOCAL_DATABASES,
  type LocalDatabase,
  ReferenceServer,
  REMOTE,
  ServerRemote,
  stopLocalDatabases
} from './reference-server-fixture.js';

@Entity({
  name: 'TimeNote',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'due', type: PropertyType.date, nullable: true },
    { name: 'meta', type: PropertyType.json, nullable: true }
  ]
})
class TimeNote extends EntityBase {}

interface Note {
  readonly id: string;
  title: string;
  due: Date | null;
  readonly meta: unknown;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  save(): Promise<unknown>;
}

const DUE = new Date('2026-01-01T10:00:00.000Z');
const LATER = new Date('2026-01-01T10:00:00.500Z');
/** JSON 里长得像时间的字符串是应用自己的内容 */
const META = { at: '2026-01-01T10:00:00+00:00' };

let server: ReferenceServer;
const devices: AiaoRx[] = [];

const openDevice = async (local: LocalDatabase) => {
  const [Entry] = cloneEntityClasses([TimeNote]);
  const rx = new AiaoRx({
    dbName: `time-${crypto.randomUUID()}`,
    context: { clientId: crypto.randomUUID() },
    entities: [Entry],
    sync: { type: SyncType.Full, local: { adapter: local.adapter }, remote: { adapter: REMOTE } }
  });
  rx.adapter(local.adapter, local.create);
  rx.adapter(REMOTE, db => new ServerRemote(db, server));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginSync);
  await rx.connect(local.adapter);
  await rx.connect(REMOTE);
  await rx.versionManager.getCurrentBranch();
  devices.push(rx);
  return { rx, Entry: Entry as EntityType };
};

type Device = Awaited<ReturnType<typeof openDevice>>;

const find = async (device: Device, field: string, operator: string, value: unknown): Promise<string[]> => {
  const query = device.Entry as unknown as { find(options: unknown): Parameters<typeof firstValueFrom>[0] };
  const found = (await firstValueFrom(
    query.find({
      where: { combinator: 'and', rules: [{ field, operator, value }] },
      orderBy: [{ field: 'due', sort: 'asc' }]
    })
  )) as Note[];
  return found.map(({ title }) => title);
};

const create = async (device: Device, title: string, due: Date | null) => {
  const Entry = device.Entry as unknown as new () => Note;
  const note = Object.assign(new Entry(), { title, due, meta: META });
  await note.save();
  return note;
};

const answers = async (device: Device, createdAt: Date) => ({
  equal: await find(device, 'due', '=', DUE),
  from: await find(device, 'due', '>=', DUE),
  after: await find(device, 'due', '>', DUE),
  none: await find(device, 'due', '=', null),
  created: await find(device, 'createdAt', '=', createdAt)
});

beforeEach(async () => {
  server = new ReferenceServer([{ table: 'TimeNote', columns: 'title text, due timestamptz, meta jsonb' }]);
  await server.start();
});

afterEach(async () => {
  await Promise.all(devices.splice(0).map(rx => rx.disconnectAll()));
  await server.close();
});

afterAll(stopLocalDatabases);

describe.each(Object.keys(LOCAL_DATABASES))('拉取方本地库 %s', name => {
  it('推上去的时间，另一台设备按等值、范围与排序查到的跟原来那台一样', { timeout: PGLITE_TEST_TIMEOUT }, async () => {
    const a = await openDevice(LOCAL_DATABASES['SQLite']);
    const b = await openDevice(LOCAL_DATABASES[name]);
    await create(a, 'later', LATER);
    const first = await create(a, 'due', DUE);
    await create(a, 'none', null);
    await a.rx.syncManager.push();
    await b.rx.syncManager.pull({ fetchAll: true });

    const expected = await answers(a, first.createdAt);
    expect(expected.equal).toEqual(['due']);
    expect(await answers(b, first.createdAt)).toEqual(expected);
    const [pulled] = await server.log();
    expect(pulled.patch).toMatchObject({ meta: META });
  });

  it('直接改表写的时间也一样，多出来的微秒截到毫秒', { timeout: PGLITE_TEST_TIMEOUT }, async () => {
    const a = await openDevice(LOCAL_DATABASES['SQLite']);
    const b = await openDevice(LOCAL_DATABASES[name]);
    const note = await create(a, 'due', null);
    await a.rx.syncManager.push();
    await b.rx.syncManager.pull({ fetchAll: true });
    await server.overwrite('TimeNote', note.id, 'due', '2026-01-01T18:00:00.000999+08:00');
    await b.rx.syncManager.pull({ fetchAll: true });

    expect(await find(b, 'due', '=', DUE)).toEqual(['due']);
  });
});
