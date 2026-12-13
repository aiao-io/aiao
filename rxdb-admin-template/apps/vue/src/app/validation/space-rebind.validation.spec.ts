/* eslint-disable vue/one-component-per-file -- 验证原型在一个文件里搭出整棵路由树（根、空间包裹、空间子树与实体页） */
/**
 * ADMIN-US-226 V1（Vue）：真实的 `EntityList` 挂在路由子树里，换绑到空间库；实体类可反复克隆。
 *
 * 与 React、Angular 同名同断言（见各端的 `validation/space-rebind.validation.spec`）。本机库按工作台的配置建（库名、身份、
 * 审计用户、实体与只存本地；活动索引与全文搜索两个插件只支持 SQLite 方言，Node 里的 PGlite 装不上，换绑与它们无关，这里不装），
 * 两个空间库按 `teamDatabaseOptions()` 建（协作包的 PGlite 团队库工厂）并经协作包的 `openTeamDatabase()` 打开，都落在
 * 临时目录，空间库关闭后重开读到同一份数据。空间路由的包裹组件进入时打开空间库，子树经 `provideRxDB()` 重新提供这个空间库
 * （以空间为 key，换空间时整棵子树重建），离开或换空间时关闭它（`destroy()`）。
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
import { provideI18n } from '@aiao/rxdb-i18n-vue';
import { EntityList } from '@aiao/rxdb-model-vue';
import { rxDBPluginHistory } from '@aiao/rxdb-plugin-history';
import { provideRxDB } from '@aiao/rxdb-vue';
import type { TeamScope } from '@rxdb-admin-template/collaboration';
import {
  grantsSession,
  openTeamDatabase,
  pgliteTeamFactory,
  RxDBAdapterPGlite,
  type TeamDatabase
} from '@rxdb-admin-template/collaboration/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, onUnmounted, shallowRef, watch, type PropType } from 'vue';
import { createMemoryHistory, createRouter, RouterView, useRoute } from 'vue-router';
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
let teamFactory: ReturnType<typeof pgliteTeamFactory>;
/** 每次进入空间打开的空间库，按打开顺序。 */
const opened: { space: string; team: TeamDatabase; grants: ReturnType<typeof grantsSession> }[] = [];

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

/** 打开一个空间库：`teamDatabaseOptions()` 的工厂 + 协作包的打开例程，授权来源是给出 read 与 edit 的桩会话。 */
async function openSpace(space: string): Promise<TeamDatabase> {
  const scope = spaces[space];
  const grants = grantsSession(scope, ['read', 'edit']);
  const team = await openTeamDatabase(teamFactory, scope, identity, grants.session);
  opened.push({ space, team, grants });
  return team;
}

/** 实体页：真实的实体列表，库取最近的 `provideRxDB()`。 */
const EntityPage = defineComponent({
  setup() {
    const route = useRoute();
    return () =>
      h('div', { 'data-testid': 'entity-page', style: 'height: 32rem' }, [
        h(EntityList, { namespace: 'assets', name: String(route.params['entity']) })
      ]);
  }
});

/** 空间子树：以这个空间库重新提供 `RxDB`；父组件以空间为 key 渲染它，换空间时整棵子树重建。 */
const SpaceScope = defineComponent({
  props: { team: { type: Object as PropType<TeamDatabase>, required: true } },
  setup(props) {
    provideRxDB(props.team.rxdb);
    return () => h(RouterView);
  }
});

/** 空间路由的包裹组件：进入或换空间时打开空间库，离开或换空间时关闭上一个。 */
const SpaceLayout = defineComponent({
  setup() {
    const route = useRoute();
    const team = shallowRef<TeamDatabase | null>(null);
    let generation = 0;
    const enter = async (space: string) => {
      const current = ++generation;
      const previous = team.value;
      team.value = null;
      await previous?.close();
      const next = await openSpace(space);
      if (current === generation) team.value = next;
      else await next.close();
    };
    watch(
      () => route.params['space'],
      space => void enter(String(space)),
      { immediate: true }
    );
    onUnmounted(() => {
      generation++;
      void team.value?.close();
    });
    return () =>
      team.value ?
        h(SpaceScope, { key: team.value.scope.teamId, team: team.value })
      : h('p', { 'data-testid': 'space-loading' });
  }
});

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

