/**
 * @fileoverview 插件装配契约
 *
 * 只测 `install()` 在宿主上接了哪几根线、断连时是否都拆干净。各子系统自身的行为
 * 有各自的用例，这里不重复——本文件关心的是**接线**，装错了的症状是「功能全在、
 * 就是没人调它」，那种毛病从子系统的用例里一条都看不出来。
 *
 * US-025 阶段 D 之后本插件只剩两根线：`versionManager` 槽位与待推数绑定。
 * 「重算待拉数」那一跳随 `refreshPullableCount` 去了 `@aiao/rx-plugin-sync`，
 * 对应的两条用例在那个包的同名文件里。
 */

import { AiaoRx, SyncType } from '@aiao/rx';
import type { Observable } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { VersionManager } from '../VersionManager.js';
import { aiaoRxPluginHistory } from '../plugin.js';
import { createMockAdapter } from './fixtures/test-db-setup.js';

// `beforeInit` 这个钩子是为了在**装配之前**拿到 `syncState`：枢纽在 AiaoRx 构造器里就造好了，
// 而 scoped 插件的 `install()` 在 `init()` 里跑。晚一步打桩就只能看见绑定的结果，看不见调用。
const createDB = (beforeInit?: (rx: AiaoRx) => void): AiaoRx => {
  const rx = new AiaoRx({
    dbName: `plugin-spec-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    entities: [],
    sync: { local: { adapter: 'sqlite' }, type: SyncType.None }
  });
  const adapter = createMockAdapter(rx);
  rx.adapter('sqlite', () => adapter);
  rx.use(aiaoRxPluginHistory);
  beforeInit?.(rx);
  rx.init();
  return rx;
};

describe('aiaoRxPluginHistory 装配', () => {
  it('装上插件才有 versionManager 槽位', () => {
    const rx = createDB();

    expect(rx.versionManager).toBeInstanceOf(VersionManager);
  });

  // 绑的必须是 `init()` **之后**那一份流：`VersionManager.init()` 会重建 `HistoryManager`，
  // 绑到旧实例上的症状是界面待推数永远停在 0，而两边各自的用例都照样绿。
  it('把 versionManager 的待推数流绑到 syncState 上，断连时解绑', async () => {
    let bound: Observable<number> | undefined;
    const unbind = vi.fn<() => void>();
    const rx = createDB(db => {
      vi.spyOn(db.syncState, 'bindPushableCount').mockImplementation((source$: Observable<number>) => {
        bound = source$;
        return unbind;
      });
    });

    expect(bound).toBe(rx.versionManager.pushableCount$);
    expect(unbind).not.toHaveBeenCalled();

    await rx.disconnectAll();

    expect(unbind).toHaveBeenCalledOnce();
  });

  // 拆线不干净的症状是断连之后槽位还在，指着一个已 `destroy()` 的管理器：
  // 它的事件总线、订阅都拆了，再调只会抛在一条没人接的异步路径里。
  it('断连之后槽位连同管理器一起撤掉', async () => {
    const rx = createDB();
    const versionManager = rx.versionManager;
    const destroy = vi.spyOn(versionManager, 'destroy');

    await rx.disconnectAll();

    expect(destroy).toHaveBeenCalledOnce();
    expect(Reflect.has(rx, 'versionManager')).toBe(false);
  });

  // `destroy()` 才是把订阅与监听摘下来的那一步。它跑之前槽位就没了的话，正卡在 await
  // 中途的历史流恢复执行时读到的是 `undefined`，一次正常断开于是伪装成 TypeError
  // 落进 `errors$` —— 拆卸顺序错了，两端的用例却都照样绿。
  it('管理器 destroy() 期间槽位还在 —— 撤销序是获取序的逆序', async () => {
    const rx = createDB();
    const versionManager = rx.versionManager;
    let slotVisibleDuringDestroy: boolean | undefined;
    vi.spyOn(versionManager, 'destroy').mockImplementation(() => {
      slotVisibleDuringDestroy = Reflect.has(rx, 'versionManager');
    });

    await rx.disconnectAll();

    expect(slotVisibleDuringDestroy).toBe(true);
  });
});
