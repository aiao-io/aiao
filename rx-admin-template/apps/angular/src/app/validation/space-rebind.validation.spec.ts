/**
 * ADMIN-US-226 V1（Angular）：真实的 `EntityListComponent` 挂在路由子树里，换绑到空间库；实体类可反复克隆。
 *
 * 与 React、Vue 同名同断言（见各端的 `validation/space-rebind.validation.spec`）。本机库按工作台的配置建（库名、身份、审计用户、
 * 实体与只存本地；活动索引与全文搜索两个插件只支持 SQLite 方言，Node 里的 PGlite 装不上，换绑与它们无关，这里不装），
 * 两个空间库按 `teamDatabaseOptions()` 建（协作包的 PGlite 团队库工厂）并经协作包的 `openTeamDatabase()` 打开，都落在
 * 临时目录，空间库关闭后重开读到同一份数据。空间路由的布局组件进入时打开空间库，子树经组件级 providers 重新提供 `AiaoRx` 与
 * `Dialog`（详情对话框的注入器以 `Dialog` 服务所在的注入器为父），离开或换空间时关闭空间库（`destroy()`）。
 *
 * 只是验证原型：不接进应用的路由，结论写进 `requirements/plans/sync-workbench-validation-verification.md`。
 */
import {
  AiaoRx,
  getAiaoRxIdentityDatabaseName,
  getEntityMetadata,
  SyncType,
  type AiaoRxIdentity,
  type EntityType
} from '@aiao/rx';
import { provideI18n } from '@aiao/rx-i18n-angular';
import { EntityListComponent } from '@aiao/rx-model-angular';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Dialog } from '@angular/cdk/dialog';
import {
  Component,
  DestroyRef,
  inject,
  input,
  provideZonelessChangeDetection,
  signal,
  type OnInit
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { TeamScope } from '@rx-admin-template/collaboration';
import {
  AiaoRxAdapterPGlite,
  grantsSession,
  openTeamDatabase,
  pgliteTeamFactory,
  type TeamDatabase
} from '@rx-admin-template/collaboration/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstValueFrom, map } from 'rxjs';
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
const identity: AiaoRxIdentity = { scope: 'https://team.test', subject: USER };
const spaces: Record<string, TeamScope> = {
  a: { userId: USER, teamId: 'team-a', appId: 'assets' },
  b: { userId: USER, teamId: 'team-b', appId: 'assets' }
};

let directory = '';
let local: AiaoRx;
let teamFactory: ReturnType<typeof pgliteTeamFactory>;
/** 每次进入空间打开的空间库，按打开顺序。 */
const opened: { space: string; team: TeamDatabase; grants: ReturnType<typeof grantsSession> }[] = [];

/** 本机库：工作台的配置去掉只支持 SQLite 的活动索引与全文搜索插件（见文件头）。 */
function workbenchDatabase(): AiaoRx {
  const database = new AiaoRx({
    dbName: getAiaoRxIdentityDatabaseName('v1-workbench', identity),
    identity,
    context: { userId: ANONYMOUS_LOCAL_USER_ID },
    entities: [...ENTITIES],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  return database
    .use(aiaoRxPluginHistory)
    .adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { dataDir: join(directory, 'workbench') }));
}

/** 打开一个空间库：`teamDatabaseOptions()` 的工厂 + 协作包的打开例程，授权来源是给出 read 与 edit 的桩会话。 */
async function openSpace(space: string): Promise<TeamDatabase> {
  const scope = spaces[space];
  const grants = grantsSession(scope, ['read', 'edit']);
  const team = await openTeamDatabase(teamFactory, scope, identity, grants.session);
  opened.push({ space, team, grants });
  return team;
}

/** 实体页：真实的实体列表，库取最近的注入器里的 `AiaoRx`。 */
@Component({
  selector: 'app-v1-entity-page',
  imports: [EntityListComponent],
  template: `<div data-testid="entity-page" style="height: 32rem">
    <rx-entity-list [name]="entity()" [namespace]="'assets'" />
  </div>`
})
class EntityPage {
  readonly entity = toSignal(inject(ActivatedRoute).paramMap.pipe(map(params => params.get('entity')!)), {
    requireSync: true
  });
}

/** 空间子树：组件级 providers 重新提供 `AiaoRx`（这个空间库）与 `Dialog`；每换一个空间整棵子树重建。 */
@Component({
  selector: 'app-v1-space-scope',
  imports: [RouterOutlet],
  providers: [{ provide: AiaoRx, useFactory: () => inject(SpaceLayout).team()!.rx }, Dialog],
  template: '<router-outlet />'
})
class SpaceScope {
  readonly team = input.required<TeamDatabase>();
}

/** 空间路由的布局：进入或换空间时打开空间库，离开或换空间时关闭上一个。 */
@Component({
  selector: 'app-v1-space-layout',
  imports: [SpaceScope],
  template: `@if (team(); as current) {
      @for (item of [current]; track item.scope.teamId) {
        <app-v1-space-scope [team]="item" />
      }
    } @else {
      <p data-testid="space-loading"></p>
    }`
})
class SpaceLayout implements OnInit {
  readonly #route = inject(ActivatedRoute);
  readonly #destroy = inject(DestroyRef);
  #generation = 0;
  readonly team = signal<TeamDatabase | null>(null);

  ngOnInit(): void {
    const subscription = this.#route.paramMap.subscribe(params => void this.#enter(params.get('space')!));
    this.#destroy.onDestroy(() => {
      subscription.unsubscribe();
      this.#generation++;
      void this.team()?.close();
    });
  }

  async #enter(space: string): Promise<void> {
    const generation = ++this.#generation;
    const previous = this.team();
    this.team.set(null);
    await previous?.close();
    const team = await openSpace(space);
    if (generation === this.#generation) this.team.set(team);
    else await team.close();
  }
}

