/**
 * 需要处理的条目（ADMIN-US-227 定义最小形状与存储，ADMIN-US-232 扩展）：只有本机知道的事实（分叉等）按 用户 × 工作台 记在本机，
 * 刷新后仍在；由现有状态现算的条目（结果不确定的请求、之后的权限变化等）经派生来源接入，与落盘条目并列。
 *
 * @remarks
 * 每个条目单独成键（`<前缀><条目标识>`），多个标签页交错登记与移除不互相覆盖；其他标签页的改动经 `storage` 事件跟随。
 * 条目带动作列表（动作标识、词条、是否需要在线）、折叠的技术详情、是否拦同分支命令、可空的子类与对应事件；条目卡片
 * （`attention-card.ts`）按这份数据画，不各画一套。类型与动作登记在 {@link attentionKinds} 与 {@link attentionActions}，
 * 之后的故事（ADMIN-US-233、235、236 等）在这里追加。
 */

/** 条目类型；之后的故事在 {@link attentionKinds} 里追加（`permission`、`merged`、`local-copy` 等）。 */
export type AttentionKind =
  | 'diverged'
  | 'uncertain'
  | 'permission'
  | 'merged'
  | 'local-copy'
  | 'succeeded'
  | 'branch-deleted'
  | 'branch-transferred'
  | 'quota-exceeded';

/** 条目上的一个动作（`attention-action` 的 `data-action`）。 */
export interface AttentionAction {
  /** 动作标识 */
  readonly id: string;
  /** 按钮文字（中文原文，显示前经 `tx()`） */
  readonly label: string;
  /** 需要在线：离线时保留、可聚焦并读出离线原因，点击不执行 */
  readonly online: boolean;
}

/**
 * 动作表（ADMIN-US-232 登记的六个）：分叉的两条出路，结果不确定的确认与重试，超过自动重试期限之后的重新发送与放弃。
 * 「放弃」只清本机的待确认记录，不需要联网。ADMIN-US-233 登记权限变化条目的「导出修改清单」与「放弃修改」。
 */
export const attentionActions = {
  fork: { id: 'fork', label: '另存为新分支', online: true },
  'discard-follow': { id: 'discard-follow', label: '放弃本机修改并跟上', online: true },
  confirm: { id: 'confirm', label: '确认结果', online: true },
  retry: { id: 'retry', label: '重试', online: true },
  resend: { id: 'resend', label: '重新发送', online: true },
  abandon: { id: 'abandon', label: '放弃', online: false },
  // 权限变化条目的两条出路（ADMIN-US-233）：导出修改清单（ADMIN-US-234 的导出）与放弃修改，都是本机动作，离线可做
  export: { id: 'export', label: '导出修改清单', online: false },
  discard: { id: 'discard', label: '放弃修改', online: false },
  // 已合并分支的条目（ADMIN-US-235）：搬到新分支要先确认本机主干已是最新，需要联网；查看与关闭是本机动作
  move: { id: 'move', label: '搬到新分支', online: true },
  'open-branch': { id: 'open-branch', label: '查看搬到的分支', online: false },
  dismiss: { id: 'dismiss', label: '关闭', online: false },
  // 本机副本需要修复（ADMIN-US-236）：误写搬到新分支全程本机、离线可做（与 ADMIN-US-235 的 `move` 是不同的标识）；重新载入与
  // 继续修复要下载主干，需要联网
  'move-mirror': { id: 'move-mirror', label: '搬到新分支', online: false },
  reload: { id: 'reload', label: '重新载入本机副本', online: true },
  resume: { id: 'resume', label: '继续修复', online: true },
  // 已被接替的分支（ADMIN-US-256 AC#4）：把此设备上的修改搬到更新后的分支，要先取回更新后的分支，需要联网
  'move-successor': { id: 'move-successor', label: '把修改搬到更新后的分支', online: true },
  // 已合并分支上搬不动的修改（ADMIN-US-256 AC#7）：同字段不一致的逐项选择后搬到新分支；同 `move` 要先确认本机主干已是最新，需要联网
  'move-resolve': { id: 'move-resolve', label: '逐项选择后搬到新分支', online: true }
} as const satisfies Readonly<Record<string, AttentionAction>>;

/** 本故事登记的动作标识。 */
export type AttentionActionId = keyof typeof attentionActions;

/** 一种条目类型的登记：来源与是否拦同分支的命令。 */
export interface AttentionKindEntry {
  /** 落盘（只有本机知道的事实，走 {@link AttentionStore}）或派生（由现有状态现算，经 {@link AttentionSource}） */
  readonly source: 'stored' | 'derived';
  /** 这类条目在所在分支上拦下推送等命令（结果不确定的条目按命令类型另定，见各条目的 `blocks`） */
  readonly blocks: boolean;
}

