/**
 * @fileoverview 服务端脚本升级之后，原来的设备不用清空本机数据，接着同步就和数据库一样（US-250）。
 *
 * 旧库装的是 0.0.31 发布时的参考 SQL，从发布标签里取；升级照 `docker/README.md` 的次序，在一个事务里跑完。
 * 设备是真的客户端，本地库 SQLite 与 PGlite 各跑一遍。浅克隆里没有那个标签时跳过；CI 取来了标签，缺了就报错。
 */
import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  type EntityType,
  type LocalAiaoRxAdapter,
  OnDeleteAction,
  PropertyType,
  RelationKind,
  SyncType
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { firstValueFrom } from 'rxjs';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PGLITE_TEST_TIMEOUT } from './backup/electron-pglite-backup-fixture.js';
import {
  LOCAL_DATABASES,
  type LocalDatabase,
  PLATFORM_SCRIPTS,
  ReferenceServer,
  referenceSql,
  REMOTE,
  type Row,
  ServerRemote,
  stopLocalDatabases
} from './reference-server-fixture.js';

/** 旧库的版本 */
const RELEASE = 'v0.0.31';

const TEXTS = [
  { name: 'title', type: PropertyType.string },
  { name: 'note', type: PropertyType.string, nullable: true }
] as const;

@Entity({
  name: 'UpgradeFolder',
  properties: [...TEXTS],
  relations: [
    { name: 'files', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'UpgradeFile', mappedProperty: 'folder' },
    { name: 'links', kind: RelationKind.ONE_TO_MANY, mappedEntity: 'UpgradeLink', mappedProperty: 'folder' }
  ]
})
class UpgradeFolder extends EntityBase {}

@Entity({
  name: 'UpgradeFile',
  properties: [...TEXTS],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'UpgradeFolder',
      mappedProperty: 'files',
      nullable: true,
      onDelete: OnDeleteAction.CASCADE
    }
  ]
})
class UpgradeFile extends EntityBase {}

/** 文件夹删了，链接留着、引用置空 */
@Entity({
  name: 'UpgradeLink',
  properties: [...TEXTS],
  relations: [
    {
      name: 'folder',
      kind: RelationKind.MANY_TO_ONE,
      mappedEntity: 'UpgradeFolder',
      mappedProperty: 'links',
      nullable: true,
      onDelete: OnDeleteAction.SET_NULL
    }
  ]
})
class UpgradeLink extends EntityBase {}

const ENTITIES = [UpgradeFolder, UpgradeFile, UpgradeLink];
const FOLDER = 'UpgradeFolder';
const FILE = 'UpgradeFile';
const LINK = 'UpgradeLink';
type Table = typeof FOLDER | typeof FILE | typeof LINK;

const TABLES = [
  { table: FOLDER, columns: 'title text, note text' },
  {
    table: FILE,
    columns: `title text, note text, "folderId" uuid REFERENCES public."${FOLDER}" ON DELETE CASCADE`
  },
  {
    table: LINK,
    columns: `title text, note text, "folderId" uuid REFERENCES public."${FOLDER}" ON DELETE SET NULL`
  }
];

/** 数据库自己也改值：标题首尾的空格去掉 */
const TRIM_TITLES = `
  CREATE FUNCTION public.trim_title() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN NEW.title := btrim(NEW.title); RETURN NEW; END
  $$;
  CREATE TRIGGER trim_title BEFORE INSERT OR UPDATE ON public."${FOLDER}" FOR EACH ROW EXECUTE FUNCTION public.trim_title();
`;

/** 停着触发器的维护：日志里没有 */
const quietly = (sql: string): string => `
  SET LOCAL session_replication_role = replica;
  ${sql};
  SET LOCAL session_replication_role = origin;
`;

/** 升级命令要跑的脚本，按次序 */
const UPGRADE_SCRIPTS = [
  'production/rx-sync-access-upgrade.sql',
  '02-rx-sync-functions.sql',
  '04-rx-utils-functions.sql',
  'production/rx-change-log-rebuild.sql',
  'production/rx-change-grants.sql'
];

const git = (...args: readonly string[]): string =>
  execFileSync('git', args, {
    cwd: fileURLToPath(new URL('../../../..', import.meta.url)),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  });

