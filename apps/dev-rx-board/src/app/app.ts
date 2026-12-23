import type { BoardShellOptions } from '@aiao/rx-plugin-board';
import { BoardShellComponent } from '@aiao/rx-plugin-board-angular';
import { seedReleaseBoardDataset } from '@aiao/rx-plugin-board/testing';
import { Component, signal } from '@angular/core';

import { prepareBoardInitialState } from './board-initial-state';
import { connectBoardDevTools, createBoardAiaoRx } from './board-rx';

/**
 * 看板 demo 壳（US-540 / US-537）：启动选择、工具栏（重置为演示数据 / 从备份恢复）与恢复编排
 * 全部来自绑定包的 `<board-shell>`（编排在核心包 `BoardShellController`，三端宿主共用同一份）；
 * 本应用只给出 sqlite-wasm 主线程 `vfs: 'idb'` 的实例工厂、演示数据与 DevTools 连接。
 */
@Component({
  selector: 'app-root',
  standalone: true,
  imports: [BoardShellComponent],
  template: `
    @if (ready()) {
      <board-shell [options]="options" />
    } @else if (failure()) {
      <p data-testid="initial-state-error" role="alert">{{ failure() }}</p>
    }
  `
})
export class App {
  /** 初态准备好之后才挂外壳（正式构建立即就绪，见 `board-initial-state.ts`） */
  protected readonly ready = signal(false);
  protected readonly failure = signal<string | null>(null);

  protected readonly options: BoardShellOptions = {
    createAiaoRx: createBoardAiaoRx,
    adapterName: 'sqlite-wasm',
    seed: seedReleaseBoardDataset,
    onAiaoRxActivated: connectBoardDevTools
  };

  constructor() {
    prepareBoardInitialState().then(
      () => this.ready.set(true),
      (error: unknown) => this.failure.set(error instanceof Error ? error.message : String(error))
    );
  }
}
