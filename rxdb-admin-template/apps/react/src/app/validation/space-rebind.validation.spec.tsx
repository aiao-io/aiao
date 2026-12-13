/**
 * ADMIN-US-226 V1（React）：真实的 `EntityList` 挂在路由子树里，换绑到空间库；实体类可反复克隆。
 *
 * 本机库按工作台的配置建（`createWorkbenchDatabase()` 的库名、身份、审计用户、实体与只存本地；活动索引与全文搜索两个插件
 * 只支持 SQLite 方言，Node 里的 PGlite 装不上，换绑与它们无关，这里不装），两个空间库按 `teamDatabaseOptions()` 建（协作包的
 * PGlite 团队库工厂，与应用的 `createTeamDatabase` 同一份配置，只是本地适配器换成 Node 里能跑的 PGlite）并经协作包的
 * `openTeamDatabase()` 打开。库都落在临时目录，空间库关闭后重开读到同一份数据。空间路由的布局组件进入时打开空间库、以嵌套的 `RxDBProvider`
 * 覆盖子树注入的库，离开时关闭（`destroy()`）。在本机数据与两个空间之间往返切换 20 次，每处：列表读到的是该路由的库、
 * 关联选择器的候选来自该库、详情对话框读到该库的记录、保存的新记录落进该库，另两个库的内容不变。
 *
 * 只是验证原型：不接进应用的路由，结论写进 `requirements/plans/sync-workbench-validation-verification.md`。
 */
import {
  getEntityMetadata,
  getRxDBIdentityDatabaseName,
  RxDB,
  SyncType,
  type EntityType,
  type RxDBIdentity
} from '@aiao/rxdb';
import { I18nProvider } from '@aiao/rxdb-i18n-react';
import { EntityList } from '@aiao/rxdb-model-react';
import { rxDBPluginHistory } from '@aiao/rxdb-plugin-history';
import { RxDBProvider } from '@aiao/rxdb-react';
import type { TeamScope } from '@rxdb-admin-template/collaboration';
import {
  grantsSession,
  openTeamDatabase,
  pgliteTeamFactory,
  RxDBAdapterPGlite,
  type TeamDatabase
} from '@rxdb-admin-template/collaboration/testing';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useEffect, useState } from 'react';
import { createMemoryRouter, Outlet, RouterProvider, useParams } from 'react-router-dom';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ENTITIES } from '../entities/workbench-entities';
import { createWorkbenchI18n } from '../i18n/workbench-i18n';
import { getListTablesIn } from './fake-vtable';