/** 一处位置：本机数据或某个空间。 */
type Place = 'local' | 'a' | 'b';
const placePath = (place: Place, entity = 'Asset') =>
  place === 'local' ? `/local/${entity}` : `/s/${place}/${entity}`;

/** 某处的库：本机库，或这个空间当前打开着的空间库。 */
function databaseOf(place: Place): AiaoRx {
  if (place === 'local') return local;
  const team = [...opened].reverse().find(item => item.space === place);
  if (!team) throw new Error(`space ${place} not opened`);
  return team.team.rx;
}

/** 库里注册的某个实体类（克隆的类名与原类不同，按元数据里的实体名找）。 */
function entityOf(database: AiaoRx, entity: string): EntityType {
  const type = database.config.entities.find(item => getEntityMetadata(item).name === entity);
  if (!type) throw new Error(`entity ${entity} not registered`);
  return type;
}

/** 库里某个实体全部记录的指定字段（按值排序），经该库自己的实体类读取。 */
async function rows(database: AiaoRx, entity: string, field: string): Promise<string[]> {
  const repository = database.entityManager.getRepository(entityOf(database, entity));
  const all = await firstValueFrom(repository.find({ where: { combinator: 'and', rules: [] } }));
  return all.map(record => String((record as unknown as Record<string, unknown>)[field])).sort();
}

