/**
 * 审计事件文案登记表（ADMIN-US-259）：以审计的动作名为键，每项给出类别与一个渲染函数，把一条审计事件写成看得懂的一句话。
 *
 * @remarks
 * 登记表的键恰好是完备性的全集：走两种命令入口的全部命令类型（`team-commands/families.ts`），减去不写审计的命令（订阅与标记通知已读），
 * 加上不经命令产生的审计动作（初始化）。新增命令而不登记，类型检查与 `audit-text.spec.ts` 的完备性测试都失败。读到登记表里没有的
 * 动作（新服务端先于新前端上线时会出现）原样呈现为「未登记的事件」加动作名，不吞条目——这不是兜底：漏登记在合入之前就被完备性测试挡住。
 * 句子里的用户录入内容（分支名、变更请求标题、理由、邮箱）原样显示、带 `data-user-content`；评论正文不进句子（步骤三起审计详情里也没有）。
 * 对象名称先取事件里记下的名称（命令自带的名称与标题、改名前后的值，以及写入时的快照 `details.snapshot`），其次取当前已读到的名称，都没有时
 * 显示短标识；改前的值只在事件里有时才写（升级前写下的事件没有）。人：有效成员写当前邮箱，已不在成员列表里的写写入时记下的脱敏邮箱
 * （操作者另标「已离开」），升级前没有记下的写「已离开的成员」加短标识；受邀人只有脱敏邮箱。
 */
import { protectionLevelWords } from '../glossary.js';
import type {
  Audit,
  EngineCommand,
  Member,
  MemberAction,
  OverridePlace,
  Permission,
  PullRequest,
  Stage,
  Task
} from '../model.js';
import { permissions } from '../model.js';
import { protectionOf, type ProtectionLevel } from '../protection.js';
import { roleIds, roleLabel, roleOf, type Role } from '../roles.js';
import { code, element, userElement } from './elements.js';
import { shortId } from './format.js';
import type { IconName } from './icons.js';
import { tx } from './translate.js';
import { byteText } from './usage-view.js';

/** 审计的六个类别（客户端概念，筛选时展开成动作名清单）。 */
export type AuditCategory = 'workbench' | 'members' | 'branches' | 'requests' | 'main' | 'discussion';

/** 六个类别，按侧栏筛选里的顺序。 */
export const auditCategories: readonly AuditCategory[] = Object.freeze([
  'workbench',
  'members',
  'branches',
  'requests',
  'main',
  'discussion'
] as const);

/** 类别的名称（中文原文，经词条表翻译）。 */
export const auditCategoryLabels: Readonly<Record<AuditCategory, string>> = Object.freeze({
  workbench: '工作台',
  members: '成员与邀请',
  branches: '分支',
  requests: '变更请求与审核',
  main: '进入主干',
  discussion: '讨论'
});

/**
 * 要登记文案的审计动作：写审计的引擎命令（订阅与标记通知已读之外的全部命令）、成员与邀请动作（ADMIN-US-290 阶段 M 起由平台成员表与
 * 邀请表上的触发器写审计），以及初始化、设置配额与部署方加成员。
 */
export type AuditAction =
  Exclude<EngineCommand['type'], 'subscribe' | 'read_notice'> | MemberAction | 'bootstrap' | 'set_quota' | 'add_member';

/** 渲染所需的上下文：成员（解析人名）、当前用户，以及当前已读到的变更请求与分支（解析对象名称）。 */
export interface AuditContext {
  readonly members: readonly Pick<Member, 'id' | 'email'>[];
  readonly user?: { readonly id: string; readonly email: string } | null;
  readonly prs: readonly Pick<PullRequest, 'id' | 'title'>[];
  readonly tasks: readonly Pick<Task, 'id' | 'name'>[];
}

/** 句子里的一个取值：已翻译的产品文案，或原样显示的用户内容（`user`）。 */
export interface AuditValue {
  readonly text: string;
  readonly user: boolean;
}

/** 一句话：词条模板（中文原文）与各占位符的取值。 */
export interface AuditSentence {
  readonly template: string;
  readonly values: Readonly<Record<string, AuditValue>>;
}

/** 改前与改后；改前为 null 表示事件里没有记下（升级前写下的事件）。 */
export interface AuditChange {
  readonly from: AuditValue | null;
  readonly to: AuditValue;
}

/** 一条事件的呈现：是否已登记、类别、句子、改前与改后，以及整句的纯文本（已翻译）。 */
export interface AuditDescription {
  readonly action: string;
  readonly registered: boolean;
  readonly category: AuditCategory | null;
  readonly sentence: AuditSentence;
  readonly change: AuditChange | null;
  readonly text: string;
}

/** 登记表的一项：类别与渲染函数。 */
export interface AuditEntryText {
  readonly category: AuditCategory;
  readonly render: (event: Audit, context: AuditContext) => AuditRendered;
}

/** 渲染函数的结果：句子，以及可选的改前与改后。 */
export interface AuditRendered {
  readonly sentence: AuditSentence;
  readonly change?: AuditChange;
}

/** 事件里提到的一个人的呈现：有效成员（当前邮箱）、写入时记下了称呼的已离开成员（脱敏邮箱），或没有记下称呼的已离开成员。 */
export interface AuditPerson {
  readonly text: string;
  readonly state: 'member' | 'departed' | 'departed-unknown';
}

/** 操作者的呈现：在 {@link AuditPerson} 之外还可能是部署身份，或拒绝邀请的受邀人。 */
export interface AuditActor {
  readonly text: string;
  readonly state: AuditPerson['state'] | 'deploy' | 'invitee';
  /** 部署身份这次运行的标识（技术详情里列出） */
  readonly run?: string;
}

/** 句子与改前改后之间的连接（经词条表：中文是全角冒号，英文是冒号加空格）。 */
const joint = '{v0}：{v1}';