vi.mock('@visactor/vtable', () => import('./fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('./fake-vtable-editors'));

/** 本机库的审计用户标识（V1 验证时本机工作台库用的取值；本机库已随 ADMIN-US-267 下线，这里原样保留验证条件）。 */
const ANONYMOUS_LOCAL_USER_ID = 'userId';
/** 往返切换的次数（V1 的通过口径）。 */
const ROUNDS = 20;
const USER = 'v1-user';
const identity: RxDBIdentity = { scope: 'https://team.test', subject: USER };
const spaces: Record<string, TeamScope> = {
  a: { userId: USER, teamId: 'team-a', appId: 'assets' },
  b: { userId: USER, teamId: 'team-b', appId: 'assets' }
};

let directory = '';
let local: RxDB;
/** 每次进入空间打开的空间库，按打开顺序。 */
const opened: { space: string; team: TeamDatabase; grants: ReturnType<typeof grantsSession> }[] = [];

/** 空间库的工厂：`teamDatabaseOptions()` 的配置，PGlite 落在临时目录（`beforeAll` 里建好目录后赋值）。 */
let teamFactory: ReturnType<typeof pgliteTeamFactory>;

/** 本机库：工作台的配置去掉只支持 SQLite 的活动索引与全文搜索插件（见文件头）。 */
function workbenchDatabase(): RxDB {
  const database = new RxDB({
    dbName: getRxDBIdentityDatabaseName('v1-workbench', identity),
    identity,
    context: { userId: ANONYMOUS_LOCAL_USER_ID },
    entities: [...ENTITIES],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  return database
    .use(rxDBPluginHistory)
    .adapter('pglite', async db => new RxDBAdapterPGlite(db, { dataDir: join(directory, 'workbench') }));
}

/** 打开一个空间库：应用的团队库工厂 + 协作包的打开例程，授权来源是给出 read 与 edit 的桩会话。 */
async function openSpace(space: string): Promise<TeamDatabase> {
  const scope = spaces[space];
  const grants = grantsSession(scope, ['read', 'edit']);
  const team = await openTeamDatabase(teamFactory, scope, identity, grants.session);
  opened.push({ space, team, grants });
  return team;
}

/** 空间路由的布局：进入时打开空间库并以嵌套的 Provider 覆盖子树注入的库，离开（或换空间）时关闭它。 */
function SpaceLayout() {
  const { space } = useParams();
  const [team, setTeam] = useState<TeamDatabase | null>(null);
  useEffect(() => {
    let alive = true;
    let current: TeamDatabase | undefined;
    void openSpace(space!).then(value => {
      current = value;
      if (alive) setTeam(value);
      else void value.close();
    });
    return () => {
      alive = false;
      setTeam(null);
      if (current) void current.close();
    };
  }, [space]);
  if (!team) return <p data-testid='space-loading' />;
  return (
    <RxDBProvider db={team.rxdb}>
      <Outlet />
    </RxDBProvider>
  );
}

/** 实体页：真实的实体列表，库取最近的 Provider。 */
function EntityPage() {
  const { entity } = useParams();
  return (
    <div data-testid='entity-page' style={{ height: '32rem' }}>
      <EntityList namespace='assets' name={entity!} />
    </div>
  );
}

/** 一处位置：本机数据或某个空间。 */
type Place = 'local' | 'a' | 'b';
const placePath = (place: Place, entity = 'Asset') =>
  place === 'local' ? `/local/${entity}` : `/s/${place}/${entity}`;

/** 某处的库：本机库，或这个空间当前打开着的空间库。 */
function databaseOf(place: Place): RxDB {
  if (place === 'local') return local;
  const team = [...opened].reverse().find(item => item.space === place);
  if (!team) throw new Error(`space ${place} not opened`);
  return team.team.rxdb;
}

/** 库里注册的某个实体类（克隆的类名与原类不同，按元数据里的实体名找）。 */
function entityOf(database: RxDB, entity: string): EntityType {
  const type = database.config.entities.find(item => getEntityMetadata(item).name === entity);
  if (!type) throw new Error(`entity ${entity} not registered`);
  return type;
}

/** 库里某个实体全部记录的指定字段（按 id 排序），经该库自己的实体类读取。 */
async function rows(database: RxDB, entity: string, field: string): Promise<string[]> {
  const type = entityOf(database, entity);
  const repository = database.entityManager.getRepository(type);
  const all = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] } }));
  return all.map(record => String((record as unknown as Record<string, unknown>)[field])).sort();
}

/** 在库里写一条分类与一条资产作为种子（每处各不相同，便于辨认读到的是哪个库）。 */
async function seed(database: RxDB, label: string): Promise<void> {
  const [Category, Asset] = ['AssetCategory', 'Asset'].map(
    entity =>
      entityOf(database, entity) as unknown as new (value: Record<string, unknown>) => {
        id: string;
        save(): Promise<unknown>;
      }
  );
  const category = new Category({ name: `${label}-分类` });
  await category.save();
  await new Asset({ name: `${label}-资产`, categoryId: category.id }).save();
}

