/**
 * 首次使用的说明（ADMIN-US-240）：首次保存、首次推送与首次拉取各一句话，解释「保存不等于推送」「推送之后谁能看到」「拉取带来的是
 * 已进入主干的修改」。此账号在此设备关闭过就不再出现。
 *
 * @remarks
 * 关闭过的说明记在 `localStorage`，按用户分键，值是说明标识的数组。不进工作台的本机库（与工作台的数据无关，不该随推送上云），不进
 * 服务端，也不用外壳偏好（前缀 `aiao.workbench` 是设备共用的，换账号后会看不到说明）。「第一次」的判定是「此账号在此设备没有关闭过」，
 * 不读历史；每次要显示之前现读一次，另一个标签页关闭过的说明本页之后也不再出现。触发点挂在同步工作台内核的状态变化上
 * （`sync-workbench.ts`），首次保存的说明在实体页上方的上下文区，首次推送与首次拉取的说明追加在同步组的结果提示里。
 */
import { button, element } from './elements.js';
import { tx } from './translate.js';

/** 三条说明的标识，与元素标识 `hint-<id>` 同名。 */
export const hintIds = ['first-save', 'first-push', 'first-pull'] as const;

/** 一条说明的标识，见 {@link hintIds}。 */
export type HintId = (typeof hintIds)[number];

/** 一条要显示的说明：标识与已翻译的一句话。 */
export interface SyncHint {
  readonly id: HintId;
  readonly message: string;
}

/** 首次推送之后的下一步：送审、请求合并或合并到主干（与主动作同名，按主干保护与合并权取）。 */
export type FirstPushNext = 'submit' | 'request-merge' | 'merge-to-main';

/** 存放关闭记录的存储（浏览器里是 `localStorage`）。 */
export type HintStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** 按用户分键：同一设备换账号各自独立。 */
const storageKey = (userId: string) => `aiao.collaboration.hints:${userId}`;

/**
 * 此账号在此设备关闭过的说明；读不懂的值当作没有关闭过。
 *
 * @param storage - 本机存储
 * @param userId - 账号
 * @returns 关闭过的说明标识
 */
export function dismissedHints(storage: HintStorage, userId: string): ReadonlySet<HintId> {
  const known = new Set<string>(hintIds);
  try {
    const value: unknown = JSON.parse(storage.getItem(storageKey(userId)) ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((id): id is HintId => known.has(id)) : []);
  } catch {
    return new Set();
  }
}

/**
 * 记下此账号在此设备关闭了一条说明。
 *
 * @param storage - 本机存储
 * @param userId - 账号
 * @param id - 说明标识
 */
export function dismissHint(storage: HintStorage, userId: string, id: HintId): void {
  const dismissed = new Set(dismissedHints(storage, userId)).add(id);
  storage.setItem(storageKey(userId), JSON.stringify([...dismissed]));
}

/**
 * 首次保存的说明：修改已保存在此设备的一条分支上，推送之前只有我能看到。
 *
 * @returns 说明
 */
export function firstSaveHint(): SyncHint {
  return {
    id: 'first-save',
    message: tx('修改已保存在此设备的一条分支上（分支芯片显示它的名字），推送之前只有你能看到')
  };
}

/** 首次推送说明的后半句，按下一步取。 */
const pushNext: Readonly<Record<FirstPushNext, string>> = {
  submit: '已推送到云端的同一条分支，工作台的成员现在可以看到；送审并合并进主干后才成为正式数据',
  'request-merge':
    '已推送到云端的同一条分支，工作台的成员现在可以看到；请求合并、由有合并权的成员合并进主干后才成为正式数据',
  'merge-to-main': '已推送到云端的同一条分支，工作台的成员现在可以看到；合并到主干后才成为正式数据'
};

/**
 * 首次推送的说明：已推送到云端的同一条分支、成员现在可以看到，以及成为正式数据还差哪一步。
 *
 * @param next - 下一步：需要审核时送审；无需审核时没有合并权的请求合并，有合并权的合并到主干
 * @returns 说明
 */
export function firstPushHint(next: FirstPushNext): SyncHint {
  return { id: 'first-push', message: tx(pushNext[next]) };
}

/**
 * 首次拉取的说明：这些是已进入主干的修改，拉取不会覆盖我未推送的修改。
 *
 * @returns 说明
 */
export function firstPullHint(): SyncHint {
  return { id: 'first-pull', message: tx('这些是已进入主干的修改，拉取不会覆盖你未推送的修改') };
}

/**
 * 说明的元素（标识 `hint-<id>`）：一句话与「知道了」（标识 `hint-dismiss`）。不调用 `focus()`、不用对话框；播报由所在的活动区域负责
 * （首次保存的说明自带 `role="status"`，另两条在结果提示里）。
 *
 * @param hint - 说明
 * @param dismiss - 点「知道了」
 * @returns 元素
 */
export function hintNode(hint: SyncHint, dismiss: () => void): HTMLElement {
  const node = element('div', '', 'flex items-start gap-2');
  node.dataset['testid'] = `hint-${hint.id}`;
  node.append(element('span', hint.message, 'min-w-0 flex-1', true));
  const close = button('知道了', dismiss, false, { tone: 'ghost', size: 'xs' });
  close.dataset['testid'] = 'hint-dismiss';
  node.append(close);
  return node;
}

/** 首次保存的说明所在的区域，见 {@link hintSlot}。 */
export interface HintSlot {
  /** 常驻的区域元素（`role="status"`，没有说明时为空） */
  readonly node: HTMLElement;
  /**
   * 显示一条说明或清空；与上次是同一条时什么都不做
   *
   * @param hint - 说明；为 null 时清空
   * @param dismiss - 点「知道了」
   */
  show(hint: SyncHint | null, dismiss: (id: HintId) => void): void;
}

/**
 * 首次保存的说明所在的区域（ADMIN-US-240）：挂在实体页上方的上下文区、紧挨上下文条。区域常驻、带 `role="status"`，说明换了才重绘，
 * 重绘之间元素不变：读屏只读出一次，Tab 到「知道了」之后页面别处的重绘不会让焦点丢失。
 *
 * @returns 区域
 */
export function hintSlot(): HintSlot {
  const node = element('div', '', 'empty:hidden');
  node.setAttribute('role', 'status');
  node.dataset['testid'] = 'hint-slot';
  let shown: SyncHint | null = null;
  return {
    node,
    show(hint, dismiss) {
      if (hint === shown) return;
      shown = hint;
      if (!hint) {
        node.replaceChildren();
        return;
      }
      const box = hintNode(hint, () => dismiss(hint.id));
      box.className = 'alert alert-info alert-soft text-base-content flex items-start gap-2 text-sm';
      node.replaceChildren(box);
    }
  };
}
