/**
 * @fileoverview 平台存下的 Admin 结果补全成命令入口交回的那一份（ADMIN-US-290 阶段 E2，T21）：平台的结果与回执里主干保护没有阶段，只有
 * 修订号与要不要保留批准（`team-finish.ts` 的 `storedResult()`），全文在同一条命令的审计里。与走平台的命令的金样比对结果时先补上，另外
 * 补不出来的就是差异；存下的几项先与审计里的核对，不同就报错，不会被补上的全文盖过去。
 */
import { isDeepStrictEqual } from 'node:util';
import type { Audit, Policy } from '../model.js';

type Result = Record<string, unknown>;

/** 一条命令写下的审计里，结果带着这一项的那一条的取值。 */
function audited(audit: readonly Audit[], key: 'policy' | 'previousStages'): unknown {
  const results = audit.map(event => (event.details as { readonly result: Result }).result);
  const found = results.find(result => Object.hasOwn(result, key));
  if (found === undefined) throw new Error(`no audit of the command records ${key}`);
  return found[key];
}

/** 合并时的主干保护全文，取自审计；存下的那一份必须正好是它去掉阶段。 */
function fullPolicy(stored: unknown, audit: readonly Audit[]): Policy {
  const policy = audited(audit, 'policy') as Policy;
  const kept = Object.fromEntries(Object.entries(policy).filter(([name]) => name !== 'stages'));
  if (!isDeepStrictEqual(stored, kept))
    throw new Error(`the stored merge policy is ${JSON.stringify(stored)}, the audit records ${JSON.stringify(kept)}`);
  return policy;
}

/**
 * 从同一条命令的审计里补上主干保护的全文：改主干保护补之前的阶段，合并与批准触发的自动合并补合并时的主干保护；其余命令原样。
 *
 * @param stored - 平台的结果或回执里 Admin 的那一份（`adminResultOf()`）
 * @param audit - 这条命令写下的审计
 * @returns 命令入口交回的那一份
 * @throws Error 存下的主干保护与审计里去掉阶段的那一份不同
 */
export function completeResult(stored: Result, audit: readonly Audit[]): Result {
  if (Object.hasOwn(stored, 'previousVersion')) return { ...stored, previousStages: audited(audit, 'previousStages') };
  if (Object.hasOwn(stored, 'policy')) return { ...stored, policy: fullPolicy(stored['policy'], audit) };
  if (!Object.hasOwn(stored, 'autoMerged')) return stored;
  return { ...stored, autoMerged: completeResult(stored['autoMerged'] as Result, audit) };
}
