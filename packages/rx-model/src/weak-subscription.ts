import { Subscription, type Unsubscribable } from 'rxjs';

/** 可订阅的值来源；RxJS 的 `Observable` 满足。 */
export interface WeakSubscribable<V> {
  subscribe(next: (value: V) => void): Unsubscribable;
}

/** 目标被回收时退订；持有的只有订阅本身，不引用目标。 */
const abandoned = new FinalizationRegistry<Unsubscribable>(subscription => subscription.unsubscribe());

/**
 * 订阅与应用同寿命的来源，只弱引用接收方。
 *
 * @remarks 来源（翻译运行时的 `changes$`、历史插件的计数流）比控制器活得久，订阅若强引用控制器，
 * 从不 `dispose()` 的宿主（如 React 绑定：卸载后随组件回收）就永远回收不了它。所以这里只弱引用 `owner`，
 * `next` 不得捕获 `owner`，只用参数里传回的存活对象；`owner` 被回收后在下一次推送时自行退订，
 * 登记表也会在回收时退订。
 * @param source - 值来源。
 * @param owner - 持有订阅的对象。
 * @param next - 收到值时的回调，第一个参数是仍存活的 `owner`。
 * @returns 订阅句柄，`owner` 销毁时调用 `unsubscribe()`。
 */
export function subscribeWeakly<T extends object, V>(
  source: WeakSubscribable<V>,
  owner: T,
  next: (owner: T, value: V) => void
): Subscription {
  const ref = new WeakRef(owner);
  // 先建容器再 add：BehaviorSubject 订阅即回放，回调可能在订阅返回前就运行
  const subscription = new Subscription();
  subscription.add(
    source.subscribe(value => {
      const alive = ref.deref();
      if (alive) next(alive, value);
      else subscription.unsubscribe();
    })
  );
  abandoned.register(owner, subscription);
  return subscription;
}