/** 在库里写一条分类与一条资产作为种子（每处各不相同，便于辨认读到的是哪个库）。 */
async function seed(database: AiaoRx, label: string): Promise<void> {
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

/** Angular 的对话框经 CDK 浮层渲染：对话框面板是 `.cdk-overlay-pane`（React、Vue 是 `.rx-dialog-pane`）。 */

/** 找一个文本包含 `text` 的按钮。 */
const buttonIn = (root: ParentNode, text: string, exact = false) =>
  [...root.querySelectorAll('button')].find(button =>
    exact ? button.textContent?.trim() === text : button.textContent?.includes(text)
  );

/** 对话框里按字段显示名定位的分组：`<fieldset>`（隐式 group 角色，名称取 `<legend>`）或显式 `role="group"`；必填的名称带「 *」。 */
function group(pane: HTMLElement, label: string): HTMLElement {
  const found = [...pane.querySelectorAll<HTMLElement>('fieldset, [role="group"]')].find(element => {
    const name = element.querySelector(':scope > legend')?.textContent ?? element.getAttribute('aria-label') ?? '';
    return new RegExp(`^${label}( \\*)?$`).test(name.replace(/\s+/g, ' ').trim());
  });
  if (!found) throw new Error(`group ${label} not found`);
  return found;
}

describe('ADMIN-US-226 V1（Angular）：实体列表在路由子树里换绑到空间库', () => {
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'admin-v1-angular-'));
    teamFactory = pgliteTeamFactory(ENTITIES, directory);
    local = workbenchDatabase();
    await local.connect('pglite');
    await seed(local, 'local');
    for (const space of Object.keys(spaces)) {
      const team = await openSpace(space);
      await seed(team.rx, space);
      await team.close();
    }
  }, 120_000);

  afterAll(async () => {
    for (const { team } of opened) await team.close().catch(() => undefined);
    await local?.destroy();
    await rm(directory, { recursive: true, force: true });
  });

  it(`在本机数据与两个空间之间往返切换 ${ROUNDS} 次：每处的列表、详情、关联选择器与保存都读写该路由的库`, async () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideI18n(createWorkbenchI18n()),
        { provide: AiaoRx, useValue: local },
        provideRouter([
          { path: 'local/:entity', component: EntityPage },
          { path: 's/:space', component: SpaceLayout, children: [{ path: ':entity', component: EntityPage }] }
        ])
      ]
    });
    const harness = await RouterTestingHarness.create();
    const root = harness.fixture.nativeElement as HTMLElement;
    const order: Place[] = ['local', 'a', 'b'];
    const saved: Record<Place, string[]> = { local: [], a: [], b: [] };
    let previous: TeamDatabase | undefined;
    for (let round = 0; round < ROUNDS; round++) {
      const place = order[round % order.length];
      await harness.navigateByUrl(placePath(place));
      await until(() => {
        harness.fixture.detectChanges();
        expect(root.querySelector('[data-testid="space-loading"]')).toBeNull();
        expect(root.querySelector('rx-entity-list')).not.toBeNull();
      }, 30_000);
      const database = databaseOf(place);
      if (previous && previous.rx !== database) {
        await expect(previous.rx.connect('pglite')).rejects.toThrow(/destroyed/);
        previous = undefined;
      }
      if (place !== 'local') {
        const same = opened.filter(item => item.space === place);
        if (same.length > 1)
          expect(same.at(-1)!.team.rx.config.entities[0]).not.toBe(same.at(-2)!.team.rx.config.entities[0]);
        previous = same.at(-1)!.team;
      }
      const expected = [`${place}-资产`, ...saved[place]].sort();
      await until(() => {
        harness.fixture.detectChanges();
        const [table] = getListTablesIn(root);
        expect(table?.records.map(record => String(record['name'])).sort()).toEqual(expected);
      });
      // 详情对话框读到该库的记录
      const [table] = getListTablesIn(root);
      const viewColumn = table.columns.findIndex(column => column['field'] === 'actions');
      const first = table.records.findIndex(record => record['name'] === `${place}-资产`);
      table.emit('icon_click', { name: 'view-action', col: viewColumn, row: first + 1 });
      await until(() => {
        harness.fixture.detectChanges();
        const inputs = [...document.querySelectorAll<HTMLInputElement>('.cdk-overlay-pane input')];
        expect(inputs.some(input => input.value === `${place}-资产`)).toBe(true);
      });
      buttonIn(document.querySelector('.cdk-overlay-pane')!, '取消')!.click();
      await until(() => {
        harness.fixture.detectChanges();
        expect(document.querySelector('.cdk-overlay-pane')).toBeNull();
      });
      // 新增：关联选择器的候选来自该库，保存落进该库
      buttonIn(root, '+ 新增')!.click();
      const pane = await until(() => {
        harness.fixture.detectChanges();
        const element = document.querySelector<HTMLElement>('.cdk-overlay-pane');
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
      const options = await until(() => {
        harness.fixture.detectChanges();
        const list = document.getElementById(trigger.getAttribute('aria-controls') ?? '');
        const items = [...(list?.querySelectorAll<HTMLElement>('[role=option]') ?? [])];
        expect(items.map(item => item.textContent?.trim())).toContain(`${place}-分类`);
        return items;
      });
      expect(options.map(item => item.textContent?.trim()).filter(text => text?.endsWith('-分类'))).toEqual([
        `${place}-分类`
      ]);
      options.find(item => item.textContent?.trim() === `${place}-分类`)!.click();
      harness.fixture.detectChanges();
      buttonIn(pane, '保存', true)!.click();
      await until(() => {
        harness.fixture.detectChanges();
        expect(document.querySelector('.cdk-overlay-pane')).toBeNull();
      });
      saved[place].push(name);
      expect(await rows(database, 'Asset', 'name')).toEqual([`${place}-资产`, ...saved[place]].sort());
      if (place !== 'local') expect(await rows(local, 'Asset', 'name')).toEqual(['local-资产', ...saved.local].sort());
    }
    const visits = Array.from({ length: ROUNDS }, (_, round) => order[round % order.length]).filter(
      place => place !== 'local'
    ).length;
    expect(opened).toHaveLength(Object.keys(spaces).length + visits);
  }, 600_000);
  it('补充观测（ADMIN-US-233）：编辑对话框开着时授权快照失去 edit，对话框保留到保存时被拒还是直接关闭', async () => {
    const team = await openSpace('a');
    const { grants } = opened.at(-1)!;
    const before = await rows(team.rx, 'Asset', 'name');
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideI18n(createWorkbenchI18n()),
        { provide: AiaoRx, useValue: team.rx }
      ]
    });
    const fixture = TestBed.createComponent(EntityListComponent);
    fixture.componentRef.setInput('namespace', 'assets');
    fixture.componentRef.setInput('name', 'Asset');
    const root = fixture.nativeElement as HTMLElement;
    const refresh = () => fixture.detectChanges();
    const done = () => fixture.destroy();
    await until(() => {
      refresh();
      expect(getListTablesIn(root)[0]?.records.length).toBeGreaterThan(0);
    });
    buttonIn(root, '+ 新增')!.click();
    const pane = await until(() => {
      refresh();
      const element = document.querySelector<HTMLElement>('.cdk-overlay-pane');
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
    const kept = document.querySelector('.cdk-overlay-pane') !== null;
    let saveOutcome = 'dialog-closed';
    if (kept) {
      const save = buttonIn(document.querySelector('.cdk-overlay-pane')!, '保存', true);
      if (!save) saveOutcome = 'save-hidden';
      else {
        save.click();
        await new Promise(resolve => setTimeout(resolve, 1000));
        refresh();
        saveOutcome =
          document.querySelector('.cdk-overlay-pane') ? 'save-rejected-dialog-open' : 'dialog-closed-after-save';
      }
    }
    console.info(`ADMIN-US-233 observation (angular): ${JSON.stringify({ dialogKeptAfterRevoke: kept, saveOutcome })}`);
    // 不论哪种呈现，降权之后都不能写进库
    expect(await rows(team.rx, 'Asset', 'name')).toEqual(before);
    done();
    await team.close();
  }, 120_000);
});