describe('ADMIN-US-226 V1（React）：实体列表在路由子树里换绑到空间库', () => {
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'admin-v1-react-'));
    teamFactory = pgliteTeamFactory(ENTITIES, directory);
    local = workbenchDatabase();
    await local.connect('pglite');
    await seed(local, 'local');
    for (const space of Object.keys(spaces)) {
      const team = await openSpace(space);
      await seed(team.rxdb, space);
      await team.close();
    }
  }, 120_000);

  afterAll(async () => {
    cleanup();
    for (const { team } of opened) await team.close().catch(() => undefined);
    await local?.destroy();
    await rm(directory, { recursive: true, force: true });
  });

  it(`在本机数据与两个空间之间往返切换 ${ROUNDS} 次：每处的列表、详情、关联选择器与保存都读写该路由的库`, async () => {
    const router = createMemoryRouter(
      [
        { path: '/local/:entity', element: <EntityPage /> },
        { path: '/s/:space', element: <SpaceLayout />, children: [{ path: ':entity', element: <EntityPage /> }] }
      ],
      { initialEntries: [placePath('local')] }
    );
    const { container } = render(
      <RxDBProvider db={local}>
        <I18nProvider value={createWorkbenchI18n()}>
          <RouterProvider router={router} />
        </I18nProvider>
      </RxDBProvider>
    );
    const order: Place[] = ['local', 'a', 'b'];
    const saved: Record<Place, string[]> = { local: [], a: [], b: [] };
    let previous: TeamDatabase | undefined;
    for (let round = 0; round < ROUNDS; round++) {
      const place = order[round % order.length];
      await act(async () => {
        await router.navigate(placePath(place));
      });
      await waitFor(() => expect(container.querySelector('[data-testid="space-loading"]')).toBeNull(), {
        timeout: 30_000
      });
      const database = databaseOf(place);
      // 切走之后上一个空间库已关闭
      if (previous && previous.rxdb !== database) {
        await expect(previous.rxdb.connect('pglite')).rejects.toThrow(/destroyed/);
        previous = undefined;
      }
      if (place !== 'local') {
        const same = opened.filter(item => item.space === place);
        // 每次进入都克隆出一套新的实体类
        if (same.length > 1)
          expect(same.at(-1)!.team.rxdb.config.entities[0]).not.toBe(same.at(-2)!.team.rxdb.config.entities[0]);
        previous = same.at(-1)!.team;
      }
      const expected = [`${place}-资产`, ...saved[place]].sort();
      // 列表读到的是该路由的库
      await waitFor(
        () => {
          const [table] = getListTablesIn(container);
          expect(table?.records.map(record => String(record['name'])).sort()).toEqual(expected);
        },
        { timeout: 15_000 }
      );
      // 详情对话框读到该库的记录
      const [table] = getListTablesIn(container);
      const viewColumn = table.columns.findIndex(column => column['field'] === 'actions');
      const first = table.records.findIndex(record => record['name'] === `${place}-资产`);
      act(() => {
        table.emit('icon_click', { name: 'view-action', col: viewColumn, row: first + 1 });
      });
      await waitFor(() => {
        const inputs = [...document.querySelectorAll<HTMLInputElement>('.rxdb-dialog-pane input')];
        expect(inputs.some(input => input.value === `${place}-资产`)).toBe(true);
      });
      fireEvent.click(
        [...document.querySelectorAll('.rxdb-dialog-pane button')].find(button => button.textContent?.includes('取消'))!
      );
      await waitFor(() => expect(document.querySelector('.rxdb-dialog-pane')).toBeNull());
      // 新增：关联选择器的候选来自该库，保存落进该库
      fireEvent.click(
        [...container.querySelectorAll('button')].find(button => button.textContent?.includes('+ 新增'))!
      );
      const pane = await waitFor(() => {
        const element = document.querySelector<HTMLElement>('.rxdb-dialog-pane');
        expect(element).not.toBeNull();
        return element!;
      });
      const name = `${place}-新增-${round}`;
      const input = within(pane).getByRole('group', { name: /^名称/ }).querySelector('input')!;
      fireEvent.input(input, { target: { value: name } });
      fireEvent.change(input, { target: { value: name } });
      fireEvent.blur(input);
      // 关联选择器是下拉（`[role=combobox]`），候选在它 aria-controls 指向的列表里
      const trigger = within(pane).getByRole('group', { name: /^分类/ }).querySelector<HTMLElement>('[role=combobox]')!;
      fireEvent.click(trigger);
      const options = await waitFor(() => {
        const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
        const items = [...(list?.querySelectorAll<HTMLElement>('[role=option]') ?? [])];
        expect(items.map(item => item.textContent?.trim())).toContain(`${place}-分类`);
        return items;
      });
      expect(options.map(item => item.textContent?.trim()).filter(text => text?.endsWith('-分类'))).toEqual([
        `${place}-分类`
      ]);
      fireEvent.click(options.find(item => item.textContent?.trim() === `${place}-分类`)!);
      fireEvent.click([...pane.querySelectorAll('button')].find(button => button.textContent?.trim() === '保存')!);
      await waitFor(() => expect(document.querySelector('.rxdb-dialog-pane')).toBeNull(), { timeout: 15_000 });
      saved[place].push(name);
      expect(await rows(database, 'Asset', 'name')).toEqual([`${place}-资产`, ...saved[place]].sort());
      // 另两个库的内容不变：本机库常开，直接读；空间库此刻已关闭，下一次进入时由列表断言核对
      if (place !== 'local') expect(await rows(local, 'Asset', 'name')).toEqual(['local-资产', ...saved.local].sort());
    }
    // 每次进入空间都新开一个库（另加种子阶段的两次）
    const visits = Array.from({ length: ROUNDS }, (_, round) => order[round % order.length]).filter(
      place => place !== 'local'
    ).length;
    expect(opened).toHaveLength(Object.keys(spaces).length + visits);
  }, 600_000);
  it('补充观测（ADMIN-US-233）：编辑对话框开着时授权快照失去 edit，对话框保留到保存时被拒还是直接关闭', async () => {
    const team = await openSpace('a');
    const { grants } = opened.at(-1)!;
    const before = await rows(team.rxdb, 'Asset', 'name');
    const { container, unmount } = render(
      <RxDBProvider db={team.rxdb}>
        <I18nProvider value={createWorkbenchI18n()}>
          <div style={{ height: '32rem' }}>
            <EntityList namespace='assets' name='Asset' />
          </div>
        </I18nProvider>
      </RxDBProvider>
    );
    await waitFor(() => expect(getListTablesIn(container)[0]?.records.length).toBeGreaterThan(0));
    fireEvent.click([...container.querySelectorAll('button')].find(button => button.textContent?.includes('+ 新增'))!);
    const pane = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('.rxdb-dialog-pane');
      expect(element).not.toBeNull();
      return element!;
    });
    const input = within(pane).getByRole('group', { name: /^名称/ }).querySelector('input')!;
    fireEvent.input(input, { target: { value: '降权后保存' } });
    fireEvent.change(input, { target: { value: '降权后保存' } });
    grants.set(['read']);
    await act(async () => {
      await team.refreshGrants();
      await new Promise(resolve => setTimeout(resolve, 500));
    });
    const kept = document.querySelector('.rxdb-dialog-pane') !== null;
    let saveOutcome = 'dialog-closed';
    if (kept) {
      const save = [...document.querySelectorAll('.rxdb-dialog-pane button')].find(
        button => button.textContent?.trim() === '保存'
      );
      if (!save) saveOutcome = 'save-hidden';
      else {
        fireEvent.click(save);
        await act(async () => new Promise(resolve => setTimeout(resolve, 1000)));
        saveOutcome =
          document.querySelector('.rxdb-dialog-pane') ? 'save-rejected-dialog-open' : 'dialog-closed-after-save';
      }
    }
    console.info(`ADMIN-US-233 observation (react): ${JSON.stringify({ dialogKeptAfterRevoke: kept, saveOutcome })}`);
    // 不论哪种呈现，降权之后都不能写进库
    expect(await rows(team.rxdb, 'Asset', 'name')).toEqual(before);
    unmount();
    await team.close();
  }, 120_000);
});
