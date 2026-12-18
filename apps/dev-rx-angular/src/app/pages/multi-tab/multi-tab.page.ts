import { APP_BASE_HREF } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { installMultiTabHarness } from '../../rx/multi-tab-harness';

/**
 * 多标签页共用主检出位的 e2e 承载页（US-325）。
 *
 * @remarks
 * 不用应用自己的库：按 `?db=` 开一个只装历史与工作树插件的实例（sqlite-wasm 主线程 + IndexedDB），把测试 API 挂到
 * `window.__multiTab`。页面只显示连接状态，操作全部由 e2e 经测试 API 发起。
 */
@Component({
  selector: 'app-multi-tab-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p [attr.data-state]="$state()" data-testid="multi-tab-state">{{ $state() }}</p>`
})
export default class MultiTabPage {
  readonly $state = signal<'connecting' | 'ready' | 'failed'>('connecting');

  constructor() {
    const dbName = inject(ActivatedRoute).snapshot.queryParamMap.get('db') ?? 'multi-tab';
    installMultiTabHarness(inject(APP_BASE_HREF), dbName).ready.then(
      () => this.$state.set('ready'),
      () => this.$state.set('failed')
    );
  }
}
