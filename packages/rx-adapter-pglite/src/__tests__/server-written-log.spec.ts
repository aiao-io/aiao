/**
 * @fileoverview 推送日志由服务端按真正落库的行产生（US-250）：真客户端在 PGlite 上走一遍。
 *
 * @remarks
 * 远端是装了真实参考 SQL（`docker/sql`）的另一个 PGlite 库。服务端写下哪些日志，
 * `scripts/supabase-server-change-log*.spec.mjs` 已经逐条核对，这里看客户端那一头。
 * SQLite 上的同一组在 `rx-adapter-supabase`：`server-written-log.spec.ts` 与 `fk-cycle-sync.spec.ts`。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type DeviceOptions,
  expectAllAgree,
  openPushOrderServer,
  PushOrderDevice,
  serverRows
} from './push-order-fixture.js';
import type { ReferenceServer } from './reference-sql-remote-fixture.js';

const DONE = { failures: [], rejected: [] };

const UNFINISHED: DeviceOptions = {
  filter: { combinator: 'and', rules: [{ field: 'title', operator: '!=', value: '做完' }] }
};

/**
 * 便签表的触发器看标题，三种都不报错：「丢掉」开头的新建和修改不落库；改成「改回」开头的，落库的还是原来的标题；
 * 「拦下」开头的行删不掉。每次修改都换更新时间。
 */
const SILENT_TRIGGER = `
  CREATE FUNCTION public.silence() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN
      IF OLD.title LIKE '拦下%' THEN RETURN NULL; END IF;
      RETURN OLD;
    END IF;
    IF NEW.title LIKE '丢掉%' THEN RETURN NULL; END IF;
    IF TG_OP = 'UPDATE' THEN
      IF NEW.title LIKE '改回%' THEN NEW.title := OLD.title; END IF;
      NEW."updatedAt" := clock_timestamp();
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER silence BEFORE INSERT OR UPDATE OR DELETE ON public."Note"
    FOR EACH ROW EXECUTE FUNCTION public.silence();`;

describe('服务端写的推送日志，真客户端走一遍', { timeout: 60_000 }, () => {
  let server: ReferenceServer;
  const devices: PushOrderDevice[] = [];

  beforeAll(async () => {
    server = await openPushOrderServer(SILENT_TRIGGER);
  }, 120_000);
  afterAll(() => server.close());
  beforeEach(() => server.reset());
  afterEach(async () => {
    for (const device of devices.splice(0)) await device.close();
  });

  const open = async (name: string, options?: DeviceOptions): Promise<PushOrderDevice> => {
    const device = await PushOrderDevice.open(name, server, options);
    devices.push(device);
    return device;
  };

  /** 从第几条起写下的日志：`类型 实体#行 id` */
  const logFrom = async (start: number): Promise<string[]> =>
    (await server.log()).slice(start).map(({ type, entity, entityId }) => `${type} ${entity}#${String(entityId)}`);

  it('AC#7：外键置空、级联删除的子记录都有日志、排在删除之前，全新设备首次同步成功，删除的设备接着同步', async () => {
    const mine = await open('甲');
    const folder = await mine.create('Folder', '资料');
    const [note, file] = [await mine.create('Note', '便签', folder), await mine.create('File', '文件', folder)];
    expect(await mine.push()).toEqual(DONE);
    const start = (await server.log()).length;

    await mine.remove('Folder', folder);
    expect(await mine.push()).toEqual(DONE);

    // 客户端随后又推上自己那边的置空，那几条不看
    const log = await logFrom(start);
    expect(log.slice(0, log.indexOf(`DELETE Folder#${folder}`)).sort()).toEqual([
      ...[`DELETE File#${file}`, `UPDATE Note#${note}`]
    ]);
    const fresh = await open('全新的设备');
    await expectAllAgree(server, [fresh]);
    expect(await fresh.rows()).toEqual([`Note ${note} 便签 < -`]);

    await mine.move('Note', note, await mine.create('Folder', '新的资料'));
    expect(await mine.push()).toEqual(DONE);
    await expectAllAgree(server, [mine, fresh, await open('又一台')]);
  });

  it('AC#8：触发器丢掉、改回、拦下的写入都报被拒，本机换回数据库里的样子', async () => {
    const mine = await open('甲');
    const [dropped, restored, blocked] = [
      await mine.create('Note', '原来的 1'),
      await mine.create('Note', '原来的 2'),
      await mine.create('Note', '拦下删除')
    ];
    expect(await mine.push()).toEqual(DONE);
    const start = (await server.log()).length;

    const neverStored = await mine.create('Note', '丢掉的新建');
    await mine.rename('Note', dropped, '丢掉的修改');
    await mine.rename('Note', restored, '改回原样');
    await mine.remove('Note', blocked);
    const accepted = await mine.create('Note', '照常的新建');
    const { failures, rejected } = await mine.push();

    expect(failures).toEqual([]);
    expect(rejected.sort()).toEqual([neverStored, dropped, restored, blocked].map(id => `Note#${id} denied`).sort());
    const kept = [
      ...[`Note ${dropped} 原来的 1 < -`, `Note ${restored} 原来的 2 < -`],
      ...[`Note ${blocked} 拦下删除 < -`, `Note ${accepted} 照常的新建 < -`]
    ].sort();
    expect(await serverRows(server)).toEqual(kept);
    expect(await mine.rows()).toEqual(kept);
    // 改回原样的那条，触发器还是动了更新时间：这一点变化照记
    expect((await logFrom(start)).sort()).toEqual([`INSERT Note#${accepted}`, `UPDATE Note#${restored}`]);

    const requests = server.requests.length;
    expect(await mine.push()).toEqual(DONE);
    expect(server.requests).toHaveLength(requests);
    await expectAllAgree(server, [mine, await open('核对')]);
  });

  it('AC#11：按条件同步的设备，记录离开条件之后删掉、它的上级也删掉：接着拉得动，新设备从头也拉得动', async () => {
    const [mine, unfinished] = [await open('甲'), await open('只要没做完的', UNFINISHED)];
    const project = await mine.create('Folder', '项目');
    const task = await mine.create('Task', '在做', project);
    expect(await mine.push()).toEqual(DONE);
    await unfinished.pull();
    await mine.rename('Task', task, '做完');
    expect(await mine.push()).toEqual(DONE);
    await unfinished.pull();
    // 离开条件的不会自己清掉，任务又不许上级先删
    expect(await unfinished.rows()).toEqual([`Folder ${project} 项目 < -`, `Task ${task} 做完 < ${project}`]);

    await mine.remove('Task', task);
    expect(await mine.push()).toEqual(DONE);
    await mine.remove('Folder', project);
    expect(await mine.push()).toEqual(DONE);
    for (const device of [unfinished, await open('新的一台，也只要没做完的', UNFINISHED)]) {
      await device.pull();
      expect(await device.rows()).toEqual([]);
    }
  });
});
