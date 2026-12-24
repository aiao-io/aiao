/**
 * 推送的版本上限（ADMIN-US-229）：工作树按上限拆分，存版本前拦下无法拆分的超大单条修改与服务端不收的文本。
 *
 * @remarks
 * 条目数取工作树状态的 `entryCount`；字节数把工作树明细按交换记录的单元序列化后估算，口径与 `team-tasks.ts` 的
 * `uploadChunk()` 相同（单个版本连同请求信封不超过 {@link requestBodyLimit}）。两个上限可注入，供用例调小。
 */
import { requestBodyLimit } from '../commit.js';
import type { DataRow, SchemaManifest } from '../model.js';
import { maxChanges, maxTextLength, rowAt, textRefusal, type TextRefusal } from '../records.js';
import { schemaModel } from '../schema.js';
import { fieldText } from './labels.js';
import type { PendingRow, PendingUnit } from './pending-rows.js';
import { recordName } from './pending-text.js';
import type { TeamDatabase } from './team-database.js';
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

/** 一组字段里服务端不收的第一段文本（{@link textRefusal}）。 */
interface RefusedField {
  readonly field: string;
  readonly refusal: TextRefusal;
  readonly length: number;
}
function refusedField(fields: Readonly<Record<string, unknown>> | null): RefusedField | undefined {
  for (const [field, value] of Object.entries(fields ?? {})) {
    const refusal = typeof value === 'string' ? textRefusal(value) : null;
    if (refusal) return { field, refusal, length: (value as string).length };
  }
  return undefined;
}

/**
 * 有没有服务端不收的文本（ADMIN-US-229 AC#7）：字段或说明超过 {@link maxTextLength} 个字符，或里面有存不下的字符。与服务端解析版本用的是
 * 同一条规则（{@link textRefusal}）。存成版本之后内容改不了，这样的版本永远推不上去，所以在存版本之前拦下，写明是哪条记录的哪个字段。
 *
 * @param rows - 待推送清单（一条记录一行，{@link foldPending} 折过的净变更）
 * @param message - 版本的说明
 * @param schema - 数据模式清单；没有时字段写原名
 * @param now - 收不下的那条记录此刻的字段：只改了几个字段的，标题不在变更里，从这里取
 * @returns 已翻译的原因；都收得下为 null
 */
export function refusedReason(
  rows: readonly PendingRow[],
  message: string,
  schema: SchemaManifest | undefined,
  now: DataRow['fields'] | null = null
): string | null {
  const row = rows.find(hasRefused);
  if (row) return refusedRowText(row, schema, now);
  const refusal = textRefusal(message);
  if (refusal === 'characters') return tx('版本说明里有云端存不下的字符：重新填写之后再试；修改都在此设备');
  if (refusal === 'long')
    return tx('版本说明有 {v0} 个字符，最多 {v1} 个：改短之后再试；修改都在此设备', {
      v0: message.length,
      v1: maxTextLength
    });
  return null;
}

/**
 * 同 {@link refusedReason}，收不下时先从库里读出那条记录此刻的字段，提示里写它的标题。
 *
 * @param database - 团队库（停在这些修改所在的分支上）
 * @param rows - 待推送清单
 * @param message - 版本的说明
 * @param schema - 数据模式清单
 */
export async function refusedPush(
  database: Pick<TeamDatabase, 'readRecords'>,
  rows: readonly PendingRow[],
  message: string,
  schema: SchemaManifest | undefined
): Promise<string | null> {
  const row = rows.find(hasRefused);
  const fields =
    row && schema ?
      schemaModel(schema)
        .entity(row.entity)
        ?.fields.map(field => field.name)
    : undefined;
  if (!row || !fields) return refusedReason(rows, message, schema);
  const found = await database.readRecords(row.entity, [row.recordId], fields);
  return refusedReason(rows, message, schema, rowAt(found, row.recordId)?.fields);
}

const hasRefused = (row: PendingRow): boolean => !!(refusedField(row.after) ?? refusedField(row.before));

/** 一条记录收不下时的写法：先说改后的取值，改后的收得下时说改之前的。 */
function refusedRowText(row: PendingRow, schema: SchemaManifest | undefined, now: DataRow['fields'] | null): string {
  const after = refusedField(row.after);
  const found = (after ?? refusedField(row.before))!;
  const names = namesOf(row, found.field, schema, now);
  if (!after)
    return tx(
      '「{v0}」的「{v1}」原来的内容云端收不下（最多 {v2} 个字符），对它的修改推送不上去：请联系管理员处理云端原来的内容；修改都在此设备',
      { ...names, v2: maxTextLength }
    );
  if (found.refusal === 'characters')
    return tx('「{v0}」的「{v1}」里有云端存不下的字符：重新填写这一项之后再试；修改都在此设备', names);
  return tx('「{v0}」的「{v1}」有 {v2} 个字符，最多 {v3} 个：改短之后再试；修改都在此设备', {
    ...names,
    v2: found.length,
    v3: maxTextLength
  });
}

/** 提示里记录名最多写多少个字符：过长的可能就是标题字段自己。 */
const nameLength = 40;
/** 提示里的记录名（用户内容）与已翻译的字段标签。 */
function namesOf(
  row: PendingRow,
  field: string,
  schema: SchemaManifest | undefined,
  now: DataRow['fields'] | null
): { v0: string; v1: string } {
  const name = recordName(row, schema, [{ ...row, before: null, after: now }]);
  return {
    v0: name.length > nameLength ? `${name.slice(0, nameLength).toWellFormed()}…` : name,
    v1: schema ? tx(fieldText(schema, row.entity, field)) : field
  };
}

/**
 * 已存成的版本是不是服务端不收的（{@link refusedReason} 的同一条规则）：旧应用存版本之前没有核对，这样的版本与它之后的版本都推不上去。
 *
 * @param version - 版本的说明与变更
 * @returns 说明或任一处变更的改前、改后收不下
 */
export function refusedVersion(version: { readonly message: string; readonly units: readonly PendingUnit[] }): boolean {
  return (
    textRefusal(version.message) !== null ||
    version.units.some(unit => refusedField(unit.patch) ?? refusedField(unit.inversePatch))
  );
}
