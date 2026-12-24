// @vitest-environment node
import { AiaoRx, PropertyType, SyncType } from '@aiao/rx';
import type { EntityListDataSource } from '@aiao/rx-model';
import {
  ChangeDetectionStrategy,
  Component,
  ErrorHandler,
  inject,
  PendingTasks,
  provideZonelessChangeDetection,
  signal
} from '@angular/core';
import { bootstrapApplication, type BootstrapContext } from '@angular/platform-browser';
import { provideServerRendering, renderApplication } from '@angular/platform-server';
import { describe, expect, it, vi } from 'vitest';
import { EntityListComponent } from '../../entity-list/entity-list.component';

vi.mock('@visactor/vtable', () => import('../testing/fake-vtable'));
vi.mock('@visactor/vtable-editors', () => import('../testing/fake-vtable-editors'));

/** 首页在服务端渲染期间到达的宿主：先有「加载更多」，取到后没有下一页。 */
@Component({
  selector: 'app-root',
  imports: [EntityListComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<rx-entity-list [dataSource]="source()" [undoEnabled]="false" name="User" namespace="console" />`
})
class HostComponent {
  readonly #tasks = inject(PendingTasks);
  readonly source = signal<EntityListDataSource>({
    displayName: '用户',
    fields: [{ name: 'email', displayName: '邮箱', type: PropertyType.string }],
    records: [],
    loading: true,
    remote: { hasMore: true, loadingMore: false, load: () => this.#fetch(), loadMore: () => undefined }
  });

  #fetch(): void {
    const done = this.#tasks.add();
    setTimeout(() => {
      this.source.update(source => ({
        ...source,
        loading: false,
        records: [{ id: 'a', email: 'a@x' }],
        remote: { ...source.remote!, hasMore: false }
      }));
      done();
    }, 20);
  }
}

describe('EntityList 服务端渲染（US-551）', () => {
  it('「加载更多」在服务端渲染期间移除时不读浏览器的 document，照常输出结果', async () => {
    const rx = new AiaoRx({
      dbName: 'detached',
      entities: [],
      sync: { type: SyncType.None, local: { adapter: 'none' } }
    });
    const handleError = vi.fn();
    const bootstrap = (context: BootstrapContext) =>
      bootstrapApplication(
        HostComponent,
        {
          providers: [
            provideZonelessChangeDetection(),
            provideServerRendering(),
            { provide: AiaoRx, useValue: rx },
            { provide: ErrorHandler, useValue: { handleError } }
          ]
        },
        context
      );
    const html = await renderApplication(bootstrap, { document: '<app-root></app-root>', url: '/' });
    expect(handleError.mock.calls).toEqual([]);
    expect(html).toContain('共 1 条');
    expect(html).not.toContain('entity-list-load-more');
  });
});
