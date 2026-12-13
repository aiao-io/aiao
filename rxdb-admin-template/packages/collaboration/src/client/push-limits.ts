/**
 * 推送的版本上限（ADMIN-US-229）：工作树按上限拆分，存版本前拦下无法拆分的超大单条修改。
 *
 * @remarks
 * 条目数取工作树状态的 `entryCount`；字节数把工作树明细按交换记录的单元序列化后估算，口径与 `team-tasks.ts` 的
 * `uploadChunk()` 相同（单个版本连同请求信封不超过 {@link requestBodyLimit}）。两个上限可注入，供用例调小。
 */
import { requestBodyLimit } from '../commit.js';
import { maxChanges } from '../records.js';
import { testLimit } from './test-points.js';
import { tx } from './translate.js';

/** 单个版本的两条上限。 */
export interface PushLimits {
  /** 最多多少项变更 */
  readonly changes: number;
  /** 单个请求最多多少字节（含信封） */
  readonly bytes: number;
}

/** 生产里的上限：10000 项变更、4 MiB。 */
export const pushLimits: PushLimits = { changes: maxChanges, bytes: requestBodyLimit };

/** 此刻生效的上限：生产里是 {@link pushLimits}，用例可经测试时限 `push-max-changes`、`push-max-bytes` 调小（ADMIN-US-229 AC#7）。 */
export function currentPushLimits(): PushLimits {
  return {
    changes: testLimit('push-max-changes', pushLimits.changes),
    bytes: testLimit('push-max-bytes', pushLimits.bytes)
  };
}

/**
 * 存版本时交给平台的拆分上限（根 US-324）：每个版本最多 `changes` 项、变更单元合计不超过请求上限减去信封。
 *
 * @param limits - 上限
 * @returns 平台 `commit()` 的 `limit`
 */
export function commitLimit(limits: PushLimits): { readonly maxEntries: number; readonly maxBytes: number } {
  return { maxEntries: limits.changes, maxBytes: limits.bytes - envelopeBytes };
}

/**
 * 估算更新分支的版本数。更新后的工作树还未写入，使用净变更的条数与 UTF-8 JSON 字节长度估算。
 *
 * @param entries - 工作树明细
 * @param limits - 上限
 * @returns 批数；没有明细时为 0
 */
export function batchCount(entries: readonly unknown[], limits: PushLimits): number {
  const { maxEntries, maxBytes } = commitLimit(limits);
  let batches = entries.length ? 1 : 0;
  let count = 0;
  let bytes = 0;
  for (const entry of entries) {
    const size = utf8.encode(JSON.stringify(entry)).length;
    if (count + 1 > maxEntries || bytes + size > maxBytes) {
      batches += 1;
      count = 0;
      bytes = 0;
    }
    count += 1;
    bytes += size;
  }
  return batches;
}

/** 请求信封与版本头的预留字节，与 `uploadChunk()` 的信封同值。 */
const envelopeBytes = 4096;
const utf8 = new TextEncoder();

/**
 * 工作树能否拆成可上传的版本（ADMIN-US-229 AC#7 起超限的修改按上限拆成几批）：只有单条修改本身就超过单个版本的字节上限时拆不开，
 * 在存版本之前拦下。
 *
 * @param entries - 工作树明细（`diff()` 的条目）
 * @param limits - 上限
 * @returns 拆不开时为已翻译的原因；拆得开为 null
 */
export function oversizeReason(entries: readonly unknown[], limits: PushLimits): string | null {
  const { maxBytes } = commitLimit(limits);
  const largest = Math.max(0, ...entries.map(entry => utf8.encode(JSON.stringify(entry)).length));
  if (largest <= maxBytes) return null;
  return tx('有一条修改超过单次推送的上限（约 {v0} KiB，最多 {v1} KiB），这次没有推送；修改都在此设备', {
    v0: Math.ceil(largest / 1024),
    v1: Math.floor(maxBytes / 1024)
  });
}
