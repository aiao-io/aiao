/**
 * @fileoverview 走平台的命令经组合入口执行时与金样之间有意的差异（ADMIN-US-290 阶段 E2 的 T22，构建计划 §6.2）：只有这里写明的几项。
 * 差异项怎么换进金样、写错或用不上怎么判见 `command-scenarios.testing.ts` 的 `withGoldenDeltas()`。
 *
 * 构建计划 §6.2 准许的另外几项不用写在这里：走平台的命令不写 Admin 的回执、每条命令正好一份平台的回执、重发由平台的回执作答，由
 * `team-golden-path.testing.ts` 的回执条数与 {@link adminReceiptTypes} 核对；平台存的结果里没有的主干保护全文由 `completeResult()` 从审计
 * 补上。
 *
 * HTTP 状态没有比对，这里也不列：带令牌的平台命令，录下的 `status` 由换回来的 Admin 错误码推出（`answerOf()`），不是响应的状态。重放的场景里
 * 平台以 400（`invalid`）、404（`not_found`）与 413（`limit`）拒绝的，命令入口都是 409，金样与录下的因此都写 409；浏览器对这几种只看错误码，
 * 没有差别。响应的真实状态由 `contract.integration.spec.ts` 在 Node 与 Edge 两个入口上核对（其中没有 413），413 由平台的
 * `commit-handler.spec.ts` 核对。
 */
import type pg from 'pg';
import { mergeStorageDeltas, type GoldenDelta } from './command-scenarios.testing.js';

/** 会话里登记数据模式：翻译层不看成员资格就拒绝，不产生请求。 */
const sessionSchema: GoldenDelta = {
  scenario: 'schema',
  step: 'a non-member registers a schema',
  path: ['body', 'message'],
  golden: '当前用户没有操作权限',
  now: '数据模式只由部署登记',
  why: 'plan 6.2: a session schema command is refused by the shared translation before any request, so a non-member gets the same answer as a member'
};

/** 邮箱未验证的成员推送（Admin D-54 第 1 项，待产品负责人确认）：平台在扩展之前就按没有权限拒绝，错误码、状态与写下的行相同。 */
const unverifiedPush: GoldenDelta = {
  scenario: 'up-refuse',
  step: 'a member with an unverified email pushes',
  path: ['body', 'message'],
  golden: '需要已验证的用户身份',
  now: '当前用户没有操作权限',
  why: 'the platform counts a member whose email is not verified as having no access (canWrite) before any hook runs; the production identity never set verified to false, so no user has seen the golden text'
};

/** 经组合入口重放与金样之间的全部差异项：平台的合并版本多出的存储字节，非成员在会话里登记数据模式，邮箱未验证的成员推送。 */
export const teamEntryDeltas: readonly GoldenDelta[] = [...mergeStorageDeltas, sessionSchema, unverifiedPush];

/**
 * Admin 的回执里都有哪几种命令（回执的指纹是请求的规范化文本，含命令名）。
 *
 * @param pool - 刚重放过全部场景的那个库，迁移所有者的连接池
 * @returns 命令名，按字母排序
 */
export async function adminReceiptTypes(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ type: string }>(
    `SELECT DISTINCT fingerprint::jsonb ->> 'type' AS type FROM admin_private.operations ORDER BY type`
  );
  return rows.map(row => row.type);
}