/**
 * 类型表：`diverged` 落盘（推送被拒或拉取发现的分叉，ADMIN-US-230 登记、本故事补动作），`uncertain` 由本机的待确认记录派生。
 * 其他故事按同一形状登记各自的类型。
 */
export const attentionKinds: Readonly<Record<AttentionKind, AttentionKindEntry>> = {
  diverged: { source: 'stored', blocks: true },
  uncertain: { source: 'derived', blocks: false },
  // 失去编辑权且此设备还有未推送修改（ADMIN-US-233）：由授权快照与 ↑N 现算，不拦命令
  permission: { source: 'derived', blocks: false },
  // 已合并的分支上还有未推送修改（ADMIN-US-235）：由本机记录与团队页现算，不拦命令（已合并的分支本来就不能推送）
  merged: { source: 'derived', blocks: false },
  // 本机副本需要修复（ADMIN-US-236）：只有本机知道，落盘；子类 `mirror`（误写）与 `reload`（重新载入）各一条。拉取由停用原因
  // `local-copy` 停用；损坏涉及当前分支时那一条自己带 `blocks`
  'local-copy': { source: 'stored', blocks: false },
  // 已被接替的分支上还有未推送的内容（ADMIN-US-256 AC#4）：由本机记录与团队页现算，不拦命令（已被接替的分支本来就不能推送）
  succeeded: { source: 'derived', blocks: false },
  // 分支已在另一台设备删除、此设备还有未推送修改（ADMIN-US-253 AC#16）：由本机记录与团队页现算，不拦命令（推送由停用原因
  // `branch-deleted` 停用）；出路是另存为新分支与放弃修改
  'branch-deleted': { source: 'derived', blocks: false },
  // 推送因超过工作台的配额或本人份额被拒（ADMIN-US-248 AC#5、AC#7）：事实来自服务端的拒绝、只有本机知道，落盘；不拦任何命令（配额提高后
  // 直接再推送），出路是导出修改清单与按角色给出的联系对象。推送成功、或工作区投影显示该项已低于配额时移除
  'quota-exceeded': { source: 'stored', blocks: false },
  // 分支已移交给他人、此设备还有未推送修改（ADMIN-US-254 AC#9）：由本机记录与团队页现算，不拦命令（推送按 `branch-transferred` 停用）；
  // 出路是另存为新分支与放弃修改
  'branch-transferred': { source: 'derived', blocks: false }
};

/**
 * 超过配额条目的联系对象（ADMIN-US-248，`quota-contact` 的 `data-contact`）：持有 manage 的成员是部署方，其余是工作台的管理员名单（邮箱，
 * 用户内容）。
 */
export type AttentionContact =
  { readonly kind: 'deployer' } | { readonly kind: 'admins'; readonly names: readonly string[] };

/** 技术详情的一行：标签（中文原文，经 `tx()`）与原样显示的值（错误码、版本标识、幂等键）。 */
export interface AttentionDetail {
  readonly label: string;
  readonly value: string;
}

/** 一个需要处理的条目。 */
export interface AttentionItem {
  /** 条目标识，同一标识只留一条 */
  readonly id: string;
  /** 类型 */
  readonly kind: AttentionKind;
  /** 同一类型下再分的情形（如 ADMIN-US-236 的 `mirror`、`reload`）；没有时不写 */
  readonly subkind?: string;
  /** 所在分支（任务标识）；不带分支的条目不拦任何操作 */
  readonly branchId: string | null;
  /** 所在分支的名称（用户内容，原样显示）；不带分支时为 null */
  readonly branchName: string | null;
  /** 产生时间（毫秒） */
  readonly createdAt: number;
  /** 原因（中文原文，显示前经 `tx()`），写明发生了什么与下一步 */
  readonly reason: string;
  /** 原因里的参数（`{v0}` 等），登记时记下的数量 */
  readonly values?: Readonly<Record<string, string | number>>;
  /** 原因里是产品文案的参数（中文原文，如命令的说法），显示时与原因一起经 `tx()` 翻译 */
  readonly terms?: Readonly<Record<string, string>>;
  /** 云端新版本的作者（邮箱，用户内容）与时间（毫秒）；分叉条目写明它，其余没有时不写 */
  readonly remote?: { readonly author: string; readonly at: number };
  /** 动作，按显示顺序；至少一条 */
  readonly actions: readonly AttentionAction[];
  /** 技术详情（默认折叠） */
  readonly details: readonly AttentionDetail[];
  /** 是否拦下同一条分支后续的推送、另存、放弃并跟上与合并 */
  readonly blocks: boolean;
  /** 对应的事件（一条变更请求或一条通知的标识），供「同一事件只进一个入口」（ADMIN-US-235）；没有时为 null */
  readonly relatesTo: string | null;
  /** 超过配额条目（ADMIN-US-248）：超限的是工作台的配额还是本人的分支用量份额（卡片的 `data-scope`）；其余条目不写 */
  readonly scope?: 'workbench' | 'member';
  /** 超过配额条目（ADMIN-US-248）：按角色给出的联系对象；其余条目不写 */
  readonly contact?: AttentionContact;
}

