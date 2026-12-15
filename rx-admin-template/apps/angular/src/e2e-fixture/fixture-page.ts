import { Component } from '@angular/core';

/**
 * 用例构建里登记进工作台的自定义页面（ADMIN-US-242 AC#6 的夹具）：只给全栈用例确认页面已打开。
 * 与 React、Vue 的夹具页面内容相同（`data-testid="e2e-fixture-page"`）。
 */
@Component({
  selector: 'app-e2e-fixture-page',
  template: `<div class="page-host p-8" data-testid="e2e-fixture-page">E2E fixture page</div>`
})
export default class E2EFixturePage {}
