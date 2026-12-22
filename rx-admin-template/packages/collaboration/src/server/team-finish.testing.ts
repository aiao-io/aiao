/**
 * @fileoverview 平台存下的 Admin 结果补全成命令入口交回的那一份（ADMIN-US-290 阶段 E2，T21）：平台的结果与回执里主干保护只留修订号
 * （`team-finish.ts` 的 `storedResult()`），全文在同一条命令的审计里。与上移命令的金样比对结果时先补上，另外补不出来的就是差异。
 */
import type { AuditEvent } from '../model.js';

type Result = Record<string, unknown>;

/** 一条命令写下的审计里，结果带着这一项的那一条的取值。 */
function audited(audit: readonly AuditEvent[], key: 'policy' | 'previousStages'): unknown {
  const results = audit.map(event => (event.details as { readonly result: Result }).result);
  const found = results.find(result => Object.hasOwn(result, key));
  if (found === undefined) throw new Error(`no audit of the command records ${key}`);
  return found[key];
}

/**
 * 从同一条命令的审计里补上主干保护的全文：改主干保护补之前的阶段，合并与批准触发的自动合并补合并时的主干保护；其余命令原样。
 *
 * @param stored - 平台的结果或回执里 Admin 的那一份（`adminResultOf()`）
 * @param audit - 这条命令写下的审计
 * @returns 命令入口交回的那一份
 */
export function completeResult(stored: Result, audit: readonly AuditEvent[]): Result {
  if (Object.hasOwn(stored, 'previousVersion')) return { ...stored, previousStages: audited(audit, 'previousStages') };
  if (Object.hasOwn(stored, 'policy')) return { ...stored, policy: audited(audit, 'policy') };
  if (!Object.hasOwn(stored, 'autoMerged')) return stored;
  return { ...stored, autoMerged: completeResult(stored['autoMerged'] as Result, audit) };
}