/** 条目所属的工作台：用户 × 团队 × 应用。 */
export interface AttentionScope {
  readonly userId: string;
  readonly teamId: string;
  readonly appId: string;
}

/** 条目用的键值存储（浏览器里是 `localStorage`）。 */
export type AttentionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/**
 * 派生来源（ADMIN-US-232）：由现有状态现算的条目，各标签页各自算出，合集里与落盘条目并列。登记到同步工作台内核
 * （`SyncWorkbench.registerAttentionSource()`）。
 */
export interface AttentionSource {
  /** 当前的条目 */
  list(): readonly AttentionItem[];
  /** 订阅变化；返回取消订阅 */
  subscribe(listener: () => void): () => void;
}

/**
 * 合集：落盘条目与各派生来源的条目，按产生时间排列（相同时按标识）；同一标识只留先出现的那条。
 *
 * @param groups - 各来源的条目
 * @returns 合并后的列表（数量即需要处理数）
 */
export function mergeAttention(...groups: readonly (readonly AttentionItem[])[]): AttentionItem[] {
  const seen = new Set<string>();
  const items: AttentionItem[] = [];
  for (const item of groups.flat()) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return items.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

const storagePrefix = 'admin-collaboration-attention-v1:';

/** 一个工作台的落盘条目。 */
export class AttentionStore {
  readonly #listeners = new Set<() => void>();
  readonly #storage: AttentionStorage;
  readonly #events: EventTarget | undefined;
  /** 本工作台条目键的公共前缀 */
  readonly keyPrefix: string;

  /**
   * @param storage - 键值存储
   * @param scope - 用户 × 团队 × 应用
   * @param events - 派发 `storage` 事件的对象（浏览器里是 `window`）；不传则不跟随其他标签页
   */
  constructor(storage: AttentionStorage, scope: AttentionScope, events?: EventTarget) {
    this.#storage = storage;
    this.#events = events;
    this.keyPrefix = `${storagePrefix}${JSON.stringify([scope.userId, scope.teamId, scope.appId])}:`;
  }

  /**
   * 当前条目，按产生时间排列；读不出来的条目跳过并清掉。
   *
   * @returns 条目列表
   */
  list(): AttentionItem[] {
    const items: AttentionItem[] = [];
    for (const key of this.#ownKeys()) {
      const item = this.#read(key);
      if (item) items.push(item);
      else this.#storage.removeItem(key);
    }
    return mergeAttention(items);
  }

  /**
   * 登记一个条目；同一标识已有时以这一次为准。
   *
   * @param item - 条目
   */
  register(item: AttentionItem): void {
    this.#storage.setItem(this.keyPrefix + item.id, JSON.stringify(item));
    this.#emit();
  }

  /**
   * 移除一个条目；没有时什么也不做。
   *
   * @param id - 条目标识
   */
  remove(id: string): void {
    if (this.#storage.getItem(this.keyPrefix + id) === null) return;
    this.#storage.removeItem(this.keyPrefix + id);
    this.#emit();
  }

  /**
   * 订阅条目变化：本实例的登记与移除，以及其他标签页对本工作台条目的改动。
   *
   * @param listener - 变化时调用
   * @returns 取消订阅
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    const follow = (event: Event) => {
      const key = (event as StorageEvent).key;
      // key 为 null 是整个存储被清空，同样要重读
      if (key === null || key.startsWith(this.keyPrefix)) listener();
    };
    this.#events?.addEventListener('storage', follow);
    return () => {
      this.#listeners.delete(listener);
      this.#events?.removeEventListener('storage', follow);
    };
  }

  #ownKeys(): string[] {
    const keys: string[] = [];
    for (let index = 0; index < this.#storage.length; index++) {
      const key = this.#storage.key(index);
      if (key?.startsWith(this.keyPrefix)) keys.push(key);
    }
    return keys;
  }

  #read(key: string): AttentionItem | undefined {
    try {
      const value = JSON.parse(this.#storage.getItem(key) ?? 'null') as Partial<AttentionItem> | null;
      return isItem(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }

  #emit(): void {
    for (const listener of this.#listeners) listener();
  }
}

/** 存储里读出的条目形状是否完整（存储里的值不可信）。 */
function isItem(value: Partial<AttentionItem> | null): value is AttentionItem {
  return (
    !!value &&
    typeof value.id === 'string' &&
    typeof value.kind === 'string' &&
    Object.hasOwn(attentionKinds, value.kind) &&
    typeof value.createdAt === 'number' &&
    typeof value.reason === 'string' &&
    Array.isArray(value.actions) &&
    value.actions.length > 0 &&
    Array.isArray(value.details) &&
    typeof value.blocks === 'boolean'
  );
}
