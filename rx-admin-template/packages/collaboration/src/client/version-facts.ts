import type { CommitSummary } from '../model.js';
import type { VersionOrigin } from '../reader.js';

/** 历史行上多出来的两项（ADMIN-US-258）：改了几条记录与来自哪条分支；`undefined` 为还没读到。 */
export interface VersionFact {
  /** 改动的记录数；还没读到或读取失败时为 undefined */
  readonly records: number | undefined;
  /** 来源（合并预览 → 变更请求 → 分支）；不带合并预览的版本与读不到的为 null，还没读到时为 undefined */
  readonly origin: VersionOrigin | null | undefined;
}

/** 读取两项的函数（绑定了当前工作台的 `CollaborationReader.changeCounts()` 与 `versionOrigins()`）。 */
export interface VersionFactSource {
  counts(ids: readonly string[]): Promise<Map<string, number>>;
  origins(candidateIds: readonly string[]): Promise<Map<string, VersionOrigin>>;
}

/**
 * 历史行的记录数与来源的缓存（ADMIN-US-258），供视图同步读取。版本不可变，两项读到就一直有效；一次 {@link VersionFacts.peek} 里没读过的
 * 版本合成一批在后台读（读取函数自己按每批 50 个分批），读完通知 `loaded`。
 * - 失败：这一批记为读过，不在重绘里自动重试（避免重试风暴），报告一次；{@link VersionFacts.reset} 之后再读。
 * - {@link VersionFacts.reset}：丢弃全部内容并使进行中的读取失效（换工作台、退出）。
 */
export class VersionFacts {
  private readonly counts = new Map<string, number>();
  private readonly origins = new Map<string, VersionOrigin | null>();
  /** 已发起过读取的版本与合并预览（成功、失败或进行中）。 */
  private readonly asked = new Set<string>();
  private readonly askedOrigins = new Set<string>();
  private epoch = 0;

  /**
   * @param source - 读取两项
   * @param loaded - 一批读完后调用，通常用来触发重绘
   * @param failed - 后台读取失败时调用一次
   */
  constructor(
    private readonly source: () => VersionFactSource,
    private readonly loaded: () => void,
    private readonly failed: (error: unknown) => void
  ) {}

  /**
   * 同步读取一批版本的两项；`fetch` 时没读过的在后台读（离线时不读，只交回已读到的）。
   *
   * @param commits - 历史上已加载的版本
   * @param fetch - 是否在后台读没读过的
   * @returns 版本标识 → 两项
   */
  peek(commits: readonly CommitSummary[], fetch = true): Map<string, VersionFact> {
    if (fetch) {
      this.fetchCounts(commits.map(commit => commit.id).filter(id => !this.asked.has(id)));
      this.fetchOrigins(
        commits.flatMap(commit =>
          commit.candidateId !== undefined && !this.askedOrigins.has(commit.candidateId) ? [commit.candidateId] : []
        )
      );
    }
    return new Map(
      commits.map(commit => [
        commit.id,
        {
          records: this.counts.get(commit.id),
          origin: commit.candidateId === undefined ? null : this.origins.get(commit.candidateId)
        }
      ])
    );
  }

  /** 丢弃全部内容，进行中的读取不再写入、不再通知。 */
  reset(): void {
    this.epoch++;
    this.counts.clear();
    this.origins.clear();
    this.asked.clear();
    this.askedOrigins.clear();
  }

  private fetchCounts(ids: readonly string[]): void {
    if (!ids.length) return;
    for (const id of ids) this.asked.add(id);
    const epoch = this.epoch;
    this.source()
      .counts(ids)
      .then(
        found => {
          if (epoch !== this.epoch) return;
          // 没有改动的版本不在结果里：按 0 记
          for (const id of ids) this.counts.set(id, found.get(id) ?? 0);
          this.loaded();
        },
        (error: unknown) => {
          if (epoch === this.epoch) this.failed(error);
        }
      );
  }

  private fetchOrigins(ids: readonly string[]): void {
    const wanted = [...new Set(ids)];
    if (!wanted.length) return;
    for (const id of wanted) this.askedOrigins.add(id);
    const epoch = this.epoch;
    this.source()
      .origins(wanted)
      .then(
        found => {
          if (epoch !== this.epoch) return;
          for (const id of wanted) this.origins.set(id, found.get(id) ?? null);
          this.loaded();
        },
        (error: unknown) => {
          if (epoch === this.epoch) this.failed(error);
        }
      );
  }
}
