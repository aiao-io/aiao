import { Subscription, type Unsubscribable } from 'rxjs';
import type { ModelI18n } from './i18n.js';
import { subscribeWeakly } from './weak-subscription.js';

/**
 * 订阅翻译运行时的语言 / 目录变化，供控制器在变化后重建已生成的文案。
 * @remarks 运行时的 `changes$` 与应用同寿命，订阅只弱引用 `owner`（见 {@link subscribeWeakly}）：
 * `refresh` 不得捕获 `owner` 而只用参数；`owner` 被回收后在下一次通知时自行退订，登记表也会在回收时退订。
 * @param i18n - 翻译运行时；缺省或没有 `changes$` 时不订阅。
 * @param owner - 持有订阅的控制器。
 * @param refresh - 语言或目录变化后的回调，参数是仍存活的 `owner`。
 * @returns 取消订阅句柄；没有订阅时是空订阅。
 */
export function onModelI18nChange<T extends object>(
  i18n: ModelI18n | undefined,
  owner: T,
  refresh: (owner: T) => void
): Unsubscribable {
  const changes = i18n?.changes$;
  if (!changes) return Subscription.EMPTY;
  return subscribeWeakly(changes, owner, alive => refresh(alive));
}