/** 发布时的参考 SQL；没有那个标签时是 `undefined` */
const releasedPlatform = (): string[] | undefined => {
  if (git('tag', '--list', RELEASE).trim() === RELEASE) {
    return PLATFORM_SCRIPTS.map(path => git('show', `${RELEASE}:docker/sql/${path}`));
  }
  if (process.env['CI']) throw new Error(`git 里没有 ${RELEASE} 标签，先取来发布标签再跑`);
  return undefined;
};

const describeRow = ({ id, title, note, folderId }: Row): string =>
  [id, title, note ?? '-', folderId ?? '-'].map(String).join(' ');

/** 推送的答复可以丢一次：服务端写成了，设备不知道 */
class LossyRemote extends ServerRemote {
  losesNextAnswer = false;

  override async mergeChanges(...args: Parameters<ServerRemote['mergeChanges']>) {
    const result = await super.mergeChanges(...args);
    if (!this.losesNextAnswer) return result;
    this.losesNextAnswer = false;
    throw new Error('答复丢了');
  }
}

/** 一台设备：自己的库，和别人共用一个远端 */
class Device {
  readonly #rx: AiaoRx;
  readonly #local: string;
  readonly #entities: ReadonlyMap<Table, EntityType>;

  private constructor(rx: AiaoRx, local: string, [folder, file, link]: readonly EntityType[]) {
    this.#rx = rx;
    this.#local = local;
    this.#entities = new Map([
      [FOLDER, folder],
      [FILE, file],
      [LINK, link]
    ]);
  }

  static async open(clientId: string, server: ReferenceServer, { adapter, create }: LocalDatabase): Promise<Device> {
    const entities = cloneEntityClasses(ENTITIES);
    const rx = new AiaoRx({
      dbName: `server-upgrade-${crypto.randomUUID()}`,
      context: { clientId },
      entities,
      sync: { type: SyncType.Full, local: { adapter }, remote: { adapter: REMOTE } }
    });
    rx.adapter(adapter, create);
    rx.adapter(REMOTE, db => new LossyRemote(db, server));
    rx.use(aiaoRxPluginHistory);
    rx.use(aiaoRxPluginSync);
    await rx.connect(adapter);
    await rx.connect(REMOTE);
    await rx.versionManager.getCurrentBranch();
    return new Device(rx, adapter, entities);
  }

  close(): Promise<void> {
    return this.#rx.disconnectAll();
  }

  async create(table: Table, values: Row): Promise<string> {
    const id = crypto.randomUUID();
    await Object.assign(new (this.#entities.get(table)!)() as EntityBase, { id, ...values }).save();
    return id;
  }

  async update(table: Table, id: string, values: Row): Promise<void> {
    await Object.assign(await this.#find(table, id), values).save();
  }

  async remove(table: Table, id: string): Promise<void> {
    await (await this.#find(table, id)).remove();
  }

  /** 先拉后推，一次也不许失败 */
  async sync(): Promise<void> {
    await this.#rx.syncManager.pull({ fetchAll: true });
    const { failures } = await this.#rx.syncManager.push();
    expect(failures).toEqual([]);
  }

  /** 推送写成了，答复没等到 */
  async pushAndLoseAnswer(): Promise<void> {
    const remote = (await this.#rx.getAdapter(REMOTE)) as unknown as LossyRemote;
    remote.losesNextAnswer = true;
    const { failures } = await this.#rx.syncManager.push();
    expect(failures).toHaveLength(1);
  }

  async rows(): Promise<string[]> {
    const adapter = (await this.#rx.getAdapter(this.#local)) as unknown as LocalAiaoRxAdapter;
    return adapter.transaction(async executor => {
      const lines: string[] = [];
      for (const EntityClass of this.#entities.values()) {
        const { columns, rows } = await executor.query(`SELECT * FROM ${executor.tableRef(EntityClass)}`);
        const toRow = (values: readonly unknown[]): Row =>
          Object.fromEntries(columns.map((name, i) => [name, values[i]]));
        lines.push(...rows.map(values => describeRow(toRow(values))));
      }
      return lines.sort();
    }, false);
  }

  async #find(table: Table, id: string): Promise<EntityBase> {
    const EntityClass = this.#entities.get(table)! as unknown as { get(id: string): never };
    return (await firstValueFrom(EntityClass.get(id))) as EntityBase;
  }
}

const released = releasedPlatform();

afterAll(stopLocalDatabases);

describe.skipIf(!released).each(Object.entries(LOCAL_DATABASES))(
  '服务端脚本升级之后，原来的设备接着同步（本地 %s）',
  { timeout: PGLITE_TEST_TIMEOUT },
  (_name, local) => {
    let server: ReferenceServer;
    let ann: Device;
    let bob: Device;
    const devices: Device[] = [];

    const open = async (clientId: string): Promise<Device> => {
      const device = await Device.open(clientId, server, local);
      devices.push(device);
      return device;
    };
    const serverRows = async (): Promise<string[]> =>
      [...(await server.rows(FOLDER)), ...(await server.rows(FILE)), ...(await server.rows(LINK))]
        .map(describeRow)
        .sort();
    // 夹具的表有藏起来的行，日志却是登录的人都读得到：升级要人先看过，这里当作看过了
    const upgrade = () => server.exec(`SET LOCAL rx.change_log_confirmed = 'on'`, ...UPGRADE_SCRIPTS.map(referenceSql));
    /** 每台设备各同步两次，最后都要和数据库一样 */
    const expectAllAlike = async (...group: readonly Device[]): Promise<void> => {
      for (const device of [...group, ...group]) await device.sync();
      const expected = await serverRows();
      for (const device of group) expect(await device.rows()).toEqual(expected);
    };

    beforeEach(async () => {
      server = new ReferenceServer(TABLES, released);
      await server.start();
      await server.exec(TRIM_TITLES);
      [ann, bob] = [await open('ann'), await open('bob')];
    }, PGLITE_TEST_TIMEOUT);

    afterEach(async () => {
      for (const device of devices.splice(0)) await device.close();
      await server.close();
    });

    it('旧日志里漏掉的补齐了，没推的修改还在，推过一次的不会盖掉别人后来的修改', async () => {
      const [kept, gone] = [await ann.create(FOLDER, { title: '合同' }), await ann.create(FOLDER, { title: '作废' })];
      const [first, second] = [
        await ann.create(FILE, { title: '甲', folderId: kept }),
        await ann.create(FILE, { title: '乙', folderId: kept })
      ];
      await ann.create(FILE, { title: '丙', folderId: gone });
      await ann.sync();
      await bob.sync();

      const added = crypto.randomUUID();
      await server.exec(
        quietly(`UPDATE public."${FILE}" SET note = '维护时改的' WHERE id = '${first}'`),
        quietly(`INSERT INTO public."${FILE}" (id, title, "folderId") VALUES ('${added}', '维护时加的', '${kept}')`)
      );
      await ann.update(FILE, second, { note: '答复没等到' });
      await ann.pushAndLoseAnswer();
      await server.exec(`UPDATE public."${FILE}" SET note = '别人后来改的' WHERE id = '${second}'`);
      await bob.update(FOLDER, kept, { title: '合同（修订）' });
      await bob.remove(FOLDER, gone);

      await upgrade();

      await expectAllAlike(ann, bob, await open('cora'));
      const files = await server.rows(FILE);
      expect(files.map(({ title, note }) => `${title} ${note ?? '-'}`).sort()).toEqual(
        ['甲 维护时改的', '乙 别人后来改的', '维护时加的 -'].sort()
      );
      expect((await server.rows(FOLDER)).map(({ title }) => title)).toEqual(['合同（修订）']);
    });

    it('升级之后照常推拉，数据库改过的值也回到推送的那台；删掉文件夹，文件跟着删，链接的引用置空', async () => {
      const folder = await ann.create(FOLDER, { title: ' 升级前 ' });
      await ann.sync();
      await bob.sync();

      await upgrade();

      await bob.create(FILE, { title: '新文件', folderId: folder });
      const link = await bob.create(LINK, { title: '链接', folderId: folder });
      const spaced = await bob.create(FOLDER, { title: ' 升级后 ' });
      await expectAllAlike(bob, ann);
      expect((await server.rows(FOLDER)).map(({ title }) => title).sort()).toEqual(['升级前', '升级后'].sort());

      await ann.remove(FOLDER, folder);
      await ann.update(FOLDER, spaced, { note: '改一下' });
      await expectAllAlike(ann, bob, await open('cora'));
      expect(await server.rows(FILE)).toEqual([]);
      expect((await server.rows(LINK)).map(describeRow)).toEqual([describeRow({ id: link, title: '链接' })]);
    });
  }
);
