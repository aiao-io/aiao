/**
 * 最近活动（ADMIN-US-231）：本机每轮推送、拉取与检查更新结束时追加一条，按 用户 × 工作台 留最近 {@link activityLimit} 条，
 * 刷新后仍在，「我的修改」页的历史页签只读列出。
 *
 * @remarks
 * 工作台级的记录单独一个键（ADMIN-US-249 的分键规则：不与分支条目共用一个键），整份是一个 JSON 数组、新的在前；不存任何记录取值，
 * 只有时间、方向、数量、分支名与结果文案。其他标签页追加的经 `storage` 事件跟随。
 */
import type { AttentionScope, AttentionStorage } from './attention.js';
import type { SyncCommand } from './sync-reasons.js';

/** 留存的轮数：更早的一轮在追加时丢弃。 */
export const activityLimit = 20;

/** 一轮推送、拉取或检查的记录。 */
export interface SyncActivity {
  /** 结束时间（毫秒） */
  readonly at: number;
  /** 方向：推送、拉取或检查更新 */
  readonly command: SyncCommand;
  readonly kind: 'success' | 'failure';
  /** 数量：推送按记录条数，拉取与检查按版本个数；不知道时为 null */
  readonly count: number | null;
  /** 所在分支的名称；主干位置为空串 */
  readonly branch: string;
  /** 结果文案（成功写明做了什么，失败写明可读原因与下一步），记下时已翻译 */
  readonly message: string;
}

const storagePrefix = 'admin-collaboration-activity-v1:';

/** 一个工作台的最近活动。 */
export class ActivityLog {
  readonly #storage: AttentionStorage;
  readonly #events: EventTarget | undefined;
  readonly #listeners = new Set<() => void>();
  /** 本工作台的存储键 */
  readonly key: string;

  /**
   * @param storage - 键值存储（浏览器里是 `localStorage`）
   * @param scope - 用户 × 团队 × 应用
   * @param events - 派发 `storage` 事件的对象（浏览器里是 `window`）；不传则不跟随其他标签页
   */
  constructor(storage: AttentionStorage, scope: AttentionScope, events?: EventTarget) {
    this.#storage = storage;
    this.#events = events;
    this.key = `${storagePrefix}${JSON.stringify([scope.userId, scope.teamId, scope.appId])}`;
  }

  /**
   * 最近的若干轮，新的在前；读不出来时为空（并清掉坏掉的记录）。
   *
   * @returns 至多 {@link activityLimit} 条
   */
  list(): SyncActivity[] {
    const raw = this.#storage.getItem(this.key);
    if (raw === null) return [];
    const parsed = parse(raw);
    if (!parsed) this.#storage.removeItem(this.key);
    return parsed ?? [];
  }

  /**
   * 追加一轮：排在最前，超出 {@link activityLimit} 的旧记录丢弃。
   *
   * @param entry - 这一轮
   */
  append(entry: SyncActivity): void {
    const next = [entry, ...this.list()].slice(0, activityLimit);
    this.#storage.setItem(this.key, JSON.stringify(next));
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * 订阅变化：本实例的追加，以及其他标签页对本工作台记录的改动。
   *
   * @param listener - 变化时调用
   * @returns 取消订阅
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    const follow = (event: Event) => {
      const key = (event as StorageEvent).key;
      // key 为 null 是整个存储被清空，同样要重读
      if (key === null || key === this.key) listener();
    };
    this.#events?.addEventListener('storage', follow);
    return () => {
      this.#listeners.delete(listener);
      this.#events?.removeEventListener('storage', follow);
    };
  }
}

/** 解析存下的数组；形状不对时为 undefined。 */
function parse(raw: string): SyncActivity[] | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) && value.every(isActivity) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isActivity(value: unknown): value is SyncActivity {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Partial<SyncActivity>;
  return (
    typeof entry.at === 'number' &&
    (entry.command === 'push' || entry.command === 'pull' || entry.command === 'check') &&
    (entry.kind === 'success' || entry.kind === 'failure') &&
    (entry.count === null || typeof entry.count === 'number') &&
    typeof entry.branch === 'string' &&
    typeof entry.message === 'string'
  );
}
