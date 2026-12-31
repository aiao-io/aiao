import { assertSyncGroupContract, installSyncGroupFixture, resetSyncWorkbenches } from '@aiao/rx-collaboration/testing';
import { I18N } from '@aiao/rx-i18n-vue';
import { mount, type VueWrapper } from '@vue/test-utils';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createWorkbenchI18n } from '../../i18n/workbench-i18n';
import SyncGroupExample from './sync-group-example.vue';

/**
 * 视口宽度替身：在任何模块求值之前换掉 `window.matchMedia`，按当前宽度回答 `max-width` 查询并在匹配变化时通知。
 * 外壳的移动端判定（`workbenchShell.isMobile`，`max-width: 768px`）读它，紧凑形态随它进出。
 */
const viewport = vi.hoisted(() => {
  type Listener = (event: { matches: boolean }) => void;
  const lists = new Set<{ readonly query: string; readonly listeners: Set<Listener> }>();
  let width = 1280;
  const matches = (query: string): boolean => {
    const limit = /\(max-width:\s*([\d.]+)px\)/.exec(query);
    return limit ? width <= Number(limit[1]) : false;
  };
  window.matchMedia = (query: string) => {
    const entry = { query, listeners: new Set<Listener>() };
    lists.add(entry);
    const list = {
      media: query,
      get matches() {
        return matches(query);
      },
      addEventListener: (_type: 'change', listener: Listener) => void entry.listeners.add(listener),
      removeEventListener: (_type: 'change', listener: Listener) => void entry.listeners.delete(listener)
    };
    return list as unknown as MediaQueryList;
  };
  return {
    resize(next: number): void {
      const before = new Map([...lists].map(entry => [entry, matches(entry.query)]));
      width = next;
      for (const [entry, was] of before) {
        const now = matches(entry.query);
        if (now !== was) for (const listener of [...entry.listeners]) listener({ matches: now });
      }
    }
  };
});

/** AC#3 的视口宽：1280 像素为常规形态，760 像素（外壳的移动端判定）为紧凑形态。 */
const widths = { regular: 1280, compact: 760 } as const;

/** 应用的 `src/` 目录（本文件 → examples → shell → app → src）。 */
const srcRoot = resolve(import.meta.dirname, '../../..');

/** 示例自身与本单测（相对 `src/`）。 */
const ownFiles = new Set([
  'app/shell/examples/sync-group-example.vue',
  'app/shell/examples/sync-group-example.spec.ts'
]);

describe('Vue 同步组替换示例（ADMIN-US-227 AC#6）', () => {
  const runtimes: ReturnType<typeof createWorkbenchI18n>[] = [];
  const wrappers: VueWrapper[] = [];

  /** 装好 i18n，渲染示例并挂进文档（原因文本经 `getElementById` 查找，焦点要在文档里）；返回容器。 */
  function renderExample(): HTMLElement {
    const runtime = createWorkbenchI18n();
    runtimes.push(runtime);
    const host = document.createElement('div');
    document.body.append(host);
    wrappers.push(
      mount(SyncGroupExample, { attachTo: host, global: { plugins: [app => app.provide(I18N, runtime)] } })
    );
    return host;
  }

  afterEach(() => {
    for (const wrapper of wrappers.splice(0)) wrapper.unmount();
    document.body.replaceChildren();
    resetSyncWorkbenches();
    viewport.resize(widths.regular);
    for (const runtime of runtimes.splice(0)) runtime.destroy();
  });

  it('通过 testid 契约用例的六组断言：标识与属性、判定顺序、停用标记与原因、轮次、紧凑形态、键盘可达', async () => {
    const fixture = installSyncGroupFixture();
    const host = renderExample();
    await assertSyncGroupContract({
      host,
      fixture,
      settle: () => nextTick(),
      setCompact: compact => viewport.resize(compact ? widths.compact : widths.regular)
    });
  });

  it('三种视口宽下同步组里都只有一个同步按钮；760 像素时只显示图标与徽标 3，可访问名称带单位读出两个数（AC#3）', async () => {
    installSyncGroupFixture();
    const host = renderExample();
    for (const width of [1280, 1000, 760]) {
      viewport.resize(width);
      await nextTick();
      expect(host.querySelectorAll('[data-testid="sync-action"]')).toHaveLength(1);
    }
    const button = host.querySelector<HTMLElement>('[data-testid="sync-action"]')!;
    expect(button.getAttribute('aria-label')).toBe('推送：待推送 3 条记录，待拉取尚未检查');
    expect(button.textContent?.replace(/\s+/g, '')).toBe('↑3');
  });

  it('待推送与待拉取都有时，可访问名称以看得见的「拉取 ↓2 ↑3」开头，再带单位读出两个数；只有待拉取时先读要拉取的数', async () => {
    const fixture = installSyncGroupFixture();
    const host = renderExample();
    const name = () => host.querySelector('[data-testid="sync-action"]')?.getAttribute('aria-label');
    fixture.set({ pullable: 2, pushable: 3 });
    await nextTick();
    expect(name()).toBe('拉取 ↓2 ↑3：待拉取 2 个版本，待推送 3 条记录');
    fixture.set({ pullable: 2, pushable: 0 });
    await nextTick();
    expect(name()).toBe('拉取：待拉取 2 个版本，待推送 0 条记录');
  });

  it('示例不被任何路由或根组件引用：src 下除示例自身与本单测外没有文件提到它', () => {
    const referrers = readdirSync(srcRoot, { recursive: true, encoding: 'utf8' })
      .map(path => path.split(sep).join('/'))
      .filter(path => /\.(?:[cm]?[jt]sx?|vue|html)$/.test(path) && !ownFiles.has(path))
      .filter(path => readFileSync(join(srcRoot, path), 'utf8').includes('sync-group-example'));
    expect(referrers).toEqual([]);
  });
});