/** 库里某个实体全部记录的指定字段（按值排序），经该库自己的实体类读取。 */
async function rows(database: RxDB, entity: string, field: string): Promise<string[]> {
  const repository = database.entityManager.getRepository(entityOf(database, entity));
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

/** 等条件成立（每 20 毫秒重试，超时报最后一次的错误）。 */
async function until<T>(read: () => T | Promise<T>, timeout = 15_000): Promise<T> {
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
}

/** 找一个文本包含 `text` 的按钮。 */
const buttonIn = (root: ParentNode, text: string, exact = false) =>
  [...root.querySelectorAll('button')].find(button =>
    exact ? button.textContent?.trim() === text : button.textContent?.includes(text)
  );

/** 对话框里按字段显示名定位的分组：`<fieldset>`（名称取 `<legend>`）或显式 `role="group"`；必填的名称带「 *」。 */
function group(pane: HTMLElement, label: string): HTMLElement {
  const found = [...pane.querySelectorAll<HTMLElement>('fieldset, [role="group"]')].find(element => {
    const name =
      element.querySelector(':scope > legend')?.textContent ??
      element.getAttribute('aria-label') ??
      (element.getAttribute('aria-labelledby') &&
        pane.ownerDocument.getElementById(element.getAttribute('aria-labelledby')!)?.textContent) ??
      '';
    return new RegExp(`^${label}( \\*)?$`).test(name.replace(/\s+/g, ' ').trim());
  });
  if (!found) throw new Error(`group ${label} not found`);
  return found;
}

describe('ADMIN-US-226 V1（Vue）：实体列表在路由子树里换绑到空间库', () => {
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'admin-v1-vue-'));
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
    for (const { team } of opened) await team.close().catch(() => undefined);
    await local?.destroy();
    await rm(directory, { recursive: true, force: true });
  });

  it(`在本机数据与两个空间之间往返切换 ${ROUNDS} 次：每处的列表、详情、关联选择器与保存都读写该路由的库`, async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/local/:entity', component: EntityPage },
        { path: '/s/:space', component: SpaceLayout, children: [{ path: ':entity', component: EntityPage }] }
      ]
    });
    const Root = defineComponent({
      setup() {
        provideRxDB(local);
        provideI18n(createWorkbenchI18n());
        return () => h(RouterView);
      }
    });
    const root = document.body.appendChild(document.createElement('div'));
    const app = createApp(Root).use(router);
    await router.push(placePath('local'));
    await router.isReady();
    app.mount(root);
    const order: Place[] = ['local', 'a', 'b'];
    const saved: Record<Place, string[]> = { local: [], a: [], b: [] };
    let previous: TeamDatabase | undefined;
    try {
      for (let round = 0; round < ROUNDS; round++) {
        const place = order[round % order.length];
        await router.push(placePath(place));
        await until(() => {
          expect(root.querySelector('[data-testid="space-loading"]')).toBeNull();
          expect(root.querySelector('[data-testid="entity-page"]')).not.toBeNull();
        }, 30_000);
        const database = databaseOf(place);
        if (previous && previous.rxdb !== database) {
          await expect(previous.rxdb.connect('pglite')).rejects.toThrow(/destroyed/);
          previous = undefined;
        }
        if (place !== 'local') {
          const same = opened.filter(item => item.space === place);
          if (same.length > 1)
            expect(same.at(-1)!.team.rxdb.config.entities[0]).not.toBe(same.at(-2)!.team.rxdb.config.entities[0]);
          previous = same.at(-1)!.team;
        }
        const expected = [`${place}-资产`, ...saved[place]].sort();
        await until(() => {
          const [table] = getListTablesIn(root);
          expect(table?.records.map(record => String(record['name'])).sort()).toEqual(expected);
        });
        // 详情对话框读到该库的记录
        const [table] = getListTablesIn(root);
        const viewColumn = table.columns.findIndex(column => column['field'] === 'actions');
        const first = table.records.findIndex(record => record['name'] === `${place}-资产`);
        table.emit('icon_click', { name: 'view-action', col: viewColumn, row: first + 1 });
        await until(() => {
          const inputs = [...document.querySelectorAll<HTMLInputElement>('.rxdb-dialog-pane input')];
          expect(inputs.some(input => input.value === `${place}-资产`)).toBe(true);
        });
        buttonIn(document.querySelector('.rxdb-dialog-pane')!, '取消')!.click();
        await until(() => expect(document.querySelector('.rxdb-dialog-pane')).toBeNull());
        // 新增：关联选择器的候选来自该库，保存落进该库
        buttonIn(root, '+ 新增')!.click();
        const pane = await until(() => {
          const element = document.querySelector<HTMLElement>('.rxdb-dialog-pane');
          expect(element).not.toBeNull();
          return element!;
        });
        const name = `${place}-新增-${round}`;
        const input = group(pane, '名称').querySelector('input')!;
        input.value = name;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.dispatchEvent(new Event('blur'));
        // 关联选择器是下拉（`[role=combobox]`），候选在它 aria-controls 指向的列表里
        const trigger = group(pane, '分类').querySelector<HTMLElement>('[role=combobox]')!;
        trigger.click();
        await nextTick();
        const options = await until(() => {
          const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
          const items = [...(list?.querySelectorAll<HTMLElement>('[role=option]') ?? [])];
          expect(items.map(item => item.textContent?.trim())).toContain(`${place}-分类`);
          return items;
        });
        expect(options.map(item => item.textContent?.trim()).filter(text => text?.endsWith('-分类'))).toEqual([
          `${place}-分类`
        ]);
        options.find(item => item.textContent?.trim() === `${place}-分类`)!.click();
        await nextTick();
        buttonIn(pane, '保存', true)!.click();
        await until(() => expect(document.querySelector('.rxdb-dialog-pane')).toBeNull());
        saved[place].push(name);
        expect(await rows(database, 'Asset', 'name')).toEqual([`${place}-资产`, ...saved[place]].sort());
        if (place !== 'local')
          expect(await rows(local, 'Asset', 'name')).toEqual(['local-资产', ...saved.local].sort());
      }
    } finally {
      app.unmount();
      root.remove();
    }
    const visits = Array.from({ length: ROUNDS }, (_, round) => order[round % order.length]).filter(
      place => place !== 'local'
    ).length;
    expect(opened).toHaveLength(Object.keys(spaces).length + visits);
  }, 600_000);
  it('补充观测（ADMIN-US-233）：编辑对话框开着时授权快照失去 edit，对话框保留到保存时被拒还是直接关闭', async () => {
    const team = await openSpace('a');
    const { grants } = opened.at(-1)!;
    const before = await rows(team.rxdb, 'Asset', 'name');
    const root = document.body.appendChild(document.createElement('div'));
    const app = createApp(
      defineComponent({
        setup() {
          provideRxDB(team.rxdb);
          provideI18n(createWorkbenchI18n());
          return () => h('div', { style: 'height: 32rem' }, [h(EntityList, { namespace: 'assets', name: 'Asset' })]);
        }
      })
    );
    app.mount(root);
    const refresh = () => undefined;
    const done = () => {
      app.unmount();
      root.remove();
    };
    await until(() => {
      refresh();
      expect(getListTablesIn(root)[0]?.records.length).toBeGreaterThan(0);
    });
    buttonIn(root, '+ 新增')!.click();
    const pane = await until(() => {
      refresh();
      const element = document.querySelector<HTMLElement>('.rxdb-dialog-pane');
      expect(element).not.toBeNull();
      return element!;
    });
    const input = await until(() => group(pane, '名称').querySelector('input')!);
    input.value = '降权后保存';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    grants.set(['read']);
    await team.refreshGrants();
    await new Promise(resolve => setTimeout(resolve, 500));
    refresh();
    const kept = document.querySelector('.rxdb-dialog-pane') !== null;
    let saveOutcome = 'dialog-closed';
    if (kept) {
      const save = buttonIn(document.querySelector('.rxdb-dialog-pane')!, '保存', true);
      if (!save) saveOutcome = 'save-hidden';
      else {
        save.click();
        await new Promise(resolve => setTimeout(resolve, 1000));
        refresh();
        saveOutcome =
          document.querySelector('.rxdb-dialog-pane') ? 'save-rejected-dialog-open' : 'dialog-closed-after-save';
      }
    }
    console.info(`ADMIN-US-233 observation (vue): ${JSON.stringify({ dialogKeptAfterRevoke: kept, saveOutcome })}`);
    // 不论哪种呈现，降权之后都不能写进库
    expect(await rows(team.rxdb, 'Asset', 'name')).toEqual(before);
    done();
    await team.close();
  }, 120_000);
});
