/**
 * @fileoverview 审核收件箱（US-342）：调用者此刻能批准、尚未批准的打开着的 PR，给三端绑定订阅的状态流。
 */
import { BehaviorSubject, type Observable } from 'rxjs';
import { TeamCommitError, type TeamCommitPartition } from './commit-protocol.js';
import type { TeamPullClient } from './pulls.js';
import type { TeamPullListItem } from './read-protocol.js';

/**
 * 收件箱进行中的操作：`idle` 空闲，`loading` 读取中。
 *
 * @public
 */
export type TeamReviewInboxStatus = 'idle' | 'loading';

/**
 * 收件箱的状态：读到的 PR（还没读到为 `null`）与上一次读取的错误（下一次开始时清空）。
 *
 * @public
 */
export interface TeamReviewInboxState {
  readonly status: TeamReviewInboxStatus;
  /** 能批准、尚未批准的打开着的 PR，每条带调用者的入口；还没读到为 `null` */
  readonly items: readonly TeamPullListItem[] | null;
  readonly error: TeamCommitError | null;
}

/**
 * {@link TeamReviewInbox} 的选项。
 *
 * @public
 */
export interface TeamReviewInboxOptions {
  readonly client: Pick<TeamPullClient, 'inbox'>;
  readonly partition: TeamCommitPartition;
}

const initialInbox: TeamReviewInboxState = Object.freeze({ status: 'idle', items: null, error: null });

/**
 * 一个分区里调用者的审核收件箱：{@link TeamReviewInbox.refresh} 一次请求读回全部，状态流给 Angular / React / Vue 的
 * `useTeamReviewInbox` 订阅。收件箱只是读模型：能不能批准仍由服务端在批准时裁决；什么时候重读由应用决定（比如团队频道的
 * `changed` 带 `pulls` 时）。
 *
 * @remarks
 * 读取排队执行，后一次的结果是最终状态；失败时错误记进状态并原样抛出（{@link TeamCommitError}），`items` 保留上一次读到的。
 *
 * @example
 * ```ts
 * const inbox = team.inbox({ teamId: 'acme', appId: 'prices' });
 * await inbox.refresh();
 * inbox.snapshot.items?.forEach(item => console.log(item.pull.title));
 * ```
 *
 * @public
 */
export class TeamReviewInbox {
  readonly #options: TeamReviewInboxOptions;
  readonly #state$ = new BehaviorSubject<TeamReviewInboxState>(initialInbox);
  #queue: Promise<unknown> = Promise.resolve();

  /** 状态流：由 BehaviorSubject 支撑，订阅当场交出当前快照。 */
  readonly state$: Observable<TeamReviewInboxState> = this.#state$.asObservable();

  /** 当前快照。 */
  get snapshot(): TeamReviewInboxState {
    return this.#state$.value;
  }

  /** @param options - 见 {@link TeamReviewInboxOptions} */
  constructor(options: TeamReviewInboxOptions) {
    this.#options = options;
  }

  /** 重读收件箱：一次请求交回全部。 */
  refresh(): Promise<readonly TeamPullListItem[]> {
    const run = this.#queue.then(async () => {
      this.#patch({ status: 'loading', error: null });
      try {
        const items = await this.#options.client.inbox(this.#options.partition);
        this.#patch({ status: 'idle', items });
        return items;
      } catch (error) {
        const failure = error instanceof TeamCommitError ? error : new TeamCommitError('internal', String(error), {});
        this.#patch({ status: 'idle', error: failure });
        throw failure;
      }
    });
    // 队列只管先后，不管成败：前一次失败不挡后一次
    this.#queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  #patch(patch: Partial<TeamReviewInboxState>): void {
    this.#state$.next(Object.freeze({ ...this.#state$.value, ...patch }));
  }
}
