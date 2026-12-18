/**
 * 宿主不调用 `dispose()` 时控制器仍能被回收（US-403 AC#16）。
 *
 * React 绑定不调用终态的 `dispose()`（StrictMode 回放、`<Activity>` 与卸载无从区分），控制器靠组件回收。
 * 翻译运行时的 `changes$`、历史插件的计数流与应用同寿命，订阅一旦经闭包强引用控制器，
 * 每个卸载的组件都会留下一个回收不了的控制器。
 *
 * 用替身 `WeakRef` 的用例验不出这一点：回调闭包与引用了 `this` 的箭头函数同处一个作用域时，
 * V8 让它们共享同一个上下文，回调因此连带持有 `this`，`WeakRef` 本身照常工作。所以这里用真实 GC：
 * worker 以 `--expose-gc` 启动（见本包 `vite.config.mts` 的 `test.execArgv`）。
 */
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it } from 'vitest';
import {
  createEntityDetailController,
  createEntityFormController,
  createEntityListController,
  createQueryBuilderController,
  createQueryTableController,
  type FormFieldConfig
} from '../headless.js';

const fields: FormFieldConfig[] = [{ field: 'title', displayName: '标题', type: 'string' }];

const runtime = () => ({ t: (key: string) => key, changes$: new BehaviorSubject(0) });

const history = () => ({
  undoCount$: new BehaviorSubject(1),
  redoCount$: new BehaviorSubject(0),
  undoBarrier$: new BehaviorSubject(null),
  redoBarrier$: new BehaviorSubject(null),
  undo: async () => undefined,
  redo: async () => undefined
});

/** 在独立的函数帧里建控制器并订阅，返回只剩弱引用的句柄。 */
const abandon = (create: () => { subscribe(listener: () => void): unknown }): WeakRef<object> => {
  const controller = create();
  controller.subscribe(() => undefined);
  return new WeakRef(controller);
};

/** 反复触发 GC 直到对象被回收；最终仍存活即说明有强引用链。 */
const collected = async (ref: WeakRef<object>): Promise<boolean> => {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) throw new Error('this spec needs --expose-gc; check test.execArgv in packages/rx-model/vite.config.mts');
  for (let attempt = 0; attempt < 10 && ref.deref(); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10));
    gc();
  }
  return ref.deref() === undefined;
};

describe('宿主不调用 dispose 时控制器可被回收', () => {
  it('表单：翻译运行时的 changes$ 不持有控制器', async () => {
    const i18n = runtime();
    const ref = abandon(() => createEntityFormController({ fields, mode: 'create', i18n }));
    expect(await collected(ref)).toBe(true);
    i18n.changes$.next(1);
    expect(i18n.changes$.observed).toBe(false);
  });

  it('查询构建器：翻译运行时的 changes$ 不持有控制器', async () => {
    const i18n = runtime();
    const ref = abandon(() => createQueryBuilderController({ i18n }));
    expect(await collected(ref)).toBe(true);
    i18n.changes$.next(1);
    expect(i18n.changes$.observed).toBe(false);
  });

  it('详情：内嵌表单的翻译订阅不持有详情控制器', async () => {
    const i18n = runtime();
    const ref = abandon(() => createEntityDetailController({ fields, data: { title: 'a' }, mode: 'edit', i18n }));
    expect(await collected(ref)).toBe(true);
  });

  it.each([
    ['列表', createEntityListController],
    ['查询表格', createQueryTableController]
  ])('%s：历史来源的计数流不持有控制器', async (_name, create) => {
    const source = history();
    const ref = abandon(() => create({ history: source }));
    expect(await collected(ref)).toBe(true);
    source.undoCount$.next(2);
    expect(source.undoCount$.observed).toBe(false);
  });
});
