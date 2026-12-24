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

/** 平台 `commit()` 的 `limit`。 */
export interface CommitLimit {
  /** 每个版本最多多少项变更 */
  readonly maxEntries: number;
  /** 每个版本的变更单元合计最多多少字节 */
  readonly maxBytes: number;
}

/**
 * 存版本时交给平台的拆分上限（根 US-324）：每个版本最多 `changes` 项。平台只把变更单元的字节数相加，所以先从请求上限里减去信封、版本头、
 * 版本的说明与单元之间的逗号，拆出的每个版本才都装得进一个请求。
 *
 * @param limits - 上限
 * @param message - 版本的说明
 * @returns 平台 `commit()` 的 `limit`
 */
export function commitLimit(limits: PushLimits, message = ''): CommitLimit {
  const reserved = envelopeBytes + versionBytes + jsonBytes(message) + limits.changes;
  return { maxEntries: limits.changes, maxBytes: limits.bytes - reserved };
}

/**
 * 一个版本装不下时才交给平台的拆分上限。装得下时不交：平台拆分之前先按依赖排序，互换唯一名称这样的修改排不出来，存成一个版本则没有这个要求。
 *
 * @param entries - 工作树明细（`diff()` 的条目）
 * @param limits - 上限
 * @param message - 版本的说明
 * @returns 装不下时同 {@link commitLimit}；装得下为 undefined
 */
export function splitLimit(entries: readonly unknown[], limits: PushLimits, message = ''): CommitLimit | undefined {
  return batchCount(entries, limits, message) > 1 ? commitLimit(limits, message) : undefined;
}

/**
 * 估算更新分支的版本数。更新后的工作树还未写入，使用净变更的条数与 UTF-8 JSON 字节长度估算。
 *
 * @param entries - 工作树明细
 * @param limits - 上限
 * @param message - 版本的说明
 * @returns 批数；没有明细时为 0
 */
export function batchCount(entries: readonly unknown[], limits: PushLimits, message = ''): number {
  const { maxEntries, maxBytes } = commitLimit(limits, message);
  let batches = entries.length ? 1 : 0;
  let count = 0;
  let bytes = 0;
  for (const entry of entries) {
    const size = jsonBytes(entry);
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

/** 请求信封的预留字节，与 `uploadChunk()` 的信封同值。 */
const envelopeBytes = 4096;
/** 版本头（标识、父版本、作者、时间、指纹，不含说明）的预留字节。 */
const versionBytes = 512;
const utf8 = new TextEncoder();
/** 序列化成 JSON 之后的 UTF-8 字节数。 */
const jsonBytes = (value: unknown): number => utf8.encode(JSON.stringify(value)).length;

/**
 * 工作树能否拆成可上传的版本（ADMIN-US-229 AC#7 起超限的修改按上限拆成几批）：只有单条修改本身就超过单个版本的字节上限时拆不开，
 * 在存版本之前拦下。
 *
 * @param entries - 工作树明细（`diff()` 的条目）
 * @param limits - 上限
 * @param message - 版本的说明
 * @returns 拆不开时为已翻译的原因；拆得开为 null
 */
export function oversizeReason(entries: readonly unknown[], limits: PushLimits, message = ''): string | null {
  const { maxBytes } = commitLimit(limits, message);
  const largest = entries.reduce<number>((most, entry) => Math.max(most, jsonBytes(entry)), 0);
  if (largest <= maxBytes) return null;
  return tx('有一条修改超过单次推送的上限（约 {v0} KiB，最多 {v1} KiB），这次没有推送；修改都在此设备', {
    v0: Math.ceil(largest / 1024),
    v1: Math.floor(maxBytes / 1024)
  });
}
