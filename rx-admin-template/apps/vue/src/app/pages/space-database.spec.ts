import { AiaoRx, SyncType } from '@aiao/rx';
import { useAiaoRx } from '@aiao/rx-vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, type App } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import SpaceDatabase from './space-database.vue';

vi.mock('@aiao/rx-i18n-vue', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

/** 出口里的探针：读出最近一层提供的库名。 */
const Probe = defineComponent(() => {
  const db = useAiaoRx();
  return () => h('p', { 'data-testid': 'entity-probe' }, db.config.dbName);
});

describe('工作台布局里实体页的出口（ADMIN-US-238）', () => {
  let database: AiaoRx;
  let app: App | undefined;
  let container: HTMLElement;
  beforeEach(() => {
    database = new AiaoRx({
      dbName: 'space-database-spec',
      entities: [],
      sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
    });
    container = document.body.appendChild(document.createElement('div'));
  });
  afterEach(async () => {
    app?.unmount();
    container.remove();
    await database.destroy();
  });

  async function mount(blocked: boolean) {
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:all(.*)*', component: Probe }] });
    await router.push('/entities/assets/Asset');
    app = createApp(() => h(SpaceDatabase, { database, blocked }));
    app.use(router);
    app.mount(container);
    await nextTick();
  }

  it('出口里的页面读写的是工作台库', async () => {
    await mount(false);
    expect(container.querySelector('[data-testid="entity-probe"]')?.textContent).toContain('space-database-spec');
    expect(container.querySelector('[data-testid="space-entity-blocked"]')).toBeNull();
    expect(container.querySelector('[inert]')).toBeNull();
  });

  it('有编辑权但还没打开分支：出口停用并提示先新建或打开分支', async () => {
    await mount(true);
    expect(container.querySelector('[data-testid="space-entity-blocked"]')?.textContent).toBe('space.entityBlocked');
    expect(container.querySelector('[data-testid="entity-probe"]')?.closest('[inert]')).not.toBeNull();
  });
});
