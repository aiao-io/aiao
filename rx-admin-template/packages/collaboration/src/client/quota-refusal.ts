/**
 * 超过配额或本人份额时推送被拒（ADMIN-US-248 AC#5、AC#7）：从服务端的拒绝里认出是哪一项超限，写成结果提示与「需要处理」条目共用的说法，
 * 并按角色给出联系对象——持有 manage 的成员看到「配额由部署方设置，请联系部署方提高」（管理员自己也改不了配额），其余成员看到「请联系
 * 管理员」与工作台的管理员名单（取自成员列表）。
 *
 * @remarks
 * 服务端以 `limit` 拒绝、`details` 带 `item`（`versions`、`storage`、`member-versions`、`member-bytes`）、`used` 与 `quota`（`server/quota.ts`
 * 的 `assertQuota()`，并发越线时由 `pg-workspace.ts` 的条件累加给出同样的详情）。单个版本过大等别的 `limit` 不带这些字段，不是这里的事。
 */
import { CollaborationError, type Member, type QuotaItem } from '../model.js';
import type { AttentionContact } from './attention.js';
import { element, withUserContent } from './elements.js';
import { tx } from './translate.js';
import { byteText } from './usage-view.js';

/** 超限的是工作台的配额（主干版本数、存储）还是写入者本人的分支用量份额。 */
export type QuotaScope = 'workbench' | 'member';

/** 一次超过配额的拒绝。 */
export interface QuotaRefusal {
  readonly item: QuotaItem;
  readonly scope: QuotaScope;
  /** 拒绝时的用量 */
  readonly used: number;
  /** 生效的配额或份额 */
  readonly quota: number;
}

/** 联系对象（`quota-contact` 的 `data-contact`）：部署方，或工作台的管理员名单（邮箱，用户内容）。与条目上记下的同形。 */
export type QuotaContact = AttentionContact;

const quotaItems: readonly QuotaItem[] = ['versions', 'storage', 'member-versions', 'member-bytes'];

/** 各项的名称（中文原文，显示前经 `tx()`）。 */
export const quotaItemLabels: Readonly<Record<QuotaItem, string>> = {
  versions: '主干版本数',
  storage: '存储',
  'member-versions': '分支版本数',
  'member-bytes': '分支存储'
};

/**
 * 认出超过配额的拒绝。
 *
 * @param error - 捕获到的错误
 * @returns 超限的项、范围、用量与配额；不是超过配额的拒绝时为 null
 */
export function quotaRefusal(error: unknown): QuotaRefusal | null {
  if (!(error instanceof CollaborationError) || error.code !== 'limit') return null;
  const { item, used, quota } = error.details;
  if (!quotaItems.includes(item as QuotaItem) || typeof used !== 'number' || typeof quota !== 'number') return null;
  const known = item as QuotaItem;
  return { item: known, scope: known.startsWith('member-') ? 'member' : 'workbench', used, quota };
}

/**
 * 一个数量的写法：版本数带「个版本」，字节数按 B、KiB、MiB、GiB。
 *
 * @param item - 哪一项
 * @param value - 数量
 * @returns 已翻译的写法
 */
export function quotaAmount(item: QuotaItem, value: number): string {
  return item === 'storage' || item === 'member-bytes' ? byteText(value) : tx('{v0} 个版本', { v0: value });
}

/**
 * 被拒的原因（中文原文与参数，结果提示与「需要处理」条目共用）：写明哪一项超限、当前用量与配额，修改都在此设备、可以导出修改清单。
 *
 * @param refusal - 超过配额的拒绝
 * @returns 原因模板、参数（数量已带单位）与是产品文案的参数（项的名称）
 */
export function quotaReason(refusal: QuotaRefusal): {
  readonly reason: string;
  readonly values: Readonly<Record<string, string>>;
  readonly terms: Readonly<Record<string, string>>;
} {
  const values = { v1: quotaAmount(refusal.item, refusal.used), v2: quotaAmount(refusal.item, refusal.quota) };
  const terms = { v0: quotaItemLabels[refusal.item] };
  const reason =
    refusal.scope === 'workbench' ?
      '推送被拒：工作台的{v0}已达配额（已用 {v1}，配额 {v2}）。修改都在此设备，可以导出修改清单'
    : '推送被拒：已达你在工作台的分支用量份额（{v0}：已用 {v1}，份额 {v2}）。修改都在此设备，可以导出修改清单';
  return { reason, values, terms };
}

/**
 * 已翻译的原因（结果提示用）。
 *
 * @param refusal - 超过配额的拒绝
 * @returns 一句话
 */
export function quotaMessage(refusal: QuotaRefusal): string {
  const { reason, values, terms } = quotaReason(refusal);
  return tx(reason, { ...values, v0: tx(terms['v0']) });
}

/**
 * 按角色给出的联系对象：持有 manage 时是部署方；否则是工作台里持有 manage 的有效成员。
 *
 * @param manages - 我持有 manage（调用方按功能权限表判定，见 `sync-workbench.ts`）
 * @param members - 工作台的成员列表
 * @returns 联系对象
 */
export function quotaContactOf(
  manages: boolean,
  members: readonly Pick<Member, 'email' | 'permissions' | 'active'>[]
): QuotaContact {
  if (manages) return { kind: 'deployer' };
  const names = members
    .filter(member => member.active && member.permissions.includes('manage'))
    .map(member => member.email);
  return { kind: 'admins', names };
}

/**
 * 联系对象一行（`quota-contact`，带 `data-contact`）：部署方时不列名单；管理员时内含名单，每个名字是用户内容（`quota-contact-admin`）。
 *
 * @param contact - 联系对象
 * @returns 一段文字
 */
export function quotaContactNode(contact: QuotaContact): HTMLElement {
  const node = element('p', '', 'text-sm');
  node.dataset['testid'] = 'quota-contact';
  node.dataset['contact'] = contact.kind === 'deployer' ? 'deployer' : 'admins';
  if (contact.kind === 'deployer') {
    node.textContent = tx('配额由部署方设置，请联系部署方提高');
    return node;
  }
  const line = withUserContent('请联系管理员：{v0}', { v0: contact.names.join(tx('、')) }, 'v0');
  node.append(line);
  return node;
}