/** 部署身份的执行者标识前缀（ADMIN-US-248 定下写法）。 */
const deployPrefix = 'deploy:';

/** 主干保护三档的档名（取自术语表）。 */
const levelNames: Readonly<Record<ProtectionLevel, string>> = Object.freeze({
  none: protectionLevelWords.none.zh,
  review: protectionLevelWords.review.zh,
  staged: protectionLevelWords.stages.zh
});

/** 技术详情里列出的对象标识键（命令字段与结果里的）。 */
const objectKeys = [
  'id',
  'taskId',
  // 接替的被接替分支与新旧起点（ADMIN-US-257 AC#3：审计写明原分支与接替分支、原起点与新起点，标识只进技术详情）
  'succeededFrom',
  'previousBase',
  'base',
  'prId',
  'threadId',
  'commentId',
  'userId',
  'reviewerId',
  'candidateId',
  'invitationId'
];

const user = (text: string): AuditValue => ({ text, user: true });
const product = (text: string): AuditValue => ({ text: tx(text), user: false });
const said = (template: string, values: Record<string, AuditValue> = {}, change?: AuditChange): AuditRendered => ({
  sentence: { template, values },
  ...(change ? { change } : {})
});

/** 对象里的一个键：是普通对象时取它，否则为 null。 */
function recordOf(record: unknown, key: string): Record<string, unknown> | null {
  if (typeof record !== 'object' || record === null) return null;
  const value = (record as Record<string, unknown>)[key];
  return typeof value === 'object' && value !== null && !Array.isArray(value) ?
      (value as Record<string, unknown>)
    : null;
}
/** 对象里的一个文本键；不是文本时为 null。 */
function textOf(record: unknown, key: string): string | null {
  if (typeof record !== 'object' || record === null) return null;
  const value = (record as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}
const resultOf = (event: Audit) => recordOf(event.details, 'result');
/** 写入时记下的快照（`AuditSnapshot`，步骤三起写入；升级前的事件没有）里的一项。 */
const recorded = (event: Audit, key: string) => textOf(recordOf(event.details, 'snapshot'), key);

/** 一组合法的权限；不是权限集合时为 null。 */
function permissionsOf(value: unknown): Permission[] | null {
  if (!Array.isArray(value)) return null;
  return value.every(item => (permissions as readonly unknown[]).includes(item)) ? (value as Permission[]) : null;
}
/** 权限集合对应的角色名（不等于任何预设时是「自定义」）。 */
function roleValue(value: unknown): AuditValue | null {
  const granted = permissionsOf(value);
  return granted ? product(roleLabel(roleOf(granted))) : null;
}
/** 档位对应的档名；不认识的取值为 null。 */
function levelValue(level: string | null): AuditValue | null {
  return level !== null && Object.hasOwn(levelNames, level) ? product(levelNames[level as ProtectionLevel]) : null;
}
/** 由阶段配置推导的档名（升级前的主干保护事件结果里没有档位，命令里的阶段就是改后的配置）。 */
function stagesValue(value: unknown): AuditValue | null {
  return Array.isArray(value) ? product(auditProtectionName(value as Stage[])) : null;
}
/**
 * 一份阶段配置对应的主干保护档名（未翻译的中文原文，取自术语表；合并追溯写「当时的主干保护修订与档」用）。
 *
 * @param stages - 审批阶段
 * @returns 档名原文
 */
export function auditProtectionName(stages: readonly Stage[]): string {
  return levelNames[protectionOf(stages)];
}
/** 没有名称时显示的短标识；事件里连标识都没有记下时写一个占位横线。 */
const idValue = (id: string | null): AuditValue => user(id ? shortId(id) : '—');

/** 分支的名称：事件里记下的名称，其次是当前已读到的名称，都没有时是短标识。 */
function branchValue(context: AuditContext, id: string | null, name: string | null): AuditValue {
  const known = name ?? context.tasks.find(task => task.id === id)?.name;
  return known ? user(known) : idValue(id);
}
/** 变更请求的名称（标题）：规则同 {@link branchValue}。 */
function requestValue(context: AuditContext, id: string | null, title: string | null): AuditValue {
  const known = title ?? context.prs.find(pr => pr.id === id)?.title;
  return known ? user(known) : idValue(id);
}
/** 有效成员（或当前用户）；解析不到为 undefined。 */
function personOf(context: AuditContext, id: string | null) {
  return context.members.find(member => member.id === id) ?? (context.user?.id === id ? context.user : undefined);
}
/**
 * 事件里提到的一个人（操作者、角色调整与移出的对象、被撤销阻塞意见的审核者、合并追溯里的批准人等）：有效成员（或当前用户）显示当前邮箱；
 * 已不在成员列表里时显示写入时记下的脱敏邮箱（`recorded`，步骤三起写入），升级前没有记下的显示「已离开的成员」加短标识，不显示裸标识。
 *
 * @param context - 成员与当前用户
 * @param id - 成员标识；事件里没有记下时为 null
 * @param recorded - 写入时记下的脱敏邮箱；没有时为 null
 * @returns 称呼与状态
 */
export function auditPerson(context: AuditContext, id: string | null, recorded: string | null): AuditPerson {
  const person = personOf(context, id);
  if (person) return { text: person.email, state: 'member' };
  if (recorded) return { text: recorded, state: 'departed' };
  return { text: tx('已离开的成员 {v0}', { v0: idValue(id).text }), state: 'departed-unknown' };
}
/** 句子里的一个人（{@link auditPerson}）：邮箱是用户内容，「已离开的成员」是产品文案。 */
function personValue(context: AuditContext, id: string | null, recorded: string | null): AuditValue {
  const person = auditPerson(context, id, recorded);
  return { text: person.text, user: person.state !== 'departed-unknown' };
}
/** 快照里记下的角色（邀请的四种事件）对应的角色名；认不出时为 null。 */
function recordedRole(event: Audit): AuditValue | null {
  const role = recorded(event, 'role');
  return role !== null && (role === 'custom' || (roleIds as readonly string[]).includes(role)) ?
      product(roleLabel(role as Role))
    : null;
}
/** 邀请的创建：受邀人（写入时的脱敏邮箱）与角色（命令里的权限），各有各的写法；升级前的事件没有受邀人。 */
function inviteSentence(event: Audit): AuditRendered {
  const invitee = recorded(event, 'invitee');
  const role = roleValue(event.details['permissions']);
  if (invitee === null) return role ? said('创建了邀请，角色为 {v0}', { v0: role }) : said('创建了邀请');
  return role ?
      said('邀请了 {v0}，角色为 {v1}', { v0: user(invitee), v1: role })
    : said('邀请了 {v0}', { v0: user(invitee) });
}
/** 邀请的撤销：受邀人与角色取自写入时的快照。 */
function revokeSentence(event: Audit): AuditRendered {
  const invitee = recorded(event, 'invitee');
  const role = recordedRole(event);
  if (invitee === null) return said('撤销了一条邀请');
  return role ?
      said('撤销了对 {v0} 的邀请，角色为 {v1}', { v0: user(invitee), v1: role })
    : said('撤销了对 {v0} 的邀请', { v0: user(invitee) });
}
/** 事件所属变更请求（`prId`）的名称。 */
const prOf = (event: Audit, context: AuditContext) =>
  requestValue(context, textOf(event.details, 'prId'), recorded(event, 'request'));
/**
 * 评论类事件所在的变更请求（AC#9「谁在哪条讨论里」）：写入时记下的标题，其次按详情或结果里的变更请求标识取当前已读到的标题，再不然是短标识；
 * 回复与编辑评论只带讨论标识，升级前写下、没有快照的这两种为 null（句子只写做了什么）。
 */
function threadRequestOf(event: Audit, context: AuditContext): AuditValue | null {
  const id = textOf(event.details, 'prId') ?? textOf(resultOf(event), 'prId');
  const title = recorded(event, 'request');
  return id === null && title === null ? null : requestValue(context, id, title);
}
/** 评论类的一句：知道在哪条变更请求里时用带变更请求的写法，否则用只写做了什么的写法。 */
function inRequest(event: Audit, context: AuditContext, named: string, bare: string): AuditRendered {
  const request = threadRequestOf(event, context);
  return request ? said(named, { v0: request }) : said(bare);
}
/** 事件所属分支（`taskId`）的名称。 */
const taskOf = (event: Audit, context: AuditContext) =>
  branchValue(context, textOf(event.details, 'taskId'), recorded(event, 'branch'));
/** 改名、归档、恢复与删除的分支名称：结果里的改前名称就是当时的名称。 */
const stateTaskOf = (event: Audit, context: AuditContext) =>
  branchValue(
    context,
    textOf(event.details, 'taskId'),
    textOf(recordOf(resultOf(event), 'before'), 'name') ?? recorded(event, 'branch')
  );

/** 移交结果里记下的某个人（原所有者或接收方，ADMIN-US-254）。 */
const transferPerson = (event: Audit, context: AuditContext, key: 'fromId' | 'toId') =>
  personValue(context, textOf(resultOf(event), key), null);

const workbench = (render: AuditEntryText['render']): AuditEntryText => ({ category: 'workbench', render });
const people = (render: AuditEntryText['render']): AuditEntryText => ({ category: 'members', render });
const branches = (render: AuditEntryText['render']): AuditEntryText => ({ category: 'branches', render });
const requests = (render: AuditEntryText['render']): AuditEntryText => ({ category: 'requests', render });
const main = (render: AuditEntryText['render']): AuditEntryText => ({ category: 'main', render });
const discussion = (render: AuditEntryText['render']): AuditEntryText => ({ category: 'discussion', render });

/** 加为成员，写明角色；角色读不出时只写加了谁。 */
function addedSentence(event: Audit, target: AuditValue): AuditRendered {
  const role = roleValue(event.details['permissions']);
  return role ?
      said('把 {v0} 加为成员，角色为 {v1}', { v0: target, v1: role })
    : said('把 {v0} 加为成员', { v0: target });
}
/**
 * 角色调整：移出、首次加为成员、重新启用（写明新角色）或改角色（写明改前与改后）。成员行的代次从 0 起，当过成员的至少是 1：
 * 改之前停用且代次为 0 的从没当过成员（宿主先插一条停用的成员行再授权）。
 */
function memberSentence(event: Audit, context: AuditContext): AuditRendered {
  const target = personValue(context, textOf(event.details, 'userId'), recorded(event, 'member'));
  if (event.details['active'] === false) return said('把 {v0} 移出了工作台', { v0: target });
  const result = resultOf(event);
  const to = roleValue(event.details['permissions']);
  const change = to ? { from: roleValue(result?.['previousPermissions']), to } : undefined;
  if (result?.['previousActive'] === false && event.details['expectedGeneration'] === 0)
    return addedSentence(event, target);
  if (result?.['previousActive'] === false)
    return said('重新启用了 {v0}', { v0: target }, change ? { from: null, to: change.to } : undefined);
  return said('调整了 {v0} 的角色', { v0: target }, change);
}
/** 变更请求状态：送审、撤回送审或关闭；撤回与关闭带走了自动合并时写明是谁开启的（ADMIN-US-263）。 */
function stateSentence(event: Audit, context: AuditContext): AuditRendered {
  const status = textOf(event.details, 'status');
  const values = { v0: prOf(event, context) };
  const cleared = clearedBy(event, context, 'autoMergeCleared');
  if (status === 'review') return said('送审了变更请求 {v0}', values);
  if (status === 'draft' && cleared)
    return said('撤回了变更请求 {v0} 的送审，{v1} 开启的自动合并随之关闭', { ...values, v1: cleared });
  if (status === 'draft') return said('撤回了变更请求 {v0} 的送审', values);
  if (status === 'closed' && cleared)
    return said('关闭了变更请求 {v0}，{v1} 开启的自动合并随之关闭', { ...values, v1: cleared });
  if (status === 'closed') return said('关闭了变更请求 {v0}', values);
  return said('更改了变更请求 {v0} 的状态', values);
}
/** 结果里记下的自动合并失效或关闭（ADMIN-US-263）的开启者；没有时为 null。 */
function clearedBy(
  event: Audit,
  context: AuditContext,
  key: 'autoMergeCleared' | 'autoMergeLapsed'
): AuditValue | null {
  const change = recordOf(resultOf(event), key);
  return change === null ? null : personValue(context, textOf(change, 'by'), null);
}
/** 批准时复核不过的自动合并（ADMIN-US-263 AC#6）：开启者已没有合并权，或来源有新版本。 */
function lapsedSentence(event: Audit, context: AuditContext, values: Record<string, AuditValue>): AuditRendered | null {
  const by = clearedBy(event, context, 'autoMergeLapsed');
  if (by === null) return null;
  const reason = textOf(recordOf(resultOf(event), 'autoMergeLapsed'), 'reason');
  return reason === 'source-updated' ?
      said('批准了变更请求 {v0}，{v1} 开启的自动合并因来源有新版本而失效', { ...values, v1: by })
    : said('批准了变更请求 {v0}，{v1} 开启的自动合并因开启者已没有合并权而失效', { ...values, v1: by });
}
/** 合并：普通合并、批准并合并，或批准到位时按开启者的自动合并（ADMIN-US-263，结果的 `trigger` 与合并人）。 */
function mergeSentence(event: Audit, context: AuditContext): AuditRendered {
  const values = { v0: prOf(event, context) };
  const result = resultOf(event);
  const previews = result?.['approvalPreviews'];
  const merged = textOf(result, 'candidateId');
  const carried =
    Array.isArray(previews) ?
      previews.flatMap(preview => {
        const original = textOf(preview, 'originalCandidateId');
        return original && original !== merged ? [original] : [];
      })
    : [];
  const trigger = textOf(result, 'trigger');
  if (merged && carried.length) {
    const previews = {
      ...values,
      v1: { text: [...new Set(carried)].map(shortId).join(tx('、')), user: false },
      v2: { text: shortId(merged), user: false }
    };
    if (trigger === 'approve_merge')
      return said('批准并合并了变更请求 {v0}。沿用预览 {v1} 上的批准，合并采用预览 {v2}', previews);
    if (trigger === 'auto_merge')
      return said('变更请求 {v0} 已按 {v3} 开启的设置自动合并。沿用预览 {v1} 上的批准，合并采用预览 {v2}', {
        ...previews,
        v3: personValue(context, textOf(result, 'mergedBy'), null)
      });
    return said('沿用预览 {v1} 上的批准，以预览 {v2} 合并变更请求 {v0}', previews);
  }
  if (trigger === 'approve_merge') return said('批准并合并了变更请求 {v0}', values);
  if (trigger !== 'auto_merge') return said('把变更请求 {v0} 合并到主干', values);
  const by = personValue(context, textOf(resultOf(event), 'mergedBy'), null);
  return said('批准到位，按 {v1} 开启的自动合并把变更请求 {v0} 合并到主干', { ...values, v1: by });
}
/** 自动合并的开关（ADMIN-US-263 AC#6）：开启、关闭自己开启的，或关闭别人开启的（写明开启者）。 */
function autoMergeSentence(event: Audit, context: AuditContext): AuditRendered {
  const values = { v0: prOf(event, context) };
  if (event.details['enabled'] === true) return said('为变更请求 {v0} 开启了通过后自动合并', values);
  const by = textOf(resultOf(event), 'by');
  if (by === null || by === event.actorId) return said('关闭了变更请求 {v0} 的自动合并', values);
  return said('关闭了 {v1} 为变更请求 {v0} 开启的自动合并', { ...values, v1: personValue(context, by, null) });
}
/** 审核结论：批准，或退回修改（有理由时写明）。 */
function reviewSentence(event: Audit, context: AuditContext): AuditRendered {
  const values = { v0: prOf(event, context) };
  const lapsed = lapsedSentence(event, context, values);
  if (lapsed) return lapsed;
  if (event.details['decision'] === 'approve') return said('批准了变更请求 {v0}', values);
  const reason = textOf(event.details, 'reason');
  return reason ?
      said('把变更请求 {v0} 退回修改，理由：{v1}', { ...values, v1: user(reason) })
    : said('把变更请求 {v0} 退回修改', values);
}

/** 配额的一项取值：正整数按项写成版本数或字节数，null 是部署级默认值；不是这两种（升级前或损坏的详情）时为 null。 */
function quotaValue(value: unknown, unit: 'versions' | 'storage'): AuditValue | null {
  if (value === null) return product('部署默认值');
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return null;
  return { text: unit === 'storage' ? byteText(value) : value.toLocaleString('en-US'), user: false };
}
/**
 * 部署方设置工作台的配额（ADMIN-US-248，AC#2）：写明版本数与存储配额各自的改前与改后（详情的 `before`、`after`，null 读作部署默认值）；
 * 详情里缺了任何一项时只写设置了配额。
 */
function quotaSentence(event: Audit): AuditRendered {
  const before = recordOf(event.details, 'before');
  const after = recordOf(event.details, 'after');
  const values = [
    quotaValue(before?.['versions'], 'versions'),
    quotaValue(after?.['versions'], 'versions'),
    quotaValue(before?.['storage'], 'storage'),
    quotaValue(after?.['storage'], 'storage')
  ];
  if (!before || !after || values.some(value => value === null)) return said('设置了工作台的配额');
  const [v0, v1, v2, v3] = values as AuditValue[];
  return said('设置了工作台的配额：版本数 {v0} → {v1}，存储配额 {v2} → {v3}', { v0, v1, v2, v3 });
}
/**
 * 接替登记（ADMIN-US-256、ADMIN-US-257）：带着进行中的变更请求时写明它改指到了更新后的分支（结果的 `prId`，接替分支与被接替分支同名）。
 * 逐处的「覆盖了主干的更新」不进句子，由 {@link auditOverrides} 交给审计页列在句子下面。
 */
function succeedSentence(event: Audit, context: AuditContext): AuditRendered {
  const branch = taskOf(event, context);
  const prId = textOf(resultOf(event), 'prId');
  if (prId === null) return said('更新了分支 {v0}，在新的主干起点上接着做', { v0: branch });
  return said('更新了分支 {v0}，变更请求 {v1} 随之改指到更新后的这条分支', {
    v0: branch,
    v1: requestValue(context, prId, recorded(event, 'request'))
  });
}

/** 接替条目的留痕（{@link auditOverrides}）：两个处数与逐处的覆盖位置。 */
export interface AuditOverrides {
  /** 写入时记下的覆盖位置（至多 `auditOverrideLimit` 处；ADMIN-US-259 收尾之前写下的接替没有，为空） */
  readonly places: readonly OverridePlace[];
  /** 覆盖了主干的更新的总处数（结果的 `overrides`） */
  readonly total: number;
  /** 与更新前不一致的处数（结果的 `mismatches`） */
  readonly mismatches: number;
}

/** 一处覆盖位置；形状不对（升级前或损坏的详情）时为 null。 */
function placeOf(value: unknown): OverridePlace | null {
  if (typeof value !== 'object' || value === null) return null;
  const recordId = textOf(value, 'recordId');
  const entity = textOf(value, 'entity');
  const field = (value as Record<string, unknown>)['field'];
  if (recordId === null || entity === null || (field !== null && typeof field !== 'string')) return null;
  return { recordId, entity, field, title: textOf(value, 'title'), value: textOf(value, 'value') };
}

/**
 * 接替条目的留痕（ADMIN-US-257 AC#3、ADMIN-US-259 AC#2）：覆盖了主干的更新与与更新前不一致的处数，以及结果里逐处记下的覆盖位置（写入时的
 * 记录名称两部分）。不是接替、或结果里没有两个处数（ADMIN-US-257 步骤三之前写下的接替）时为 null；只有处数、没有逐处位置（ADMIN-US-259
 * 收尾之前写下的）时位置为空。
 *
 * @param event - 审计事件
 * @returns 两个处数与覆盖位置，或 null
 */
export function auditOverrides(event: Audit): AuditOverrides | null {
  if (event.action !== 'succeed') return null;
  const result = resultOf(event);
  const total = result?.['overrides'];
  const mismatches = result?.['mismatches'];
  if (typeof total !== 'number' || typeof mismatches !== 'number') return null;
  const listed = result?.['overridden'];
  const places = Array.isArray(listed) ? listed.map(placeOf).filter(place => place !== null) : [];
  return { places, total, mismatches };
}

/**
 * 事件文案登记表：键恰好是完备性的全集（见文件头）。类别：工作台是初始化、主干保护与数据模式；成员与邀请是邀请的创建、撤销、接受与拒绝、
 * 角色调整与退出；分支是新建、推送、另存、更新（接替登记）、改名、归档、恢复与删除；变更请求与审核是创建、送审、改状态、刷新合并预览、
 * 审核结论与撤销阻塞意见；进入主干是合并与一键合并到主干；讨论是评论、回复、编辑与处理讨论。
 */
export const auditRegistry: Readonly<Record<AuditAction, AuditEntryText>> = Object.freeze({
  bootstrap: workbench(event => {
    const level = levelValue(textOf(event.details, 'protection'));
    return level ? said('初始化了工作台，主干保护为 {v0}', { v0: level }) : said('初始化了工作台');
  }),
  // 部署方设置工作台的配额（ADMIN-US-248，不经命令产生）：执行者是部署身份，显示为「部署方」
  set_quota: workbench(quotaSentence),
  policy: workbench(event => {
    const result = resultOf(event);
    const to = levelValue(textOf(result, 'to')) ?? stagesValue(event.details['stages']);
    const change = to ? { from: levelValue(textOf(result, 'from')), to } : undefined;
    if (result?.['keepApprovals'] === true && result['previousKeepApprovals'] === false)
      return said('修改了主干保护，并开启保留批准', {}, change);
    if (result?.['keepApprovals'] === false && result['previousKeepApprovals'] === true)
      return said('修改了主干保护，并关闭保留批准', {}, change);
    return said('修改了主干保护', {}, change);
  }),
  schema: workbench(event => {
    const version = resultOf(event)?.['schemaVersion'];
    return typeof version === 'number' ?
        said('登记了数据模式版本 {v0}', { v0: { text: String(version), user: false } })
      : said('登记了新的数据模式版本');
  }),
  invite: people(inviteSentence),
  revoke_invite: people(revokeSentence),
  accept_invite: people(event => {
    const role = recordedRole(event);
    return role ? said('接受邀请，以 {v0} 加入了工作台', { v0: role }) : said('接受邀请，加入了工作台');
  }),
  // 拒绝的人是受邀人本人，称呼在操作者处（写入时的脱敏邮箱）
  decline_invite: people(event => {
    const role = recordedRole(event);
    return role ? said('拒绝了邀请，角色为 {v0}', { v0: role }) : said('拒绝了邀请');
  }),
  member: people(memberSentence),
  leave: people(() => said('退出了工作台')),
  // 部署方把已有账号直接加为成员（不经命令产生）：执行者是部署身份，显示为「部署方」
  add_member: people((event, context) =>
    addedSentence(event, personValue(context, textOf(event.details, 'userId'), recorded(event, 'member')))
  ),
  task: branches((event, context) =>
    said('新建了分支 {v0}', {
      v0: branchValue(context, textOf(event.details, 'id'), textOf(event.details, 'name'))
    })
  ),
  upload: branches((event, context) => {
    const register = recordOf(event.details, 'register');
    const name = branchValue(
      context,
      textOf(event.details, 'taskId'),
      textOf(register, 'name') ?? recorded(event, 'branch')
    );
    if (register) return said('首次推送了分支 {v0}', { v0: name });
    const cleared = clearedBy(event, context, 'autoMergeCleared');
    return cleared ?
        said('向分支 {v0} 推送了新版本，{v1} 开启的自动合并因来源有新版本而关闭', { v0: name, v1: cleared })
      : said('向分支 {v0} 推送了新版本', { v0: name });
  }),
  fork: branches((event, context) =>
    said('把分支 {v1} 另存为新分支 {v0}', {
      v0: branchValue(context, textOf(event.details, 'id'), textOf(event.details, 'name')),
      v1: taskOf(event, context)
    })
  ),
  succeed: branches(succeedSentence),
  rename_task: branches(event => {
    const result = resultOf(event);
    const before = textOf(recordOf(result, 'before'), 'name');
    const after = textOf(recordOf(result, 'after'), 'name') ?? textOf(event.details, 'name');
    const change = after === null ? undefined : { from: before === null ? null : user(before), to: user(after) };
    return said('给分支改了名', {}, change);
  }),
  archive_task: branches((event, context) => said('归档了分支 {v0}', { v0: stateTaskOf(event, context) })),
  restore_task: branches((event, context) => said('恢复了分支 {v0}', { v0: stateTaskOf(event, context) })),
  delete_task: branches((event, context) => said('删除了分支 {v0}', { v0: stateTaskOf(event, context) })),
  // 移交（ADMIN-US-254）：可读文案的细化归 ADMIN-US-259，这里写明分支与原所有者、接收方
  transfer_task: branches((event, context) =>
    resultOf(event)?.['accepted'] === true ?
      said('把分支 {v0} 从 {v1} 移交给了自己', {
        v0: taskOf(event, context),
        v1: transferPerson(event, context, 'fromId')
      })
    : said('发起把分支 {v0} 移交给 {v1}', { v0: taskOf(event, context), v1: transferPerson(event, context, 'toId') })
  ),
  answer_transfer: branches((event, context) =>
    event.details['accept'] === true ?
      said('接收了 {v1} 移交的分支 {v0}', { v0: taskOf(event, context), v1: transferPerson(event, context, 'fromId') })
    : said('拒绝了分支 {v0} 的移交', { v0: taskOf(event, context) })
  ),
  cancel_transfer: branches((event, context) => said('撤回了分支 {v0} 的移交', { v0: taskOf(event, context) })),
  pr: requests((event, context) =>
    said('创建了变更请求 {v0}', {
      v0: requestValue(context, textOf(event.details, 'id'), textOf(event.details, 'title'))
    })
  ),
  submit: requests((event, context) =>
    said('送审了变更请求 {v0}', {
      v0: requestValue(context, textOf(event.details, 'id'), textOf(event.details, 'title'))
    })
  ),
  pr_state: requests(stateSentence),
  candidate: requests((event, context) => said('刷新了变更请求 {v0} 的合并预览', { v0: prOf(event, context) })),
  review: requests(reviewSentence),
  dismiss: requests((event, context) =>
    said('撤销了 {v1} 在变更请求 {v0} 上的阻塞意见，理由：{v2}', {
      v0: prOf(event, context),
      v1: personValue(context, textOf(event.details, 'reviewerId'), recorded(event, 'reviewer')),
      v2: user(textOf(event.details, 'reason') ?? '')
    })
  ),
  merge: main(mergeSentence),
  approve_merge: main((event, context) => said('批准并合并了变更请求 {v0}', { v0: prOf(event, context) })),
  auto_merge: requests(autoMergeSentence),
  merge_branch: main((event, context) => said('一键把分支 {v0} 合并到主干', { v0: taskOf(event, context) })),
  thread: discussion((event, context) =>
    event.details['required'] === true ?
      said('在变更请求 {v0} 里发表了必须处理的意见', { v0: prOf(event, context) })
    : said('在变更请求 {v0} 里发表了评论', { v0: prOf(event, context) })
  ),
  reply: discussion((event, context) =>
    inRequest(event, context, '在变更请求 {v0} 里回复了一条讨论', '回复了一条讨论')
  ),
  edit_comment: discussion((event, context) =>
    event.details['deleted'] === true ?
      inRequest(event, context, '在变更请求 {v0} 里删除了一条评论', '删除了一条评论')
    : inRequest(event, context, '在变更请求 {v0} 里编辑了一条评论', '编辑了一条评论')
  ),
  resolve_thread: discussion((event, context) =>
    event.details['resolved'] === false ?
      inRequest(event, context, '在变更请求 {v0} 里重新打开了一条讨论', '重新打开了一条讨论')
    : inRequest(event, context, '把变更请求 {v0} 里的一条讨论标为已处理', '把一条讨论标为已处理')
  )
} satisfies Record<AuditAction, AuditEntryText>);

/**
 * 一个类别里的动作名（筛选时交给读取函数）。
 *
 * @param category - 类别
 * @returns 动作名，按登记表的顺序
 */
export function auditActionsOf(category: AuditCategory): AuditAction[] {
  return (Object.keys(auditRegistry) as AuditAction[]).filter(action => auditRegistry[action].category === category);
}

/** 已登记的动作。 */
const registered = (action: string): action is AuditAction => Object.hasOwn(auditRegistry, action);

/** 条目徽章的色调（照 GitHub 对话时间线的配色）：合并紫、成功绿、危险红、分支蓝、中性灰。颜色只作辅助，做了什么由句子写明。 */
export type AuditTone = 'merged' | 'success' | 'danger' | 'info' | 'neutral';

/** 一条事件的徽章：图标（lucide 名称）与色调。 */
export interface AuditBadge {
  readonly icon: IconName;
  readonly tone: AuditTone;
}

/** 与事件内容无关的固定徽章。 */
const fixedBadge = (icon: IconName, tone: AuditTone) => (): AuditBadge => ({ icon, tone });

/** 角色调整的徽章（判定同 {@link memberSentence}）：移出红、加为成员与重新启用绿、改角色灰。 */
function memberBadge(event: Audit): AuditBadge {
  if (event.details['active'] === false) return { icon: 'user-minus', tone: 'danger' };
  if (resultOf(event)?.['previousActive'] === false) return { icon: 'user-plus', tone: 'success' };
  return { icon: 'key-round', tone: 'neutral' };
}
/** 变更请求状态的徽章（判定同 {@link stateSentence}）：送审绿，撤回送审与关闭红，其余灰。 */
function stateBadge(event: Audit): AuditBadge {
  const status = textOf(event.details, 'status');
  if (status === 'review') return { icon: 'git-pull-request', tone: 'success' };
  if (status === 'draft') return { icon: 'undo-2', tone: 'danger' };
  if (status === 'closed') return { icon: 'git-pull-request-closed', tone: 'danger' };
  return { icon: 'git-pull-request', tone: 'neutral' };
}
/** 审核结论的徽章：批准绿勾，退回修改红。 */
const reviewBadge = (event: Audit): AuditBadge =>
  event.details['decision'] === 'approve' ? { icon: 'check', tone: 'success' } : { icon: 'file-diff', tone: 'danger' };
/** 移交答复的徽章：接收蓝，拒绝红。 */
const answerBadge = (event: Audit): AuditBadge =>
  event.details['accept'] === true ? { icon: 'arrow-right-left', tone: 'info' } : { icon: 'x', tone: 'danger' };
/** 处理讨论的徽章：标为已处理是勾，重新打开是气泡。 */
const resolveBadge = (event: Audit): AuditBadge =>
  event.details['resolved'] === false ?
    { icon: 'message-square', tone: 'neutral' }
  : { icon: 'check', tone: 'neutral' };

/**
 * 事件徽章登记表（呈现用，照 GitHub 对话时间线的圆形图标徽章）：键与 {@link auditRegistry} 相同，新增事件不给徽章，类型检查就失败。
 * 合并紫；批准、送审与加入绿；退回修改、撤回、关闭、移出、删除与撤销邀请红；分支的新建、推送、改名、归档、恢复与移交蓝；
 * 评论与讨论、工作台、主干保护与配额灰。
 */
export const auditBadges: Readonly<Record<AuditAction, (event: Audit) => AuditBadge>> = Object.freeze({
  bootstrap: fixedBadge('layout-dashboard', 'neutral'),
  set_quota: fixedBadge('hard-drive', 'neutral'),
  policy: fixedBadge('shield-check', 'neutral'),
  schema: fixedBadge('database', 'neutral'),
  invite: fixedBadge('mail', 'neutral'),
  revoke_invite: fixedBadge('x', 'danger'),
  accept_invite: fixedBadge('user-plus', 'success'),
  decline_invite: fixedBadge('x', 'danger'),
  member: memberBadge,
  leave: fixedBadge('log-out', 'neutral'),
  add_member: fixedBadge('user-plus', 'success'),
  task: fixedBadge('git-branch', 'info'),
  upload: fixedBadge('cloud-upload', 'info'),
  fork: fixedBadge('git-fork', 'info'),
  succeed: fixedBadge('refresh-cw', 'info'),
  rename_task: fixedBadge('pencil', 'info'),
  archive_task: fixedBadge('archive', 'info'),
  restore_task: fixedBadge('archive-restore', 'info'),
  delete_task: fixedBadge('trash-2', 'danger'),
  transfer_task: fixedBadge('arrow-right-left', 'info'),
  answer_transfer: answerBadge,
  cancel_transfer: fixedBadge('undo-2', 'neutral'),
  pr: fixedBadge('git-pull-request', 'success'),
  submit: fixedBadge('git-pull-request', 'success'),
  pr_state: stateBadge,
  candidate: fixedBadge('refresh-cw', 'neutral'),
  review: reviewBadge,
  dismiss: fixedBadge('x', 'neutral'),
  merge: fixedBadge('git-merge', 'merged'),
  approve_merge: fixedBadge('git-merge', 'merged'),
  auto_merge: fixedBadge('git-merge', 'neutral'),
  merge_branch: fixedBadge('git-merge', 'merged'),
  thread: fixedBadge('message-square', 'neutral'),
  reply: fixedBadge('message-square', 'neutral'),
  edit_comment: fixedBadge('message-square', 'neutral'),
  resolve_thread: resolveBadge
} satisfies Record<AuditAction, (event: Audit) => AuditBadge>);

/**
 * 一条事件的徽章。登记表里没有的动作（未登记的事件）是灰色的信息图标，不丢条目。
 *
 * @param event - 审计事件
 * @returns 图标与色调
 */
export function auditBadgeOf(event: Audit): AuditBadge {
  return registered(event.action) ? auditBadges[event.action](event) : { icon: 'info', tone: 'neutral' };
}

/** 句子的纯文本（已翻译）：模板经词条表，取值原样代入。 */
function sentenceText(sentence: AuditSentence): string {
  return tx(
    sentence.template,
    Object.fromEntries(Object.entries(sentence.values).map(([key, value]) => [key, value.text]))
  );
}
/** 改前与改后的纯文本：「改前 → 改后」，没有改前时「改为 改后」。 */
function changeText(change: AuditChange): string {
  return change.from ? `${change.from.text} → ${change.to.text}` : tx('改为 {v0}', { v0: change.to.text });
}

/**
 * 把一条审计事件写成一句话。登记表里没有的动作呈现为「未登记的事件」加动作名，没有类别。
 *
 * @param event - 审计事件
 * @param context - 成员、当前用户与当前已读到的变更请求和分支
 * @returns 是否已登记、类别、句子、改前与改后，以及整句的纯文本
 */
export function describeAudit(event: Audit, context: AuditContext): AuditDescription {
  if (!registered(event.action)) {
    const sentence = { template: '未登记的事件', values: {} };
    return {
      action: event.action,
      registered: false,
      category: null,
      sentence,
      change: null,
      text: `${tx(sentence.template)} ${event.action}`
    };
  }
  const entry = auditRegistry[event.action];
  const { sentence, change = null } = entry.render(event, context);
  const text = change ? tx(joint, { v0: sentenceText(sentence), v1: changeText(change) }) : sentenceText(sentence);
  return { action: event.action, registered: true, category: entry.category, sentence, change, text };
}

/**
 * 事件的操作者：先看部署身份的前缀（「部署方」，带运行标识）；仍是有效成员的显示当前邮箱；拒绝邀请的人从来不是成员，显示为受邀人；
 * 解析不到时有写入时记下的称呼就显示它并标为已离开，没有的显示「已离开的成员」加短标识。
 *
 * @param event - 审计事件
 * @param context - 成员与当前用户
 * @returns 称呼与状态
 */
export function auditActor(event: Pick<Audit, 'actorId' | 'action' | 'details'>, context: AuditContext): AuditActor {
  const { actorId } = event;
  if (actorId.startsWith(deployPrefix))
    return { text: tx('部署方'), state: 'deploy', run: actorId.slice(deployPrefix.length) };
  const name = textOf(recordOf(event.details, 'snapshot'), 'actor');
  const person = auditPerson(context, actorId, name);
  if (person.state !== 'member' && event.action === 'decline_invite')
    return { text: name ?? tx('受邀人'), state: 'invitee' };
  return person;
}

/**
 * 事件涉及的对象标识（技术详情里列出）：命令字段与结果里的分支、变更请求、讨论、评论、成员、合并预览与邀请标识，去重，按出现顺序。
 *
 * @param event - 审计事件
 * @returns 对象标识
 */
export function auditObjects(event: Audit): string[] {
  const found = [event.details, resultOf(event) ?? {}].flatMap(record =>
    Object.entries(record).flatMap(([key, value]) =>
      objectKeys.includes(key) && typeof value === 'string' ? [value] : []
    )
  );
  return [...new Set(found)];
}

/** 一个取值的节点：用户内容原样、带 `data-user-content`，产品文案是已翻译的文字。 */
function valueNode(value: AuditValue): Node {
  return value.user ? userElement('span', value.text) : document.createTextNode(value.text);
}

/** 按词条翻译模板后切开：偶数位是产品文案，奇数位是占位符名（占位符先换成标记，翻译后按标记切开）。 */
function templateParts(template: string, keys: readonly string[]): string[] {
  const marker = '\u0000';
  return tx(template, Object.fromEntries(keys.map(key => [key, `${marker}${key}${marker}`]))).split(marker);
}

/** 句子模板的节点：产品文案是已翻译的文字，占位符换成取值的节点。 */
function sentenceNodes({ template, values }: AuditSentence): (Node | string)[] {
  return templateParts(template, Object.keys(values)).map((part, index) =>
    index % 2 === 0 ? part : valueNode(values[part])
  );
}

/**
 * 句子的节点：模板经词条翻译，用户内容原样、带 `data-user-content`（不当作标记解释，停用词走查跳过它）；有改前与改后时接在句子后面
 * （`audit-entry-change`）。未登记的事件：「未登记的事件」加放在 `code` 里的动作名（标为数据）。
 *
 * @param description - {@link describeAudit} 的结果
 * @returns 行内节点
 */
export function auditSentence(description: AuditDescription): HTMLElement {
  const node = element('span', '', '', true);
  if (!description.registered) {
    const raw = code(description.action);
    raw.dataset['userContent'] = 'true';
    node.append(tx(description.sentence.template), ' ', raw);
    return node;
  }
  const { sentence, change } = description;
  if (!change) {
    node.append(...sentenceNodes(sentence));
    return node;
  }
  // 句子与改前改后之间的连接经词条表（中文是全角冒号，英文是冒号加空格）
  templateParts(joint, ['v0', 'v1']).forEach((part, index) => {
    if (index % 2 === 0) node.append(part);
    else node.append(...(part === 'v0' ? sentenceNodes(sentence) : [changeNode(change)]));
  });
  return node;
}

/** 改前与改后的节点（`audit-entry-change`）：「改前 → 改后」，没有改前时「改为 改后」。 */
function changeNode(change: AuditChange): HTMLElement {
  const node = element('span', '', '', true);
  node.dataset['testid'] = 'audit-entry-change';
  if (change.from) {
    node.append(valueNode(change.from), ' → ', valueNode(change.to));
    return node;
  }
  templateParts('改为 {v0}', ['v0']).forEach((part, index) =>
    node.append(index % 2 === 0 ? part : valueNode(change.to))
  );
  return node;
}
