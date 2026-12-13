import { auditPageSize, type Audit, type AuditPage, type AuditQuery } from '../model.js';

/**
 * 审计时间线：摘要里最近的一批事件，加上已按需读取的更早事件，按时间正序。
 * 始终是完整日志的一个连续后缀，所以「是否还有更早的事件」只需比较已加载条数与总数。
 */
export class AuditTimeline {
  private loaded: Audit[] = [];
  private total = 0;
  /** 上一次接受的摘要窗口：同一个窗口与总数再次传入时时间线不变，直接沿用，事件数组保持同一引用。 */
  private window: readonly Audit[] | undefined;

  /** 已加载的事件，时间正序。 */
  get events(): readonly Audit[] {
    return this.loaded;
  }
  /** 还有更早的事件没有加载。 */
  get hasEarlier(): boolean {
    return this.loaded.length < this.total;
  }
  /** 读取更早事件用的游标：当前最旧事件的 ID；时间线为空时为 undefined。 */
  get cursor(): string | undefined {
    return this.loaded[0]?.id;
  }

  /**
   * 接受新摘要里的最近事件。窗口与已加载的事件相接时保留更早的部分、并入新事件；
   * 窗口已越过已加载的部分（期间新增事件超过一个窗口）时从窗口重新开始，避免时间线中间出现缺口。
   * 视图每次重绘都会传入缓存里的同一个窗口，窗口与总数都没变时什么也不做。
   */
  accept(window: readonly Audit[], total: number): void {
    if (window === this.window && total === this.total) return;
    this.window = window;
    const first = window[0];
    const at = first ? this.loaded.findIndex(event => event.id === first.id) : -1;
    this.loaded = at < 0 ? [...window] : [...this.loaded.slice(0, at), ...window];
    this.total = total;
  }
  /**
   * 并入读取到的一页更早事件（从新到旧）。`cursor` 须仍是当前最旧事件，否则时间线已被重置或重新开始，
   * 这页不再相接，丢弃并返回 false。
   */
  prepend(cursor: string, page: readonly Audit[]): boolean {
    if (this.cursor !== cursor) return false;
    this.loaded = [...page].reverse().concat(this.loaded);
    return true;
  }
  /** 清空，用于切换团队或退出账号。 */
  reset(): void {
    this.loaded = [];
    this.total = 0;
    this.window = undefined;
  }
}

/**
 * 审计页的筛选条件交给读取的部分（ADMIN-US-259）：动作名清单（类别展开而来，不筛时为 null）与操作者（不筛时为 null），都在服务端筛；
 * 变更请求详情页的时间线按 `prId` 读这条变更请求的生命周期事件（PR 命令本身与属于它的讨论线程上的事件，服务端筛）。
 */
export interface AuditFeedFilter {
  readonly actions: readonly string[] | null;
  readonly actorId: string | null;
  readonly prId: string | null;
}

/**
 * 筛选条件的键：每组筛选条件一条时间线，键相同即同一组。
 *
 * @param filter - 筛选条件
 * @returns 键
 */
export function auditFeedKey(filter: AuditFeedFilter): string {
  return JSON.stringify([filter.actions, filter.actorId, filter.prId]);
}

/**
 * 键还原成筛选条件（{@link auditFeedKey} 的逆）。
 *
 * @param key - 键
 * @returns 筛选条件
 */
export function auditFeedFilterOf(key: string): AuditFeedFilter {
  const [actions, actorId, prId] = JSON.parse(key) as [string[] | null, string | null, string | null];
  return { actions, actorId, prId };
}

/**
 * 一组筛选条件的一次读取：每页取缺省条数，只带给出的筛选项；`before` 是读更早一页的游标。
 *
 * @param filter - 筛选条件
 * @param before - 游标（读第一页时不给）
 * @returns 审计查询
 */
export function auditQueryOf(filter: AuditFeedFilter, before?: string): AuditQuery {
  return {
    limit: auditPageSize.default,
    ...(filter.actions ? { actions: filter.actions } : {}),
    ...(filter.actorId ? { actorId: filter.actorId } : {}),
    ...(filter.prId ? { prId: filter.prId } : {}),
    ...(before === undefined ? {} : { before })
  };
}

/** 交给审计页的一条时间线（只读）：已读到的事件（时间正序）、是否还有更早的、第一页最近一次读到的时刻（还没读到为 null）。 */
export interface AuditFeedView {
  readonly events: readonly Audit[];
  readonly hasEarlier: boolean;
  readonly readAt: number | null;
}

/**
 * 一组筛选条件下的审计时间线（ADMIN-US-259）：读到的事件按时间正序存放，「是否还有更早的事件」看最旧一页读取返回的游标——带筛选时已加载的
 * 不是完整日志的后缀，不能拿条数与总数比较（{@link AuditTimeline} 的做法）。修订号变化后只重读第一页并按事件标识并入：第一页里有已加载的最新
 * 事件时，比它新的接在最后，更早的部分与游标保留，不重复；第一页整页都比已加载的新（期间新增超过一页）时从这一页重新开始，中间不留缺口。
 */
export class AuditFeed implements AuditFeedView {
  private loaded: Audit[] = [];
  private next: string | null = null;
  private at: number | null = null;
  /** 上一次接受的第一页：同一页再次交来（每次重绘都会）时什么也不做，事件数组保持同一引用。 */
  private first: AuditPage | undefined;

  /** 已读到的事件，时间正序。 */
  get events(): readonly Audit[] {
    return this.loaded;
  }
  /** 还有更早的事件没有读（最旧一页的读取给了游标）。 */
  get hasEarlier(): boolean {
    return this.next !== null;
  }
  /** 读更早一页用的游标；没有更早的事件时为 null。 */
  get cursor(): string | null {
    return this.next;
  }
  /** 第一页最近一次读到的时刻；还没读到时为 null。 */
  get readAt(): number | null {
    return this.at;
  }

  /**
   * 接受第一页（从新到旧）。
   *
   * @param page - 第一页与它的游标
   * @param at - 读到的时刻
   */
  acceptFirst(page: AuditPage, at: number): void {
    if (page === this.first) return;
    this.first = page;
    this.at = at;
    const fresh = [...page.events].reverse();
    const newest = this.loaded.at(-1);
    const joined = newest ? fresh.findIndex(event => event.id === newest.id) : -1;
    if (joined < 0) {
      this.loaded = fresh;
      this.next = page.nextBefore;
      return;
    }
    this.loaded = [...this.loaded, ...fresh.slice(joined + 1)];
  }

  /**
   * 并入按游标读到的更早一页（从新到旧）。`cursor` 须仍是当前的游标，否则时间线期间已重新开始，这页不再相接，丢弃并返回 false。
   *
   * @param cursor - 读这一页时用的游标
   * @param page - 读到的一页与它的游标
   * @returns 是否并入
   */
  prepend(cursor: string, page: AuditPage): boolean {
    if (this.next !== cursor) return false;
    this.loaded = [...page.events].reverse().concat(this.loaded);
    this.next = page.nextBefore;
    return true;
  }
}
