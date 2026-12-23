import {
  approvableBy,
  listedInStages,
  reassignment,
  reviewExclusion,
  reviewRevision,
  stageAssignment,
  stageWaiting,
  type Reassignment
} from '../approval.js';
import { diffRecords } from '../changes.js';
import {
  conditionRefusals,
  detailConditions,
  firstUnmet,
  onlyMyApproval,
  type BlockingPlace,
  type ConditionKey,
  type ConditionState,
  type EvaluatedCondition,
  type MergeCondition
} from '../merge-conditions.js';
import {
  CollaborationError,
  type Audit,
  type BlockingRequest,
  type CandidateSummary,
  type Check,
  type Command,
  type Comment,
  type Member,
  type Permission,
  type PullRequest,
  type PullRequestDetail,
  type Records,
  type Resolution,
  type Review,
  type SchemaManifest,
  type Task,
  type Thread
} from '../model.js';
import type { CompareMark } from '../overrides.js';
import { previewState, type PreviewNow } from '../preview.js';
import { protectionOf } from '../protection.js';
import { mergeRecords, rowAt } from '../records.js';
import { schemaModel, systemFieldOf } from '../schema.js';
import type { SpaceFeatureKey } from '../space-features.js';
import { auditBadgeOf, auditSentence, describeAudit } from './audit-text.js';
import { siteHref } from './base-path.js';
import { priorHistoryDialog } from './branch-update-view.js';
import {
  changeRequestGroups,
  changeRequestPath,
  changeRequestStates,
  changeRequestTabs,
  type ChangeRequestGroup,
  type ChangeRequestState,
  type ChangeRequestTab
} from './change-request-path.js';
import { draftKey, type DraftScope } from './conflict-plan.js';
import { openConflictDialog, type ConflictDialog, type ConflictPanelInput } from './conflict-view.js';
import type { CollaborationController } from './controller.js';
import { diffTable } from './diff-table.js';
import { isDetails, lazyDetails, type Disclosures } from './disclosure.js';
import {
  alert,
  avatar,
  badge,
  button,
  checkbox,
  code,
  element,
  emptyState,
  input,
  isChecked,
  loading,
  section,
  select,
  skeleton,
  tabList,
  tabPanel,
  textarea,
  userElement,
  valueText,
  withParts,
  withUserContent,
  type BadgeTone,
  type ButtonOptions,
  type Perform
} from './elements.js';
import { personName, shortId, timeElement } from './format.js';
import { icon, type IconName } from './icons.js';
import { fieldText } from './labels.js';
import { newRequest, startNewRequest } from './new-request.js';
import { cellText, readOnlyRecords, titleOf } from './records-view.js';
import { workbenchPath } from './space-directory.js';
import { failedChecksText } from './submit-command.js';
import type { SyncBranch } from './sync-workbench.js';
import { tx } from './translate.js';
import { compareSummaryNode, flagFilter, latestComparison, traceFlags } from './update-trace.js';

/** 改动行上评论入口的读屏文字的序号（`aria-labelledby` 指向它，页内唯一）。 */
let commentLabels = 0;
/** 把现成的行内节点包进一个块（段落、行内块），样式同原来直接写文字时。 */
function wrap<K extends 'p' | 'span'>(tag: K, content: Node, className: string): HTMLElementTagNameMap[K] {
  const node = element(tag, '', className, true);
  node.append(content);
  return node;
}

/** 分组名（中文原文，经词条表翻译）：用「我发起的」，不用「提交」一词（术语表里它已让位给「版本」）。 */
const changeRequestGroupLabels: Readonly<Record<ChangeRequestGroup, string>> = {
  review: '待我审核',
  mine: '我发起的',
  all: '全部'
};
/** 分组还没读到时的说明。 */
const changeRequestGroupLoading: Readonly<Record<ChangeRequestGroup, string>> = {
  review: '正在读取待我审核的变更请求…',
  mine: '正在读取变更请求…',
  all: '正在读取变更请求…'
};
/** 分组为空时的说明。 */
const changeRequestGroupEmpty: Readonly<Record<ChangeRequestGroup, string>> = {
  review: '没有待你审核的变更请求',
  mine: '你还没有发起过变更请求',
  all: '还没有变更请求'
};
/** PR 状态在界面上的写法：文字、徽标颜色与图标。 */
export const prStatus: Record<PullRequest['status'], { label: string; tone: BadgeTone; icon: IconName }> = {
  draft: { label: '未送审', tone: 'ghost', icon: 'git-pull-request-draft' },
  review: { label: '待审核', tone: 'primary', icon: 'git-pull-request' },
  closed: { label: '已关闭', tone: 'neutral', icon: 'git-pull-request-closed' },
  merged: { label: '已合并', tone: 'success', icon: 'git-merge' }
};

/** 变更请求状态的图标颜色（同 GitHub 拉取请求的图标）：审核中绿、已合并紫、已关闭红、未送审灰。 */
const statusColors: Readonly<Record<PullRequest['status'], string>> = {
  draft: 'text-base-content/60',
  review: 'text-success',
  closed: 'text-error',
  merged: 'text-[#8957e5]'
};
/** 详情页头的状态胶囊（GitHub 的 Open / Merged / Closed / Draft 胶囊）：实心底色配对应的前景色。 */
const statePills: Readonly<Record<PullRequest['status'], string>> = {
  draft: 'bg-base-content/60 text-base-100',
  review: 'bg-success text-success-content',
  closed: 'bg-error text-error-content',
  merged: 'bg-[#8957e5] text-white'
};
/** 列表的两种状态的说法与图标（GitHub 的「Open」「Closed」）。 */
const stateLooks: Readonly<Record<ChangeRequestState, { label: string; icon: IconName }>> = {
  open: { label: '打开', icon: 'git-pull-request' },
  closed: { label: '已关闭', icon: 'check' }
};
/** 这一组在这个状态下没有变更请求时的说明。 */
const stateEmpty: Readonly<Record<ChangeRequestState, string>> = {
  open: '没有打开的变更请求',
  closed: '没有已关闭的变更请求'
};
/** 一条变更请求在列表里属于哪种状态：未送审与审核中是打开的，已关闭与已合并是已关闭的（GitHub 的 Closed 含已合并）。 */
const stateOf = (pr: Pick<PullRequest, 'status'>): ChangeRequestState =>
  pr.status === 'draft' || pr.status === 'review' ? 'open' : 'closed';
/** 详情三个页签的名称与图标（GitHub 的 Conversation / Commits / Files changed）。 */
const tabLooks: Readonly<Record<ChangeRequestTab, { label: string; icon: IconName }>> = {
  conversation: { label: '对话', icon: 'messages-square' },
  commits: { label: '版本', icon: 'git-commit-horizontal' },
  files: { label: '改动', icon: 'file-diff' }
};
/** 分支名胶囊（GitHub 的分支名）：浅底、链接色、等宽字体；主干一样写成胶囊。 */
const branchPillClass =
  'inline-flex min-w-0 max-w-full items-center truncate rounded-full bg-primary/10 px-2 py-0.5 font-mono text-xs text-[color-mix(in_oklab,var(--color-primary),var(--color-base-content)_40%)]';
/** 分支名胶囊：名称是用户内容，太长被截断时悬停读到全名。 */
function branchPill(name: string): HTMLElement {
  const pill = userElement('span', name, branchPillClass);
  pill.title = name;
  return pill;
}
/** 分支名胶囊的链接版（GitHub 详情页的分支链接）：点它去分支页，按着修饰键时照浏览器的做法（新标签页打开）。 */
function branchLink(name: string, navigate: (path: string) => void): HTMLElement {
  const link = userElement('a', name, `${branchPillClass} hover:underline`);
  link.href = siteHref(workbenchPath('branches'));
  link.title = name;
  link.addEventListener('click', event => {
    if (plainClick(event)) navigate(workbenchPath('branches'));
  });
  return link;
}
/** 时间线上审核结论的徽章与说法（中文原文：`{v0}` 审核者、`{v1}` 被撤销阻塞意见的审核者）；理由另起一块，不进这句话。 */
const reviewLooks: Readonly<Record<Review['decision'], { icon: IconName; badge: string; said: string }>> = {
  approve: { icon: 'check', badge: 'bg-success text-success-content', said: '{v0} 批准了' },
  request_changes: { icon: 'circle-alert', badge: 'bg-error text-error-content', said: '{v0} 退回修改' },
  dismiss: { icon: 'x', badge: 'bg-base-300 text-base-content', said: '{v0} 撤销了 {v1} 的阻塞意见' }
};
/**
 * 时间线上的 PR 生命周期事件（照 GitHub 的时间线）：送审、改状态（撤回/关闭/重新打开）、合并与一键合并、自动合并开关、分支更新（接替登记）。
 * 审核结论与讨论（含评论、回复、解决）在时间线上有自己的区块，审计里同源的事件不再重复出现。
 */
const prTimelineActions: ReadonlySet<string> = new Set([
  'pr',
  'submit',
  'pr_state',
  'merge',
  'approve_merge',
  'auto_merge',
  'succeed'
]);
/** 生命周期事件徽章的色调（与审计页同一份配色）：实心底色配对应前景色，合并是 GitHub 的紫。 */
const prEventTones: Readonly<Record<string, string>> = {
  merged: 'bg-[#8957e5] text-white',
  success: 'bg-success text-success-content',
  danger: 'bg-error text-error-content',
  info: 'bg-info text-info-content',
  neutral: 'border border-base-300 bg-base-200 text-base-content/70'
};
/**
 * 链接上的普通点击（左键、没有按修饰键）：拦下浏览器的跳转，交给页面内导航；按着修饰键（新窗口、新标签页打开）时照浏览器的做法。
 *
 * @returns 是普通点击、已拦下
 */
function plainClick(event: MouseEvent): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  event.preventDefault();
  return true;
}
/** 缺省的剪贴板写入：优先剪贴板 API，没有时退回临时文本框（没有该 API 的环境）。 */
function browserClipboardWriter(text: string): void {
  if (navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text);
    return;
  }
  const box = document.createElement('textarea');
  box.value = text;
  box.style.position = 'fixed';
  box.style.opacity = '0';
  document.body.append(box);
  box.select();
  document.execCommand('copy');
  box.remove();
}
/** 路由路径补成绝对地址（复制进剪贴板用）；环境里没有 `location`（测试）时返回相对地址。 */
function absoluteUrl(path: string): string {
  const href = siteHref(path);
  return typeof location !== 'undefined' && location.origin ? location.origin + href : href;
}
let clipboardWriter: (text: string) => void = browserClipboardWriter;
/** 把文本复制进剪贴板。 */
export function copyIntoClipboard(text: string): void {
  clipboardWriter(text);
}
/** 替换剪贴板写入（测试与宿主使用）；传 `null` 还原为浏览器剪贴板 API。 */
export function setClipboardWriter(write: ((text: string) => void) | null): void {
  clipboardWriter = write ?? browserClipboardWriter;
}
/** 复制之后的反馈：按钮文字短暂换成「已复制」，随后还原。 */
function copied(node: HTMLElement): void {
  const original = node.textContent;
  node.textContent = tx('已复制');
  setTimeout(() => {
    if (node.isConnected) node.textContent = original;
  }, 2000);
}
/**
 * 评论框的提交辅助（照 GitHub 的评论框）：空内容时提交按钮停用，输入后启用；Ctrl/Cmd+Enter 直接提交。
 * 停用的入口（离线等 gated 状态，aria-disabled 已设）保持非原生 disabled：原生 disabled 会吞掉点击，
 * 读屏与键盘都到不了离线说明（ADMIN-US-263 AC#1 要求点停用的入口把焦点移到说明）。
 */
function bindSubmit(body: HTMLTextAreaElement, submit: HTMLButtonElement): void {
  const update = () => {
    submit.disabled = submit.getAttribute('aria-disabled') !== 'true' && !body.value.trim();
  };
  update();
  body.addEventListener('input', update);
  body.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (!submit.disabled && submit.getAttribute('aria-disabled') !== 'true') submit.click();
    }
  });
}
/** 清空一个评论框，并派发输入事件让草稿机制记下空值（重绘之后不再带回发送过的文字）。 */
function clearComposer(body: HTMLTextAreaElement): void {
  body.value = '';
  body.dispatchEvent(new Event('input', { bubbles: true }));
}

type MentionMember = Pick<Member, 'id' | 'email'>;
interface MentionContext {
  readonly start: number;
  readonly query: string;
}

let mentionListIds = 0;

function mentionContext(value: string, caret: number): MentionContext | null {
  const before = value.slice(0, caret);
  const match = before.match(/(?:^|[\s([{,，、:：;；!?！？])@([^\s@]*)$/u);
  if (!match) return null;
  const prefix = match[0].startsWith('@') ? 0 : 1;
  return { start: caret - match[0].length + prefix, query: match[1] };
}

/** 提及后面紧跟、不算邮箱一部分的结尾标点（都是单个 UTF-16 码元）。 */
const mentionTrailingPunctuation = new Set('.,!?;:，。！？；：)]}');

/**
 * 去掉提及结尾的标点。逐个码元从尾部往前看，线性时间：原先的 `[…]+$` 正则在一长串标点后跟别的字符时按平方回溯
 * （CodeQL js/polynomial-redos），评论正文是成员随手输入的。
 */
function trimMentionPunctuation(text: string): string {
  let end = text.length;
  while (end > 0 && mentionTrailingPunctuation.has(text.charAt(end - 1))) end--;
  return text.slice(0, end);
}

/** 评论正文里真实写出的邮箱提及，按成员邮箱解析为通知收件人。 */
function mentionedMemberIds(value: string, members: readonly MentionMember[]): string[] {
  const byEmail = new Map(members.map(member => [member.email.toLowerCase(), member.id]));
  const result: string[] = [];
  const seen = new Set<string>();
  const token = /(?:^|[\s([{,，、:：;；!?！？])@([^\s]+)/gu;
  for (const match of value.matchAll(token)) {
    const email = trimMentionPunctuation(match[1]).toLowerCase();
    const id = byEmail.get(email);
    if (id && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}
/** 右侧栏的一块（GitHub 详情右栏的一节）：小标题（已翻译）与内容。 */
function sideBlock(title: string, testid: string): HTMLElement {
  const block = element('section', '', 'space-y-2 py-3 first:pt-0');
  block.dataset['testid'] = testid;
  block.append(element('h2', title, 'text-xs font-semibold text-base-content/70', true));
  return block;
}

/** 检查清单一项的状态：通过、需要处理、等待中。 */
type CheckState = 'ok' | 'bad' | 'pending';
/**
 * 有审核权但不合格的原因（ADMIN-US-242、ADMIN-US-263、ADMIN-US-254）：作者本人、来源分支的当前或历任所有者、写过来源分支上的版本、不在任何
 * 审批阶段的名单内、在当前合并预览上手动填写过取值（只不能批准）。
 */
type ReviewIneligible = 'author' | 'owner' | 'version-author' | 'not-assigned' | 'manual-value';
const checkIcons: Record<CheckState, { name: IconName; color: string }> = {
  ok: { name: 'circle-check', color: 'text-success' },
  bad: { name: 'circle-x', color: 'text-error' },
  pending: { name: 'circle-dot', color: 'text-warning' }
};

/**
 * 预览待刷新时调用者能做什么（ADMIN-US-262「预览待刷新与惰性重算」，契约 C04 修订第 ① 项）：`send` 可以触发重算——分支所有者与有合并权的
 * 成员，以及只有审核权、本机预判没有冲突的成员；`conflict` 只有审核权、本机预判有冲突，等分支所有者处理；`wait` 只有审核权、预判要的
 * 内容还没读到；`none` 三项权限都没有（只读成员等），等有权的人打开。
 */
type RefreshRight = 'send' | 'conflict' | 'wait' | 'none';

/**
 * 批准与合并停用的原因码（ADMIN-US-262 步骤三，AC#3、AC#4、AC#6）。退回修改与必须处理的讨论按分支拦截（步骤五，AC#13、AC#14）：在这一条上的
 * 是 `blockers`、`threads`，只在同一条分支的另一条变更请求上的是 `branch-blockers`、`branch-threads`，只在另存前的原分支（来源链）上的是
 * `origin-blockers`、`origin-threads`。来源链超过深度上限时是 `lineage-limit`（RV-01a239c809df74599b501219fa5b274d）。批准由服务端归入阶段
 * （ADMIN-US-263 步骤二）：本人合格的阶段的前置都还没完成时是 `stage-waiting`，写明在等哪几个阶段。ADMIN-US-263 步骤三起合并的停用原因取
 * 合并条件清单上第一项未满足的条件（`merge-conditions.ts`，与服务端拒绝同一份规则）：另有预览没有改动 `empty`、缺批准 `approval`、
 * 变更请求不在审核中 `state`；离线时一切结论入口停用，原因码 `offline`（AC#1）。
 */
type GateCode =
  | 'state'
  | 'preview-stale'
  | 'conflicts'
  | 'checks'
  | 'empty'
  | 'stage-waiting'
  | 'lineage-limit'
  | 'blockers'
  | 'branch-blockers'
  | 'origin-blockers'
  | 'threads'
  | 'branch-threads'
  | 'origin-threads'
  | 'approval'
  | 'offline';
/** 停用原因的文案（中文原文）：写在入口下方，读屏经 `aria-describedby` 读出；与服务端拒绝时的说法相同。 */
const gateTexts: Readonly<Record<GateCode, string>> = {
  state: conditionRefusals.status.message,
  'preview-stale': '合并预览待刷新，刷新之后才能批准与合并',
  conflicts: '还有未解决的冲突',
  checks: '最终结果检查未通过',
  empty: conditionRefusals.changes.message,
  'stage-waiting': '在等「{v0}」完成，之后才能批准',
  'lineage-limit': '来源链过长（超过 100 层），无法合并',
  blockers: '存在未解除的退回修改',
  'branch-blockers': '这条分支上另一条变更请求的退回修改尚未解除',
  'origin-blockers': '另存前的原分支上还有未解除的退回修改',
  threads: '必须处理的讨论尚未解决',
  'branch-threads': '这条分支上另一条变更请求的必须处理讨论尚未解决',
  'origin-threads': '另存前的原分支上还有未解决的必须处理讨论',
  approval: conditionRefusals.stages.message,
  offline: '当前离线：联网后再试，离线时不会发出请求'
};
/** 合并条件清单上一项的图标与读屏读出的状态（ADMIN-US-263 AC#2：文字加图标标明已满足、未满足或等待中）。 */
const conditionLooks: Readonly<Record<ConditionState, { name: IconName; color: string; label: string }>> = {
  met: { name: 'circle-check', color: 'text-success', label: '已满足' },
  unmet: { name: 'circle-x', color: 'text-error', label: '未满足' },
  waiting: { name: 'circle-dot', color: 'text-warning', label: '等待中' }
};
/** 合并条件各项的名称（中文原文）：等待中的一项写「〈名称〉：等前面的条件满足后判定」。 */
const conditionLabels: Readonly<Record<ConditionKey, string>> = {
  status: '审核状态',
  preview: '合并预览',
  conflicts: '冲突',
  checks: '检查',
  changes: '改动',
  lineage: '来源链',
  blockers: '退回修改',
  threads: '必须处理的讨论',
  stages: '审批阶段'
};
/** 合并条件里排在批准之前、批准也要满足的几项（批准针对当前、没有冲突且检查通过的合并预览，服务端 `checkedCandidate()`）。 */
const approveKeys: readonly ConditionKey[] = ['preview', 'conflicts', 'checks'];
/** 冲突的出路（AC#3）：分支所有者更新分支，或分支所有者、有合并权的成员在合并预览里逐项选择。 */
const conflictOutlet = '分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式';
/** 检查不通过的出路（AC#3）：分支所有者修改后再推送。 */
const checkOutlet = '分支所有者到实体页修改、推送后重新生成合并预览';
/** 检查项落在某处冲突的选择上时的出路（ADMIN-US-255 AC#7）：重新处理那一处冲突。 */
const resolutionOutlet = '分支所有者或有合并权的成员重新处理这处冲突，按所选重新生成合并预览';

/**
 * 「变更请求」分区（D-33，照 GitHub 的拉取请求）：没有选中时是列表页（`/pulls`），选中一条时是它的详情页（`/pull/:id`）。
 *
 * @remarks
 * 列表页：顶栏（照实体页的工具条，2026-12-08 用户拍板）——左边标题「变更请求」，右边依次是搜索框（按标题筛选）、状态切换（打开的 /
 * 已关闭的，GitHub 的 Open / Closed）、三组（全部、我发起的、待我审核，ADMIN-US-265）与「新建变更请求」；顶栏吸顶固定在滚动容器顶并
 * 占满页面宽度，下面的内容左右留出边距、随页面滚动。下面是一个圆角 Box，每一行是状态图标、标题（链到详情）与一行说明。状态与分组写在
 * 地址的查询里（`change-request-path.ts`）。
 *
 * 详情页：页头（标题与状态操作，状态胶囊与「谁请求把哪条分支合并进主干」，本机未推送与离线说明）下面是三个页签（GitHub 的 Conversation /
 * Commits / Files changed，页签写在地址的查询里）：对话——说明、讨论与审核结论的时间线、合并框（合并条件清单与结论动作，ADMIN-US-263）与整条
 * 变更请求的评论框，右侧栏是审核者、分支、通知订阅与参与者；版本——来源分支上的版本与历史合并预览；改动——三方合并预览与冲突、差异表（检查
 * 结果就地标出、行上可以评论）。版本与改动只在打开那个页签时生成与读取；合并框里的「在改动里查看」与讨论上的「定位到改动」切到改动页签并
 * 高亮那一处。没有阶段选择（ADMIN-US-263）。
 */
export class PullRequestView {
  private current: string | null = null;
  /**
   * 打开即重算（ADMIN-US-262）：刚打开、还没判定过的变更请求。第一次画出能下结论的详情时判定一次——预览待刷新且调用者有权就自动发
   * 一次 `candidate`——之后停留期间不再自动发：主干再次前进只显示待刷新与「刷新合并预览」，不换掉正在看的内容。
   */
  private armed: string | null = null;
  /** 本页面已尝试刷新过的组合（{@link PullRequestView.refreshKey}）：同一组只自动发一次，失败之后也不再自动重试。 */
  private readonly attempted = new Set<string>();
  /** 只凭审核权刷新、服务端仍判出冲突的组合：写明等待分支所有者处理，不报错。 */
  private readonly conflicted = new Set<string>();
  /** 正在刷新合并预览的变更请求。 */
  private refreshing: string | null = null;
  /** 检查定位（ADMIN-US-255 AC#7）：点了哪条检查，改动里的差异表高亮那条记录的那个字段。 */
  private located: { readonly prId: string; readonly recordId: string; readonly field: string | null } | null = null;
  /** 打开了「只看带标注的」的合并预览（ADMIN-US-257 步骤三），按预览标识 */
  private readonly onlyFlagged = new Set<string>();
  /** 改动行上打开着的评论框（ADMIN-US-263 AC#8）：哪条变更请求的哪条记录、哪个字段（`null` 为整条记录）。 */
  private composer: { readonly prId: string; readonly recordId: string; readonly field: string | null } | null = null;
  /** 合并预览的改动数，按预览标识（预览内容不可变）：「有改动」一项按读到的内容推导，不每次重绘都重算。 */
  private readonly changeCounts = new Map<string, number>();
  /** 打开着的冲突处理面板（ADMIN-US-255）：哪条变更请求的与对话框句柄；每次重绘把此刻的三方内容交给它。 */
  private conflictDialog: { readonly prId: string; readonly dialog: ConflictDialog } | null = null;
  /** 地址指向、团队页里没有的变更请求按标识补读的进度（{@link PullRequestView.missing}）：读着的、读完的。 */
  private readonly lookups = new Map<string, 'pending' | 'done'>();
  selectedRecord: string | null = null;
  filter = 'all';
  /** 列表的分组（ADMIN-US-265）；缺省「全部」。由地址给出（`?group=`）。 */
  group: ChangeRequestGroup = 'all';
  /** 列表的状态（打开的 / 已关闭的）；缺省打开的（GitHub 的 is:open）。由地址给出（`?state=`）。 */
  state: ChangeRequestState = 'open';
  /** 列表的搜索词：按标题筛选（大小写不敏感），页面内状态，不进地址。 */
  query = '';
  /** 详情的页签；缺省对话。由地址给出（`?tab=`）。 */
  tab: ChangeRequestTab = 'conversation';
  focusThread: string | null = null;
  /** 选中的变更请求。换成另一条（含从没有选中到选中）即「打开」，打开即重算随之为它武装一次。 */
  get selected(): string | null {
    return this.current;
  }
  set selected(id: string | null) {
    if (id !== this.current) this.armed = id;
    this.current = id;
  }
  /**
   * @param controller 提供团队页、PR 详情与按需读取的内容；内容未加载时同步读取返回 undefined，视图先显示占位。
   * @param perform 统一的执行入口，负责忙碌状态与错误提示。
   * @param render 请求重绘整个页面。
   * @param disclosures 内容较大的 details 的展开状态：只在展开时生成并加载内容。
   * @param navigate 站内导航：合并条件清单上缺人时的出路打开「邀请成员」与「主干保护」页（ADMIN-US-263 AC#3），右侧栏打开分支页，「新建变更请求」
   *   没有可选的分支时去分支页。
   * @param localBranch 本机打开着的分支与它的 ↑N（同步工作台内核的 `branch`）：变更请求页据此写明本机还有几项未推送（ADMIN-US-262
   *   AC#5）；本机没有打开分支时为 null。
   */
  constructor(
    private readonly controller: CollaborationController,
    private readonly perform: Perform,
    private readonly render: () => void,
    private readonly disclosures: Disclosures,
    private readonly navigate: (path: string) => void,
    private readonly localBranch: () => Pick<SyncBranch, 'id' | 'unpushed'> | null = () => null
  ) {}
  /**
   * 选中记录变了（ADMIN-US-265 AC#5）：协作界面挂载时换成上报在线位置。在线位置只在路由与选中记录变化时上报，不随每次重绘。
   */
  viewingChanged: () => void = () => undefined;
  /** 没有选中时是列表页，选中一条时是它的详情页；选中的不在团队页里时先按标识读它（{@link PullRequestView.missing}）。 */
  view(): HTMLElement {
    const id = this.selected;
    if (id === null) return this.listPage();
    const pr = this.controller.snapshot!.prs.find(item => item.id === id);
    return pr ? this.detail(pr) : this.missing(id);
  }
  /**
   * 选中一条变更请求（通知、送审之后、地址变化时调用），回到对话页签；`reveal` 为 `history` 时打开版本页签（历史从合并版本打开它的变更
   * 请求，ADMIN-US-275 AC#2：分支上的版本与作者在这里列出）。
   */
  show(prId: string, reveal: 'history' | null = null): void {
    this.selected = prId;
    this.selectedRecord = null;
    this.located = null;
    this.composer = null;
    this.tab = reveal === 'history' ? 'commits' : 'conversation';
  }
  /** 成员在界面上的名字（邮箱），不在成员列表里时显示短标识。 */
  private who(id: string | null | undefined): string {
    return personName(this.controller.snapshot?.members ?? [], id, this.controller.user);
  }
  /**
   * 地址指向的变更请求不在团队页里（团队页窗口之外的较早的一条）：按标识读一次（{@link CollaborationController.loadPr}），读到之前占位；读过
   * 仍然没有（已删除，或地址不完整）时写明找不到，给出回到列表的入口（`pr-missing`）。
   */
  private missing(id: string): HTMLElement {
    const lookup = this.lookups.get(id);
    if (lookup === undefined) {
      this.lookups.set(id, 'pending');
      void this.perform(async () => {
        try {
          await this.controller.loadPr(id);
        } finally {
          this.lookups.set(id, 'done');
          this.render();
        }
      });
    }
    if (lookup !== 'done') return loading();
    const back = button('回到变更请求列表', () => this.leave(), false, {
      icon: 'arrow-left',
      testid: 'pr-missing-back'
    });
    const node = emptyState('git-pull-request', '找不到这条变更请求', '它可能已被删除，或地址不完整。', [back]);
    node.dataset['testid'] = 'pr-missing';
    return node;
  }
  /** 回到列表：地址随之回到 `/pulls`。 */
  private leave(): void {
    this.selected = null;
    this.selectedRecord = null;
    this.render();
  }
  /**
   * 列表页（D-33，照 GitHub 的 `/pulls`，`pulls-page`）：顶栏（标题、搜索、状态切换、分组与「新建变更请求」）与一个圆角 Box；分页读到的
   * 这一组还有更早的时，框下面是「加载更早的变更请求」，多读的是这一组（ADMIN-US-265）。
   */
  private listPage(): HTMLElement {
    const page = element('div', '', 'flex min-w-0 flex-col gap-4');
    page.dataset['testid'] = 'pulls-page';
    const groups = this.groups();
    const rows = groups[this.group];
    // 顶栏占满宽度，下面的内容左右留出与页头内边距相同的边距
    const content = element('div', '', 'flex min-w-0 flex-col gap-4 px-4 md:px-6');
    page.append(this.listHeader(rows, groups), content);
    content.append(this.listBox(rows));
    const group = this.group;
    if (group !== 'review' && this.controller.changeRequestList(group)?.earlier)
      content.append(
        button(
          '加载更早的变更请求',
          () => this.perform(() => this.controller.loadEarlierChangeRequests(group)),
          false,
          { tone: 'ghost', className: 'self-center', testid: 'pulls-earlier' }
        )
      );
    return page;
  }
  /**
   * 顶栏（照实体页的工具条，`pulls-page` 里的页头）：左边标题「变更请求」，右边依次是搜索框（`pulls-search`）、状态切换（`pulls-state`）、
   * 三组（`change-request-group`）与主题色的「新建变更请求」（`pulls-new`，GitHub 的 New pull request；功能权限表放行 `create-change-request`
   * 时才有）；顶栏吸顶固定在滚动容器顶，下面内容滚动。
   */
  private listHeader(
    rows: readonly PullRequest[] | null,
    groups: Record<ChangeRequestGroup, readonly PullRequest[] | null>
  ): HTMLElement {
    const header = element(
      'header',
      '',
      'border-base-300 sticky top-0 z-20 flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-base-100 px-4 py-1 md:px-6'
    );
    header.append(element('h1', '变更请求', 'font-medium whitespace-nowrap'));
    const controls = element('div', '', 'flex flex-wrap items-center gap-x-3 gap-y-2');
    const searchHost = element('div', '', 'w-72 max-w-full');
    searchHost.append(this.listSearch());
    const filters = element('div', '', 'flex flex-wrap items-center gap-x-4 gap-y-2');
    const join = element('div', '', 'join');
    join.setAttribute('role', 'group');
    join.setAttribute('aria-label', tx('变更请求分组'));
    for (const key of changeRequestGroups) join.append(this.groupButton(key, groups[key]));
    filters.append(this.stateSwitch(rows), join);
    const actions = element('div', '', 'flex items-center gap-2');
    if (this.allows('create-change-request'))
      actions.append(
        button('新建变更请求', () => this.perform(() => this.startRequest()), false, {
          tone: 'primary',
          icon: 'git-pull-request-create',
          testid: 'pulls-new'
        })
      );
    controls.append(searchHost, filters, actions);
    header.append(controls);
    return header;
  }
  /** 新建或找到已有的变更请求后，同步选中态和详情地址。 */
  private async startRequest(): Promise<void> {
    const id = await startNewRequest(this.controller, this.navigate, this.localBranch);
    if (!id) return;
    this.show(id);
    this.navigate(changeRequestPath(id));
    this.render();
  }
  /**
   * 顶栏里的搜索框（`pulls-search`）：按标题在当前分组与状态里筛选，大小写不敏感。输入法组字期间不筛，组字结束再筛；重绘之后焦点与光标由
   * 协作界面按可访问名称还回来。
   */
  private listSearch(): HTMLElement {
    const label = element('label', '', 'input input-sm flex w-full items-center gap-2');
    const control = element('input', '', 'grow');
    control.type = 'search';
    control.autocomplete = 'off';
    control.value = this.query;
    control.placeholder = tx('搜索变更请求…');
    control.setAttribute('aria-label', tx('搜索变更请求'));
    control.dataset['testid'] = 'pulls-search';
    const update = () => {
      this.query = control.value;
      this.render();
    };
    control.addEventListener('input', event => {
      if (!(event as InputEvent).isComposing) update();
    });
    control.addEventListener('compositionend', update);
    label.append(icon('search', 'size-4 opacity-60'), control);
    return label;
  }
  /**
   * 列表的框（GitHub 的 Box）：这一组里这个状态、标题对得上搜索词的变更请求（新的在上）。某组还没读到时写明正在读取，离线时显示上次
   * 读到的结果。
   */
  private listBox(rows: readonly PullRequest[] | null): HTMLElement {
    const box = element('section', '', 'overflow-hidden rounded-box border border-base-300 bg-base-100');
    box.setAttribute('aria-label', tx('变更请求'));
    if (rows === null) {
      box.append(element('p', changeRequestGroupLoading[this.group], 'px-4 py-6 text-sm text-base-content/70'));
      return box;
    }
    const needle = this.query.trim().toLowerCase();
    const shown = rows.filter(pr => stateOf(pr) === this.state && pr.title.toLowerCase().includes(needle));
    if (!shown.length) {
      box.append(this.listEmpty(rows, needle));
      return box;
    }
    const list = element('ul', '', 'divide-y divide-base-300');
    list.dataset['group'] = this.group;
    list.dataset['state'] = this.state;
    for (const pr of shown) list.append(this.listRow(pr));
    box.append(list);
    return box;
  }
  /**
   * 状态切换（`pulls-state`，`data-state`、`data-count`、`aria-pressed`，GitHub 的「Open」「Closed」）：打开的是未送审与审核中，已关闭的是
   * 已关闭与已合并；条数是这一组已读到的。换状态即换地址（`?state=closed`）。
   */
  private stateSwitch(rows: readonly PullRequest[] | null): HTMLElement {
    const node = element('div', '', 'flex flex-wrap items-center gap-4');
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', tx('变更请求状态'));
    for (const state of changeRequestStates) {
      const count = rows === null ? null : rows.filter(pr => stateOf(pr) === state).length;
      const current = this.state === state;
      const toggle = element(
        'button',
        '',
        current ?
          'flex items-center gap-1.5 text-sm font-semibold text-base-content'
        : 'flex items-center gap-1.5 text-sm text-base-content/70 hover:text-base-content'
      );
      toggle.type = 'button';
      toggle.dataset['testid'] = 'pulls-state';
      toggle.dataset['state'] = state;
      toggle.dataset['count'] = count === null ? '' : String(count);
      toggle.dataset['routeControl'] = `pulls-state:${state}`;
      toggle.setAttribute('aria-pressed', String(current));
      toggle.append(icon(stateLooks[state].icon, 'size-4'), element('span', stateLooks[state].label));
      if (count !== null) toggle.append(element('span', String(count), 'tabular-nums', true));
      toggle.addEventListener('click', () => {
        this.state = state;
        this.render();
      });
      node.append(toggle);
    }
    return node;
  }
  /** 框里没有行时的说明：搜索不到、这一组在这个状态下没有、或工作台里还没有变更请求（写明怎样发起）。 */
  private listEmpty(rows: readonly PullRequest[], needle: string): HTMLElement {
    if (needle) return element('p', '没有匹配的变更请求', 'px-4 py-6 text-sm text-base-content/70');
    if (!this.controller.snapshot!.prs.length && !rows.length)
      return emptyState(
        'git-pull-request',
        '还没有变更请求',
        '分支推送之后，用「新建变更请求」、分支页或「我的修改」页送审；审核通过并通过检查后合并进主干。'
      );
    const text = rows.length ? stateEmpty[this.state] : changeRequestGroupEmpty[this.group];
    return element(
      'p',
      this.group === 'review' ? changeRequestGroupEmpty.review : text,
      'px-4 py-6 text-sm text-base-content/70'
    );
  }
  /**
   * 三组各自的变更请求（新的在上）；某组还没读到时为 null。待我审核按收件箱的标识取团队页里的行（窗口之外的已由控制器按标识带进团队页）；
   * 「我发起的」「全部」取服务端分页读到的行。
   */
  private groups(): Record<ChangeRequestGroup, readonly PullRequest[] | null> {
    const all = [...this.controller.snapshot!.prs].reverse();
    const inbox = this.controller.reviewInbox;
    const pending = inbox ? new Set(inbox.ids) : null;
    return {
      review: pending ? all.filter(pr => pending.has(pr.id)) : null,
      mine: this.controller.changeRequestList('mine')?.prs ?? null,
      all: this.controller.changeRequestList('all')?.prs ?? null
    };
  }
  /**
   * 一组的按钮（`change-request-group`，`data-group`、`data-count`（这一组已读到的条数，不分状态）、`aria-pressed`）：换组即换地址
   * （`?group=`）。
   */
  private groupButton(key: ChangeRequestGroup, items: readonly PullRequest[] | null): HTMLButtonElement {
    const node = element('button', '', 'btn join-item btn-xs gap-1.5');
    node.type = 'button';
    node.dataset['testid'] = 'change-request-group';
    node.dataset['group'] = key;
    node.dataset['count'] = items === null ? '' : String(items.length);
    node.dataset['routeControl'] = `pulls-group:${key}`;
    node.setAttribute('aria-pressed', String(this.group === key));
    if (this.group === key) node.classList.add('btn-active');
    node.append(element('span', changeRequestGroupLabels[key]));
    if (items !== null) node.append(element('span', String(items.length), 'badge badge-xs tabular-nums', true));
    node.addEventListener('click', () => {
      this.group = key;
      this.render();
    });
    return node;
  }
  /**
   * 列表的一行（`pull-row`，`data-pr-id`、`data-status`，GitHub 列表的一行）：按状态着色的图标、标题（`pull-row-title`，链到详情，可访问名称是
   * 「标题 · 状态」）与一行说明（状态、谁发起、哪条分支合并进主干）；待我审核的标出（`pull-row-review`），预览待刷新的标出（ADMIN-US-262，
   * 读屏经 `aria-describedby` 读出）。分页读到的变更请求可能在团队页窗口之外：点开时先按标识读进团队页，再打开。
   */
  private listRow(pr: PullRequest): HTMLElement {
    const status = prStatus[pr.status];
    const item = element(
      'li',
      '',
      'flex items-start gap-3 px-4 py-2.5 transition-colors hover:bg-base-200/50 focus-within:bg-base-200/50'
    );
    item.dataset['testid'] = 'pull-row';
    item.dataset['prId'] = pr.id;
    item.dataset['status'] = pr.status;
    item.append(icon(status.icon, `mt-0.5 size-4 ${statusColors[pr.status]}`));
    const body = element('div', '', 'min-w-0 flex-1 space-y-1');
    const titleLine = element('div', '', 'flex flex-wrap items-center gap-x-2 gap-y-1');
    const link = element('a', '', 'min-w-0 break-words font-semibold text-base-content hover:text-primary');
    link.href = siteHref(changeRequestPath(pr.id));
    link.dataset['testid'] = 'pull-row-title';
    link.append(userElement('span', pr.title), element('span', ` · ${tx(status.label)}`, 'sr-only', true));
    link.addEventListener('click', event => {
      if (plainClick(event)) this.openFromList(pr.id);
    });
    titleLine.append(link);
    if (this.controller.reviewInbox?.ids.includes(pr.id)) {
      const review = badge('待我审核', 'primary');
      review.dataset['testid'] = 'pull-row-review';
      titleLine.append(review);
    }
    body.append(titleLine, this.rowMeta(pr));
    if (this.listStale(pr)) {
      const marker = staleMarker(pr, 'list');
      link.setAttribute('aria-describedby', marker.id);
      titleLine.append(marker);
    }
    item.append(body);
    return item;
  }
  /** 一行的说明（GitHub 的「#267 · Jimmysh opened …」）：状态、谁发起、来源分支合并进主干。 */
  private rowMeta(pr: PullRequest): HTMLElement {
    const task = this.controller.snapshot!.tasks.find(item => item.id === pr.taskId);
    const meta = element('p', '', 'flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-base-content/70');
    meta.append(
      element('span', prStatus[pr.status].label),
      element('span', '·', '', true),
      avatar(this.who(pr.authorId), 'xs'),
      element('span', tx('{v0} 发起', { v0: this.who(pr.authorId) }), 'break-all', true),
      element('span', '·', '', true),
      branchPill(task?.name ?? shortId(pr.taskId)),
      icon('arrow-right', 'size-3 text-base-content/50'),
      element('span', '主干', branchPillClass)
    );
    return meta;
  }
  /**
   * 从列表打开一条：团队页窗口之外的先按标识读进来（详情、合并条件与讨论都从团队页里取），再选中；地址直接换到 `/pull/:id`
   * （协作:442：地址对选中态有权威，不等重绘之后的 reconcileRoute）。
   */
  private openFromList(prId: string): Promise<void> {
    return this.perform(async () => {
      if (!this.controller.snapshot!.prs.some(item => item.id === prId)) await this.controller.loadPr(prId);
      this.show(prId);
      this.navigate(changeRequestPath(prId));
      this.render();
    });
  }
  /**
   * 详情页（`pr-detail`，`data-tab` 是当前页签；详情元素是尺寸容器 `@container`）：页头、三个页签与当前页签的内容。候选、审核与讨论是 PR
   * 详情，打开时才读取；读到之前只有页头、页签与占位。
   */
  private detail(pr: PullRequest): HTMLElement {
    const view = element('div', '', '@container flex min-w-0 flex-col gap-4 px-4 pt-4 md:px-6');
    view.dataset['testid'] = 'pr-detail';
    view.dataset['prId'] = pr.id;
    view.dataset['tab'] = this.tab;
    const detail = this.controller.prDetail(pr.id);
    view.append(this.header(pr), this.tabBar(pr, detail));
    const panel = tabPanel('pr', this.tab, 'min-w-0');
    view.append(panel);
    if (!detail) {
      panel.append(skeleton());
      return view;
    }
    this.openRefresh(pr, detail);
    this.syncConflicts(pr, detail);
    const content = {
      conversation: () => this.conversation(pr, detail),
      commits: () => this.versions(pr, detail),
      files: () => this.changes(pr, detail)
    }[this.tab]();
    panel.append(content);
    return view;
  }
  /**
   * 页头（`pr-header`，三个页签共用，GitHub 详情页的标题区）：标题与状态操作，下面一行是状态胶囊（`pr-state`）与「谁请求把哪条分支合并进
   * 主干 · 修订 N」（`pr-state-line`）；本机还有未推送的修改时写明（ADMIN-US-262 AC#5），离线时写明离线（`pr-offline`，ADMIN-US-263 AC#1）。
   */
  private header(pr: PullRequest): HTMLElement {
    const user = this.controller.user!;
    const task = this.controller.snapshot!.tasks.find(item => item.id === pr.taskId);
    const card = element('header', '', 'min-w-0 space-y-2');
    card.dataset['testid'] = 'pr-header';
    const top = element('div', '', 'flex flex-wrap items-start justify-between gap-3');
    top.append(userElement('h1', pr.title, 'min-w-0 break-words text-2xl'));
    const actions = this.stateActions(pr);
    const bar = element('div', '', 'flex flex-wrap items-center gap-2');
    const copy = button(
      '复制链接',
      () => {
        copyIntoClipboard(absoluteUrl(changeRequestPath(pr.id, this.tab)));
        copied(copy);
      },
      false,
      { tone: 'ghost', size: 'sm', icon: 'link', testid: 'pr-copy-link' }
    );
    bar.append(...actions, copy);
    top.append(bar);
    card.append(top, this.stateLine(pr, task));
    const unpushed = this.localUnpushed(pr, task?.ownerId === user.id);
    if (unpushed) {
      const note = element(
        'p',
        tx('本机还有 {v0} 项未推送，审核的仍是已推送的版本', { v0: unpushed }),
        'text-sm text-warning',
        true
      );
      note.setAttribute('role', 'status');
      note.dataset['testid'] = 'pr-unpushed-note';
      card.append(note);
    }
    if (!this.controller.online) card.append(offlineNote(pr));
    return card;
  }
  /** 状态胶囊（按状态着色）与「谁请求把哪条分支合并进主干」（GitHub 的「… wants to merge into main from …」），后面是修订号。 */
  private stateLine(pr: PullRequest, task: Task | undefined): HTMLElement {
    const status = prStatus[pr.status];
    const line = element('div', '', 'flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-base-content/70');
    line.dataset['testid'] = 'pr-state-line';
    const pill = element(
      'span',
      '',
      `inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm font-medium ${statePills[pr.status]}`
    );
    pill.dataset['testid'] = 'pr-state';
    pill.dataset['status'] = pr.status;
    pill.append(icon(status.icon, 'size-4'), element('span', status.label));
    const sentence = withParts(
      pr.status === 'merged' ? '{v0} 的 {v1} 已合并进 {v2}' : '{v0} 请求把 {v1} 合并进 {v2}',
      {},
      {
        v0: element('span', this.who(pr.authorId), 'font-medium text-base-content', true),
        v1: branchLink(task?.name ?? shortId(pr.taskId), this.navigate),
        v2: element('span', '主干', branchPillClass)
      },
      'inline-flex flex-wrap items-center gap-x-1 gap-y-1'
    );
    line.append(pill, sentence, element('span', tx('修订 {v0}', { v0: pr.revision }), '', true));
    return line;
  }
  /**
   * 页签（`pr-tab`，`data-tab`；WAI-ARIA 页签组，左右方向键移动，GitHub 的 Conversation / Commits / Files changed）：对话写讨论条数，改动写合并
   * 预览的改动数（读到之后）；版本的条数要读来源分支的版本，打开版本页签时才读，不写。换页签即换地址（`?tab=`）。
   */
  private tabBar(pr: PullRequest, detail: PullRequestDetail | undefined): HTMLElement {
    const candidate = detail ? currentSummary(pr, detail) : null;
    const counts: Readonly<Record<ChangeRequestTab, number | null>> = {
      conversation: detail ? detail.threads.filter(thread => thread.prId === pr.id).length : null,
      commits: null,
      files: candidate ? this.changeCount(candidate) : null
    };
    const items = changeRequestTabs.map(id => ({ id, ...tabLooks[id], count: counts[id] ?? 0, quietCount: true }));
    const list = tabList('变更请求页签', 'pr', items, this.tab, (id, focus) => {
      this.tab = id;
      this.render();
      if (focus) document.getElementById(`pr-tab-${id}`)?.focus();
    });
    list.classList.add('sticky', 'top-0', 'z-20', 'border-b', 'border-base-300', 'bg-base-100');
    list.querySelectorAll<HTMLElement>('[role="tab"]').forEach((node, index) => {
      node.dataset['testid'] = 'pr-tab';
      node.dataset['tab'] = changeRequestTabs[index]!;
      node.dataset['routeControl'] = `pr-tab:${changeRequestTabs[index]!}`;
    });
    return list;
  }
  /**
   * 对话页签（GitHub 的 Conversation）：左边依次是说明（`pr-description`）、讨论与审核结论的时间线（`pr-discussions`）、合并框
   * （`merge-checklist`）与整条变更请求的评论框（`pr-comment-form`）；右边一栏是审核者、分支、通知订阅与参与者（`pr-sidebar`）。详情够宽
   * （容器查询 `@4xl`）时两栏并排，窄时侧栏排在最后。
   */
  private conversation(pr: PullRequest, detail: PullRequestDetail): HTMLElement {
    const grid = element('div', '', 'grid min-w-0 items-start gap-6 @4xl:grid-cols-[minmax(0,1fr)_16rem]');
    const main = element('div', '', 'flex min-w-0 flex-col gap-4');
    main.append(this.description(pr), this.discussions(pr, detail), this.checklist(pr, detail));
    const form = this.commentForm(pr);
    if (form) main.append(form);
    grid.append(main, this.sidebar(pr, detail));
    return grid;
  }
  /** 说明（`pr-description`，GitHub 对话的第一条）：谁发起与说明；没有说明时写明。 */
  private description(pr: PullRequest): HTMLElement {
    const name = this.who(pr.authorId);
    const card = element('article', '', 'overflow-hidden rounded-box border border-base-300 bg-base-100');
    card.dataset['testid'] = 'pr-description';
    const head = element(
      'header',
      '',
      'flex flex-wrap items-center gap-2 border-b border-base-300 bg-base-200/60 px-4 py-2 text-sm'
    );
    head.append(avatar(name, 'xs'), element('span', tx('{v0} 发起了这条变更请求', { v0: name }), 'break-all', true));
    const body = element('div', '', 'px-4 py-3 text-sm');
    if (!pr.description) {
      body.append(element('p', '没有说明', 'italic text-base-content/60'));
      card.append(head, body);
      return card;
    }
    const prose = userElement('p', pr.description, 'whitespace-pre-wrap break-words');
    // 很长的说明先折叠成三行（照 GitHub 的展开说明）：全文很长或换行很多时给「展开说明」，点开就地展开、再点收起
    const long = pr.description.length >= 600 || [...pr.description.matchAll(/\n/g)].length >= 10;
    if (!long) {
      body.append(prose);
      card.append(head, body);
      return card;
    }
    prose.classList.add('line-clamp-3');
    const toggle = button(
      '展开说明',
      () => {
        const clamped = prose.classList.toggle('line-clamp-3');
        (toggle.lastChild as Text).textContent = tx(clamped ? '展开说明' : '收起说明');
        toggle.firstElementChild?.classList.toggle('rotate-180', !clamped);
      },
      false,
      { tone: 'ghost', size: 'xs', icon: 'chevron-down', testid: 'pr-description-expand' }
    );
    body.append(prose, toggle);
    card.append(head, body);
    return card;
  }
  /** 右侧栏（`pr-sidebar`，GitHub 对话页签的右栏）：审核者、分支、通知订阅与参与者。 */
  private sidebar(pr: PullRequest, detail: PullRequestDetail): HTMLElement {
    const aside = element('aside', '', 'flex min-w-0 flex-col divide-y divide-base-300 text-sm');
    aside.dataset['testid'] = 'pr-sidebar';
    aside.setAttribute('aria-label', tx('变更请求信息'));
    aside.append(
      this.sideReviewers(pr, detail),
      this.sideBranch(pr),
      this.sideNotifications(pr),
      this.sideParticipants(pr, detail)
    );
    return aside;
  }
  /**
   * 审核者（`pr-side-reviewers`）：各审批阶段已有几人、要几人与计入的人（`pr-side-stage`，`data-complete`），退回修改的人（`pr-side-blocker`）；
   * 没有审批阶段时写「无需审核」。详细的进度、出路与结论动作在合并框里。
   */
  private sideReviewers(pr: PullRequest, detail: PullRequestDetail): HTMLElement {
    const block = sideBlock(tx('审核者'), 'pr-side-reviewers');
    const list = element('ul', '', 'space-y-2');
    for (const stage of detail.governance.stages) {
      const state: CheckState = stage.complete ? 'ok' : 'pending';
      const row = element('li', '', 'flex items-start gap-2');
      row.dataset['testid'] = 'pr-side-stage';
      row.dataset['complete'] = String(stage.complete);
      const text = element('div', '', 'min-w-0 space-y-0.5');
      text.append(
        withUserContent(
          '{v0}：{v1}/{v2}',
          { v0: stage.name, v1: stage.approved, v2: stage.minimum },
          'v0',
          'break-words'
        )
      );
      if (stage.approverIds.length)
        text.append(
          element(
            'p',
            stage.approverIds.map(id => this.who(id)).join(tx('、')),
            'break-all text-xs text-base-content/70',
            true
          )
        );
      row.append(icon(checkIcons[state].name, `mt-0.5 size-4 ${checkIcons[state].color}`), text);
      list.append(row);
    }
    for (const blocker of detail.governance.blockers.filter(item => item.prId === pr.id)) {
      const row = element('li', '', 'flex items-start gap-2');
      row.dataset['testid'] = 'pr-side-blocker';
      row.append(
        icon('circle-x', 'mt-0.5 size-4 text-error'),
        element('span', tx('{v0} 退回修改', { v0: this.who(blocker.reviewerId) }), 'break-all', true)
      );
      list.append(row);
    }
    block.append(list.childElementCount ? list : element('p', '无需审核', 'text-base-content/70'));
    return block;
  }
  /** 分支（`pr-side-branch`）：来源分支合并进主干，以及去分支页。 */
  private sideBranch(pr: PullRequest): HTMLElement {
    const block = sideBlock(tx('分支'), 'pr-side-branch');
    const task = this.controller.snapshot!.tasks.find(item => item.id === pr.taskId);
    const line = element('p', '', 'flex flex-wrap items-center gap-1.5');
    line.append(
      branchLink(task?.name ?? shortId(pr.taskId), this.navigate),
      icon('arrow-right', 'size-3.5 text-base-content/50'),
      element('span', '主干', branchPillClass)
    );
    const link = element('a', '在分支页查看', 'link link-primary text-xs');
    link.href = siteHref(workbenchPath('branches'));
    link.addEventListener('click', event => {
      if (plainClick(event)) this.navigate(workbenchPath('branches'));
    });
    block.append(line, link);
    return block;
  }
  /** 通知（`pr-side-notifications`，GitHub 的 Notifications）：订阅与取消订阅，写明现在会不会收到这条变更请求的动态。 */
  private sideNotifications(pr: PullRequest): HTMLElement {
    const block = sideBlock(tx('通知'), 'pr-side-notifications');
    const subscribed = pr.subscribers.includes(this.controller.user!.id);
    block.append(
      button(
        subscribed ? '取消订阅' : '订阅通知',
        () => this.run({ type: 'subscribe', prId: pr.id, subscribed: !subscribed }),
        false,
        { icon: 'bell', className: 'w-full' }
      ),
      element(
        'p',
        subscribed ? '你会收到这条变更请求的动态通知' : '订阅之后，这条变更请求的动态会通知你',
        'text-xs text-base-content/70'
      )
    );
    return block;
  }
  /** 参与者（`pr-side-participants`，GitHub 的 Participants）：发起人、讨论里发过言的人与给过结论的审核者，头像旁写名字。 */
  private sideParticipants(pr: PullRequest, detail: PullRequestDetail): HTMLElement {
    const ids = [
      ...new Set([
        pr.authorId,
        ...detail.threads
          .filter(thread => thread.prId === pr.id)
          .flatMap(thread => thread.comments.map(c => c.authorId)),
        ...detail.reviews.filter(review => review.prId === pr.id).map(review => review.reviewerId)
      ])
    ];
    const block = sideBlock(tx('{v0} 位参与者', { v0: ids.length }), 'pr-side-participants');
    const list = element('ul', '', 'space-y-1');
    for (const id of ids) {
      const name = this.who(id);
      const item = element('li', '', 'flex min-w-0 items-center gap-2');
      item.append(avatar(name, 'xs'), element('span', name, 'min-w-0 truncate', true));
      list.append(item);
    }
    block.append(list);
    return block;
  }
  /**
   * 本机还没推送的项数（ADMIN-US-262 AC#5「推送前页面写明本机还有 N 项未推送、审核的仍是已推送的版本」）：变更请求审核中、我是分支所有者、
   * 本机打开着的正是这条分支时取本机的 ↑N；其余为 0（不写）。
   *
   * @param owned - 我是这条分支的所有者
   */
  private localUnpushed(pr: PullRequest, owned: boolean): number {
    const local = this.localBranch();
    return pr.status === 'review' && owned && local?.id === pr.taskId ? local.unpushed : 0;
  }
  /**
   * 状态操作（ADMIN-US-262）：升级前未送审的那一条给分支所有者「送审」（无需审核时为「请求合并」）；未送审与审核中的给能管理它的
   * 成员「撤回」（作者）或「关闭」（有合并权的其他成员），同一条 `pr_state` 改为已关闭；已关闭的、分支还没合并时给「重新打开」，改回
   * 审核中（服务端在同一事务里生成合并预览）。分三步时的单独请求审核与「重开为未送审」不再有入口。
   */
  private stateActions(pr: PullRequest): HTMLElement[] {
    const actions: HTMLElement[] = [];
    if (pr.status === 'draft' && this.submitsDraft(pr)) actions.push(this.submitDraftButton(pr));
    if (!this.managesPr(pr)) return actions;
    if (pr.status === 'draft' || pr.status === 'review') actions.push(this.withdrawButton(pr));
    if (pr.status === 'closed' && !this.branchMerged(pr))
      actions.push(
        button(
          '重新打开',
          () => this.run({ type: 'pr_state', prId: pr.id, status: 'review', expectedRevision: pr.revision }),
          false,
          { tone: 'ghost', icon: 'git-pull-request', testid: 'change-request-reopen' }
        )
      );
    return actions;
  }
  /** 撤回（我是作者）或关闭（有合并权的其他成员）：同一条命令，改为已关闭；讨论与历史保留。 */
  private withdrawButton(pr: PullRequest): HTMLElement {
    const own = pr.authorId === this.controller.user!.id;
    const node = button(
      own ? '撤回' : '关闭',
      () => this.run({ type: 'pr_state', prId: pr.id, status: 'closed', expectedRevision: pr.revision }),
      false,
      { tone: 'ghost', icon: 'git-pull-request-closed', testid: 'change-request-withdraw' }
    );
    node.dataset['role'] = own ? 'withdraw' : 'close';
    return node;
  }
  /** 升级前未送审的那一条的「送审」：送审对话框预填它原来的标题与说明，确认后同一条进入审核中（AC#8）。 */
  private submitDraftButton(pr: PullRequest): HTMLElement {
    const merge = protectionOf(this.controller.snapshot!.policy.stages) === 'none';
    return button(merge ? '请求合并' : '送审', () => this.perform(() => this.submitDraft(pr)), false, {
      tone: 'primary',
      icon: 'send',
      testid: 'change-request-submit'
    });
  }
  /**
   * 送审未送审的那一条（与「新建变更请求」同一段，`new-request.ts`）：确认之后发送审命令（带它的标识与云端分支头）；分支在确认之前有了新的
   * 版本时重读之后再确认，另一个标签页先送审了时打开已有的那一条。这一条已不是未送审（别处送审或撤回了）时什么都不做。
   */
  private async submitDraft(pr: PullRequest): Promise<void> {
    const local = this.localBranch();
    const outcome = await newRequest(this.controller, pr.taskId, {
      unpushed: local?.id === pr.taskId ? local.unpushed : 0
    });
    if (outcome.kind !== 'submitted' && outcome.kind !== 'exists') return;
    // 原地送审由控制器刷新详情；响应到达时用户可能已经返回列表或打开了别的请求。
    if (this.selected !== pr.id || outcome.prId === pr.id) return;
    this.show(outcome.prId);
    // 地址直接跟上（协作:442：地址对选中态有权威，不等重绘之后的 reconcileRoute）；另一个标签页先送审时打开已有那一条的地址
    this.navigate(changeRequestPath(outcome.prId));
    this.render();
  }
  /**
   * 改动页签（`pr-changes`，GitHub 的 Files changed）：三方合并预览与冲突（所有有查看权的成员都看得到，无权改值时只读，ADMIN-US-255）、尚无候选
   * 时的来源变化，或最终候选相对目标版本的差异（检查结果就地标出，行上可以评论）。团队页里的变更请求已指向详情还没读到的新预览时先显示占位。
   */
  private changes(pr: PullRequest, detail: PullRequestDetail): HTMLElement {
    const view = section('改动', { icon: 'file-diff', level: 3, className: 'min-w-0' });
    view.dataset['testid'] = 'pr-changes';
    if (!['closed', 'merged'].includes(pr.status)) view.append(this.previewControls(pr, detail));
    if (!pr.candidateId) {
      const task = this.controller.snapshot!.tasks.find(value => value.id === pr.taskId)!;
      const group = element('div', '', 'space-y-2');
      group.append(
        element('h4', '来源版本的改动（尚未形成最终合并预览）', 'text-sm font-semibold'),
        this.sourceChanges(task)
      );
      view.append(group);
      return view;
    }
    const candidate = currentSummary(pr, detail);
    view.append(candidate ? this.candidateContent(pr, detail, candidate) : skeleton());
    return view;
  }
  /**
   * 定位到改动里的一处（合并框里的检查、讨论上的「定位到改动」）：切到改动页签，差异表翻到并高亮那条记录的那个字段（ADMIN-US-255 AC#7）。
   */
  private locate(pr: PullRequest, recordId: string, field: string | null) {
    this.located = { prId: pr.id, recordId, field };
    this.tab = 'files';
    this.render();
    globalThis.requestAnimationFrame?.(() =>
      document
        .querySelector<HTMLElement>('[data-testid="diff-field"][data-highlighted="true"]')
        ?.scrollIntoView?.({ block: 'center' })
    );
  }
  /**
   * 冲突或不通过的检查（AC#3），每项一行：在哪（记录显示名 · 字段标签）、检查的说明与出路。检查项落在当前合并预览某处冲突的选择上时
   * （键 `记录/字段`，如那处手动填写的名称），出路是重新处理这处冲突，能改值的人另有「重新处理这处冲突」（ADMIN-US-255 AC#7）。
   * 清单上冲突一项列冲突（`kind` 为 `conflict`），检查一项列检查（`check`），各带「在改动里查看」。
   */
  private issueList(
    pr: PullRequest,
    detail: PullRequestDetail,
    candidate: CandidateSummary,
    kind: 'conflict' | 'check'
  ): HTMLElement {
    const list = element('ul', '', 'space-y-2');
    const issue = (kind: 'conflict' | 'check', where: HTMLElement, outlet: string, actions: HTMLElement[] = []) => {
      const item = element(
        'li',
        '',
        'flex items-start gap-2 rounded-box border border-error/40 bg-error/10 px-3 py-2 text-sm'
      );
      item.dataset['testid'] = 'preview-issue';
      item.dataset['issue'] = kind;
      const text = element('div', '', 'min-w-0 space-y-0.5');
      text.append(
        wrap('p', where, 'break-words font-medium'),
        element('p', tx('出路：{v0}', { v0: tx(outlet) }), 'text-base-content/70', true)
      );
      if (actions.length) {
        const bar = element('div', '', 'flex flex-wrap gap-2 pt-1');
        bar.append(...actions);
        text.append(bar);
      }
      item.append(icon('circle-x', 'mt-0.5 size-4 shrink-0 text-error'), text);
      list.append(item);
    };
    if (kind === 'conflict')
      for (const conflict of candidate.conflicts)
        issue(
          'conflict',
          withParts('冲突：{v0}', {}, { v0: this.place(candidate, conflict.recordId, conflict.field) }),
          conflictOutlet
        );
    if (kind === 'check') this.checkIssues(pr, detail, candidate, issue);
    return list;
  }
  /** 检查一项的逐条：在哪与说明、出路，「在改动里查看」与（落在冲突选择上、能改值时）「重新处理这处冲突」。 */
  private checkIssues(
    pr: PullRequest,
    detail: PullRequestDetail,
    candidate: CandidateSummary,
    issue: (kind: 'conflict' | 'check', where: HTMLElement, outlet: string, actions?: HTMLElement[]) => void
  ): void {
    for (const check of candidate.checks) {
      const locate = button('在改动里查看', () => this.locate(pr, check.recordId, check.field), false, {
        size: 'xs',
        testid: 'diff-check'
      });
      locate.dataset['recordId'] = check.recordId;
      if (check.field !== null) locate.dataset['field'] = check.field;
      const key = `${check.recordId}/${check.field}`;
      const chosen = candidate.resolutions.some(resolution => resolution.key === key);
      const actions = chosen && this.managesPr(pr) ? [locate, this.reopenButton(pr, detail, key)] : [locate];
      issue(
        'check',
        withParts(
          '检查不通过：{v0}：{v1}',
          { v1: tx(check.message) },
          { v0: this.place(candidate, check.recordId, check.field) }
        ),
        chosen ? resolutionOutlet : checkOutlet,
        actions
      );
    }
  }
  /** 「重新处理这处冲突」（ADMIN-US-255 AC#7）：打开冲突处理面板，定位到那一处。 */
  private reopenButton(pr: PullRequest, detail: PullRequestDetail, key: string): HTMLElement {
    const node = button(
      '重新处理这处冲突',
      () => {
        this.render();
        this.openConflicts(pr, detail, key);
      },
      false,
      { size: 'xs', tone: 'ghost', icon: 'git-compare', testid: 'diff-check-conflict' }
    );
    node.dataset['conflictKey'] = key;
    return node;
  }
  /**
   * 一处冲突或检查在界面上的位置：「记录显示名 · 字段标签」（AC#3），整条记录的冲突写「整条记录」。记录取合并预览的结果，结果里没有时
   * （被删除）取主干上的；都没读到时写正在读取，读到之后重绘。不写记录标识（ADMIN-US-255 AC#7）。记录显示名是用户内容，标
   * `data-user-content`，英文界面的未翻译文字走查不把它当作漏翻的文案。
   */
  private place(candidate: CandidateSummary, recordId: string, field: string | null): HTMLElement {
    const schema = this.controller.schema();
    const found = this.recordName(candidate, recordId);
    if (!schema || !found) return element('span', '正在读取记录…');
    const node = element('span');
    node.append(
      userElement('span', found.name),
      ` · ${field === null ? tx('整条记录') : tx(fieldText(schema, found.entity, field))}`
    );
    return node;
  }
  /** 一条记录的显示名与实体（取法同 {@link PullRequestView.place}）；记录或数据模式没读到时为 null。 */
  private recordName(candidate: CandidateSummary, recordId: string): { name: string; entity: string } | null {
    const schema = this.controller.schema();
    const rows = [this.controller.candidateContent(candidate.id)?.records, this.recordsAt(candidate.target)];
    const row = rows
      .map(records => (records && Object.hasOwn(records, recordId) ? records[recordId] : undefined))
      .find(value => value !== undefined);
    if (!schema || !row) return null;
    return { name: titleOf(schemaModel(schema).entity(row.entity), recordId, row), entity: row.entity };
  }
  /**
   * 讨论的定位在界面上的写法（ADMIN-US-263 AC#8）：字段讨论写「记录显示名 · 字段标签」，记录讨论写记录显示名，整条变更请求的写「整条变更
   * 请求」；不写记录标识与字段名。记录取讨论锚定的那份合并预览的结果（没有时取主干上的），没读到时写正在读取。
   */
  private threadPlace(detail: PullRequestDetail, thread: Thread): HTMLElement {
    if (thread.recordId === null) return element('span', '整条变更请求');
    const candidate =
      thread.candidateId !== null && Object.hasOwn(detail.candidates, thread.candidateId) ?
        detail.candidates[thread.candidateId]
      : null;
    if (candidate === null) return element('span', '正在读取记录…');
    if (thread.field !== null) return this.place(candidate, thread.recordId, thread.field);
    const name = this.recordName(candidate, thread.recordId)?.name;
    return name === undefined ? element('span', '正在读取记录…') : userElement('span', name);
  }
  /**
   * 版本页签（`pr-history`，GitHub 的 Commits）：来源分支在起点之后的版本（新的在上，展开看记录）与历史合并预览和审核；打开这个页签时才读取。
   * 从历史打开变更请求时（{@link PullRequestView.show} 带 `history`）落在这个页签上。
   */
  private versions(pr: PullRequest, detail: PullRequestDetail): HTMLElement {
    const view = element('div', '', 'min-w-0');
    view.dataset['testid'] = 'pr-history';
    view.append(this.commits(pr, detail));
    return view;
  }
  /**
   * 版本历史：按 PR 分页读取来源任务在起点之后的提交，从新到旧列出，末尾可加载更早的提交；之后是历史候选。来源分支是更新出来的（接替自另一条，
   * ADMIN-US-257 AC#3）时，标题旁有「更新前的历史」（`pr-prior-history`）：打开 ADMIN-US-256 的同一个只读对话框，从被接替的那条起，经「更早」
   * 逐级回看每一次更新之前的版本。
   */
  private commits(pr: PullRequest, detail: PullRequestDetail) {
    const view = element('div', '', 'space-y-3');
    const title = element('div', '', 'flex flex-wrap items-center gap-2');
    title.append(element('h4', '版本历史', 'text-sm font-semibold'));
    const prior = this.controller.snapshot?.tasks.find(task => task.id === pr.taskId)?.succeededFrom ?? null;
    if (prior !== null)
      title.append(
        button('更新前的历史', () => void priorHistoryDialog(this.controller, prior), false, {
          tone: 'ghost',
          size: 'xs',
          icon: 'history',
          testid: 'pr-prior-history'
        })
      );
    view.append(title);
    const branch = { prId: pr.id };
    const history = this.controller.commitHistory(branch);
    if (!history) view.append(skeleton());
    const list = element('div', '', 'divide-y divide-base-300 rounded-box border border-base-300 empty:hidden');
    for (const commit of history?.commits ?? []) {
      const { details, open } = lazyDetails(`source-commit:${commit.id}`, this.disclosures);
      details.dataset['commitId'] = commit.id;
      details.className = 'group/commit';
      const summary = element(
        'summary',
        '',
        'flex cursor-pointer list-none items-center gap-3 px-3 py-2.5 text-sm hover:bg-base-200/60'
      );
      summary.append(
        icon('chevron-down', 'size-4 -rotate-90 transition group-open/commit:rotate-0'),
        userElement('span', commit.message, 'min-w-0 flex-1 truncate font-medium'),
        element('span', this.who(commit.authorId), 'hidden truncate text-xs text-base-content/70 sm:inline', true),
        code(shortId(commit.id), commit.id)
      );
      details.append(summary);
      const body = element('div', '', 'space-y-3 px-3 pb-3');
      body.append(
        element(
          'p',
          tx('父版本：{v0}', { v0: this.versionText(commit.parentIds[0]) }),
          'text-xs text-base-content/70',
          true
        )
      );
      if (open) body.append(this.commitRecords(commit.id));
      details.append(body);
      list.append(details);
    }
    view.append(list);
    if (history?.hasEarlier)
      view.append(
        button('加载更早的版本', () => this.perform(() => this.controller.loadEarlierCommits(branch)), false, {
          tone: 'ghost',
          size: 'xs'
        })
      );
    view.append(this.candidateHistory(pr, detail));
    return view;
  }
  private candidateHistory(pr: PullRequest, detail: PullRequestDetail) {
    const { details: history, open } = lazyDetails(`candidate-history:${pr.id}`, this.disclosures);
    history.className = 'group/candidates rounded-box border border-base-300';
    const summary = element(
      'summary',
      '',
      'flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium hover:bg-base-200/60'
    );
    summary.append(
      icon('chevron-down', 'size-4 -rotate-90 transition group-open/candidates:rotate-0'),
      element('span', '历史合并预览与审核')
    );
    history.append(summary);
    if (!open) return history;
    const body = element('div', '', 'space-y-2 px-3 pb-3');
    Object.values(detail.candidates)
      .filter(c => c.prId === pr.id)
      .forEach(c => {
        const { details: item, open: itemOpen } = lazyDetails(`candidate:${c.id}`, this.disclosures);
        item.className = 'rounded-field bg-base-200/60 px-3 py-2';
        item.append(
          element(
            'summary',
            tx('{v0} · 策略 v{v1}', { v0: shortId(c.id), v1: c.policyVersion }),
            'cursor-pointer text-sm',
            true
          )
        );
        if (itemOpen) item.append(this.candidateRecords(c.id));
        detail.reviews
          .filter(r => r.candidateId === c.id)
          .forEach(r => {
            const line = element(
              'p',
              `${this.who(r.reviewerId)} · ${tx(reviewLabel(r.decision))} · ${r.reason}`,
              'text-xs text-base-content/70',
              true
            );
            if (r.decision === 'approve' && this.controller.snapshot?.policy.keepApprovals) {
              line.append(` · ${tx('批准所针对的预览 {v0}', { v0: shortId(c.id) })}`);
              line.dataset['approvalPreview'] = c.id;
            }
            item.append(line);
          });
        body.append(item);
      });
    history.append(body);
    return history;
  }
  /** 提交头对应的记录：共享分支根没有记录（不请求）；内容未加载时返回 undefined，并触发加载。 */
  private recordsAt(id: string): Records | undefined {
    return id === this.controller.snapshot?.root ? {} : this.controller.commitContent(id)?.records;
  }
  /** 版本在界面上的写法：共享分支根（以及没有父的提交）显示为「空」，与没有任何合并时一致；其余显示短标识。 */
  private versionText(id: string | undefined): string {
    return id === undefined || id === this.controller.snapshot?.root ? tx('空') : shortId(id);
  }
  private commitRecords(id: string) {
    const commit = this.controller.commitContent(id);
    const schema = this.controller.schema();
    return commit && schema ? readOnlyRecords(commit.records, schema) : loading();
  }
  private candidateRecords(id: string) {
    const candidate = this.controller.candidateContent(id);
    const schema = this.controller.schema();
    return candidate && schema ? readOnlyRecords(candidate.records, schema) : loading();
  }
  /** 来源相对起点的记录差异；两个提交与数据模式都加载完成前先显示占位。 */
  private sourceChanges(task: Task) {
    const before = this.recordsAt(task.base);
    const after = this.recordsAt(task.head);
    const schema = this.controller.schema();
    return before && after && schema ? diffTable(before, after, schema, { key: `source:${task.id}` }) : loading();
  }
  private run(command: Omit<Command, 'operationId'> | Record<string, unknown>) {
    return this.runLazily(() => command);
  }
  /** 命令在 perform 内才构造，构造过程抛出的错误同样由 perform 统一报告。 */
  private runLazily(command: () => Omit<Command, 'operationId'> | Record<string, unknown>) {
    return this.perform(() => this.controller.run(command()));
  }
  /** 发一条合并的命令；被检查拦下时，提示逐处写明在哪（{@link PullRequestView.withPlaces}）。 */
  private runMerge(candidate: CandidateSummary, command: Record<string, unknown>) {
    return this.perform(async () => {
      try {
        await this.controller.run(command);
      } catch (error) {
        throw this.withPlaces(candidate, error);
      }
    });
  }
  /**
   * 预览记下检查通过、合并时却被重算的检查拦下（部署在预览生成之后换了检查，ADMIN-US-291）：页面上的清单还是旧的，所以把拒绝里逐处的
   * 清单写进提示，说法同一键合并。拒绝里没有清单的、别的拒绝原样交回。
   */
  private withPlaces(candidate: CandidateSummary, error: unknown): unknown {
    if (!(error instanceof CollaborationError) || error.code !== 'checks') return error;
    const { count, checks } = error.details as { readonly count?: number; readonly checks?: readonly Check[] };
    if (count === undefined || checks === undefined) return error;
    const issues = checks.map(check => {
      const found = this.recordName(candidate, check.recordId);
      return { ...check, entity: found?.entity ?? null, title: found?.name ?? null };
    });
    return new CollaborationError('checks', failedChecksText(count, issues, this.controller.schema()), error.details);
  }
  /** 一个入口此刻可不可用：查功能权限表（ADMIN-US-242），读工作台本机库的授权快照，不读成员列表。 */
  private allows(key: SpaceFeatureKey): boolean {
    return this.controller.feature(key).state === 'available';
  }
  /**
   * 对象级条件里要看的单项权限（有没有合并权、审核权）：读同一份授权快照。只在入口经 {@link PullRequestView.allows} 判为可用之后
   * 叠加，不单独决定入口出不出现。
   */
  private holds(permission: Permission): boolean {
    return this.controller.grants().permissions.includes(permission);
  }
  /**
   * 生成合并预览、撤回或关闭、重新打开（`managePr()`）：功能可用，且没有合并权时须是来源分支的当前所有者（对象级条件，ADMIN-US-254：移交
   * 之后由新所有者管理）。
   */
  private managesPr(pr: PullRequest): boolean {
    const task = this.controller.snapshot!.tasks.find(item => item.id === pr.taskId);
    return this.allows('manage-change-request') && (task?.ownerId === this.controller.user!.id || this.holds('merge'));
  }
  /** 送审未送审的那一条（送审命令的 `editTask()`）：功能可用，且是来源分支的所有者（对象级条件）。 */
  private submitsDraft(pr: PullRequest): boolean {
    const task = this.controller.snapshot!.tasks.find(item => item.id === pr.taskId);
    return this.allows('create-change-request') && task?.ownerId === this.controller.user!.id;
  }
  /** 来源分支已经合并进主干（有已合并的变更请求）：已关闭的不能再重新打开。 */
  private branchMerged(pr: PullRequest): boolean {
    return this.controller.snapshot!.prs.some(item => item.taskId === pr.taskId && item.status === 'merged');
  }
  /**
   * 这一条上还能撤销阻塞意见与处理讨论（ADMIN-US-262 AC#13，服务端 `access.ts` 的 `unmergedPr()`）：进行中的，或已关闭而来源分支还没合并
   * 的——撤回不清除退回修改与必须处理的讨论，它们按分支拦着合并，已关闭的那条上同样要能解除。
   */
  private unblockable(pr: PullRequest): boolean {
    return pr.status === 'draft' || pr.status === 'review' || (pr.status === 'closed' && !this.branchMerged(pr));
  }
  /**
   * 有审核权但不合格的原因（C08、ADMIN-US-242）：作者本人、来源分支的当前或历任所有者、写过来源分支上版本的人不能审核（ADMIN-US-254，
   * C05 修订第 ① 项前三类）；有审批阶段时不在任何阶段的审核人名单里也不行；在当前合并预览上手动填写过取值的人不能批准它（ADMIN-US-263，
   * 第四类），退回修改照常。判定与服务端同一个函数（`approval.ts` 的 `reviewExclusion()`），名单读自变更请求详情。合格时为 null。
   *
   * @param detail - 变更请求详情（来源分支的两份名单）
   * @param candidate - 当前合并预览；还没有或还没读到时为 null
   */
  private reviewIneligible(
    pr: PullRequest,
    detail: PullRequestDetail,
    candidate: CandidateSummary | null
  ): ReviewIneligible | null {
    const userId = this.controller.user!.id;
    const excluded = reviewExclusion(pr, candidate, detail.governance.branch)(userId);
    if (excluded !== null && excluded !== 'manual-value') return excluded;
    if (!listedInStages(this.controller.snapshot!.policy, userId)) return 'not-assigned';
    return excluded;
  }
  /** 候选是否仍是当前版本：来源、目标、策略与数据模式都没有变（与服务端同一份口径，`preview.ts`）。 */
  private isCurrent(candidate: CandidateSummary, task: Task): boolean {
    return previewState(candidate, this.now(task)) === 'current';
  }
  /** 此刻的现值：分支头、主干头、策略修订与数据模式版本。 */
  private now(task: Task): PreviewNow {
    const data = this.controller.snapshot!;
    return {
      source: task.head,
      target: data.head,
      policyVersion: data.policy.version,
      schemaVersion: data.schemaVersion
    };
  }
  /** 来源分支。 */
  private taskOf(pr: PullRequest): Task {
    return this.controller.snapshot!.tasks.find(value => value.id === pr.taskId)!;
  }
  /**
   * 变更请求页上的「预览待刷新」（ADMIN-US-262，契约 C04）：审核中，且没有合并预览或预览记下的分支版本、主干版本、策略修订、数据模式版本
   * 与现值不同。批准与合并随之停用，有权的人打开即重算。
   */
  private needsRefresh(pr: PullRequest, detail: PullRequestDetail): boolean {
    if (pr.status !== 'review') return false;
    // 详情里还没有这份候选（团队页摘要指向了更新的预览）：同没有预览，待刷新
    const candidate = pr.candidateId === null ? null : (detail.candidates[pr.candidateId] ?? null);
    return previewState(candidate, this.now(this.taskOf(pr))) !== 'current';
  }
  /**
   * 列表上的「预览待刷新」：同 {@link PullRequestView.needsRefresh}，预览按团队页补读的五列摘要判断（列表不读详情）；摘要没读到时不下结论。
   */
  private listStale(pr: PullRequest): boolean {
    if (pr.status !== 'review') return false;
    const data = this.controller.snapshot!;
    const task = data.tasks.find(value => value.id === pr.taskId);
    if (!task) return false;
    if (pr.candidateId === null) return true;
    if (!Object.hasOwn(data.previews, pr.candidateId)) return false;
    return previewState(data.previews[pr.candidateId], this.now(task)) !== 'current';
  }
  /** 刷新合并预览的去重键：变更请求修订号与此刻的主干头（另含策略修订与数据模式版本，它们变了同样是新的一组）。 */
  private refreshKey(pr: PullRequest): string {
    const data = this.controller.snapshot!;
    return [pr.id, pr.revision, data.head, data.policy.version, data.schemaVersion].join('|');
  }
  /**
   * 本机按共同起点、分支头与主干算的三方合并（同服务端的 `mergeRecords()`）：三方内容、数据模式与冲突；三份内容与数据模式没读到时为
   * undefined。
   */
  private localPreview(task: Task) {
    const source = this.recordsAt(task.head);
    const base = this.recordsAt(task.base);
    const target = this.controller.sharedRecords();
    const schema = this.controller.schema();
    if (!source || !base || !target || !schema) return undefined;
    const { conflicts } = mergeRecords(base, source, target, [], systemFieldOf(schema));
    return { records: { base, source, target }, schema, conflicts };
  }
  /**
   * 预览待刷新时调用者能做什么（ADMIN-US-262，功能权限表的 `refresh-preview`）：分支所有者（作者且有编辑权）与有合并权的成员可以触发；
   * 只有审核权的成员先用本机的 `mergeRecords()` 预判，有冲突就不发、等分支所有者处理（服务端此时也会以 conflict 拒绝）；其余不能触发。
   */
  private refreshRight(pr: PullRequest): RefreshRight {
    if (!this.allows('refresh-preview')) return 'none';
    if (this.managesPr(pr)) return 'send';
    if (!this.holds('review')) return 'none';
    if (this.conflicted.has(this.refreshKey(pr))) return 'conflict';
    const preview = this.localPreview(this.taskOf(pr));
    if (!preview) return 'wait';
    return preview.conflicts.length ? 'conflict' : 'send';
  }
  /**
   * 打开即重算（ADMIN-US-262，D-19）：刚打开的变更请求第一次画出详情时判定一次。预览待刷新、在线且调用者有权时自动发一次 `candidate`，
   * 同一组修订号与主干头只发一次；只有审核权时要等本机预判的内容读到再判定。判定过即不再自动发，停留期间的变化只显示待刷新与按钮。
   */
  private openRefresh(pr: PullRequest, detail: PullRequestDetail): void {
    if (this.armed !== pr.id || !this.controller.online) return;
    if (!this.needsRefresh(pr, detail)) {
      this.armed = null;
      return;
    }
    const right = this.refreshRight(pr);
    if (right === 'wait') return;
    this.armed = null;
    if (right === 'send' && !this.attempted.has(this.refreshKey(pr))) void this.refreshPreview(pr);
  }
  /**
   * 刷新合并预览：发不带冲突选择的 `candidate`（打开即重算与「刷新合并预览」按钮共用），这一组记为已尝试。两人同时打开时后到的得到
   * stale，当作别人已经刷新，重读后显示同一份；只凭审核权刷新、服务端判出冲突时记下，页面写明等待分支所有者处理。两者都不报错，
   * 其余失败照常提示，之后页面给出「刷新合并预览」，不自动重试。
   */
  private refreshPreview(pr: PullRequest): Promise<void> {
    const key = this.refreshKey(pr);
    this.attempted.add(key);
    this.refreshing = pr.id;
    return this.perform(async () => {
      try {
        await this.controller.run({ type: 'candidate', prId: pr.id, expectedRevision: pr.revision, resolutions: [] });
      } catch (error) {
        await this.refreshRefused(error, key);
      } finally {
        this.refreshing = null;
      }
    });
  }
  /** 刷新被拒：conflict 记下（只凭审核权时），stale 重读；其余照常抛给统一的失败提示。 */
  private async refreshRefused(error: unknown, key: string): Promise<void> {
    const code = error instanceof CollaborationError ? error.code : '';
    if (code === 'conflict') {
      this.conflicted.add(key);
      return;
    }
    if (code !== 'stale') throw error;
    await this.controller.refresh(true);
  }
  /**
   * 三方合并预览与冲突（ADMIN-US-255 步骤二）：合并预览由送审、推送与打开即重算自动生成（ADMIN-US-262 步骤三）；有冲突时写明几处，
   * 分支所有者与有合并权的成员「处理冲突」，其余有查看权的成员「查看冲突」（只读）。两者打开同一个冲突处理面板。版本短标识只在技术详情里。
   * 本机已没有冲突时清除这个场景的选择草稿。
   */
  private previewControls(pr: PullRequest, detail: PullRequestDetail) {
    const manages = this.managesPr(pr);
    const view = section('三方合并预览', {
      icon: 'git-compare',
      level: 3,
      description: '按共同起点、分支与主干三方比较合并结果；有冲突时逐处选择结果，按所选重新生成合并预览'
    });
    // 「pr-preview」是管理变更请求的入口（功能权限表 ADMIN-US-242）；只读呈现另用一个标识
    view.dataset['testid'] = manages ? 'pr-preview' : 'pr-preview-readonly';
    view.classList.replace('bg-base-100', 'bg-base-200/40');
    const task = this.taskOf(pr);
    const preview = this.localPreview(task);
    if (!preview) {
      view.append(loading());
      return view;
    }
    view.append(this.versionDetails(pr, task));
    if (!preview.conflicts.length) {
      if (manages) sessionStorage.removeItem(draftKey(this.draftScope(pr)));
      view.append(alert('没有冲突：合并预览自动生成，不需要手动操作', 'success'));
      return view;
    }
    const line = element('div', '', 'flex flex-wrap items-center justify-between gap-2');
    const count = element('p', tx('有 {v0} 处冲突', { v0: preview.conflicts.length }), 'text-sm font-medium', true);
    count.dataset['testid'] = 'conflict-count';
    line.append(
      count,
      button(manages ? '处理冲突' : '查看冲突', () => this.openConflicts(pr, detail), false, {
        tone: manages ? 'primary' : 'default',
        icon: 'git-compare',
        testid: 'conflict-open'
      })
    );
    view.append(line);
    return view;
  }
  /** 三方版本的短标识（技术详情，默认折叠）：共同起点、分支与主干。 */
  private versionDetails(pr: PullRequest, task: Task): HTMLElement {
    const details = element('details', '', 'text-xs text-base-content/70');
    details.dataset['disclosureKey'] = `preview-versions:${pr.id}`;
    details.append(
      element('summary', '技术详情', 'cursor-pointer'),
      element(
        'p',
        tx('共同起点 {v0} · 分支 {v1} · 主干 {v2}', {
          v0: this.versionText(task.base),
          v1: this.versionText(task.head),
          v2: this.versionText(this.controller.snapshot!.head)
        }),
        'mt-1 font-mono',
        true
      )
    );
    return details;
  }
  /** 选择草稿的场景：我 × 这个工作台 × 这条变更请求。 */
  private draftScope(pr: PullRequest): DraftScope {
    const workspace = this.controller.workspace;
    return {
      userId: this.controller.user!.id,
      teamId: workspace?.teamId ?? '',
      appId: workspace?.appId ?? '',
      scenario: `pr:${pr.id}`
    };
  }
  /**
   * 冲突处理面板的输入：此刻的三方内容与冲突；分支所有者写「我的」，其余写「分支的」；已有的选择取当前合并预览的，按位置配对；
   * 能改值时带草稿（会话存储），不能时只读。
   */
  private conflictInput(
    pr: PullRequest,
    detail: PullRequestDetail,
    preview: NonNullable<ReturnType<PullRequestView['localPreview']>>
  ): ConflictPanelInput {
    const data = this.controller.snapshot!;
    const task = this.taskOf(pr);
    const candidate = pr.candidateId ? detail.candidates[pr.candidateId] : undefined;
    const manages = this.managesPr(pr);
    return {
      schema: preview.schema,
      conflicts: preview.conflicts,
      records: preview.records,
      side: task.ownerId === this.controller.user!.id ? 'mine' : 'branch',
      resolutions: candidate?.resolutions ?? [],
      resolutionsCurrent:
        candidate !== undefined &&
        candidate.base === task.base &&
        candidate.source === task.head &&
        candidate.target === data.head,
      versions: [task.base, task.head, data.head].join('|'),
      readOnly: !manages,
      busy: this.refreshing === pr.id,
      drafts: manages ? { storage: sessionStorage, key: draftKey(this.draftScope(pr)) } : null
    };
  }
  /** 打开冲突处理面板（对话框）；`focusKey` 给出时定位到那一处。三方内容没读到时不打开（按钮在内容读到之前不出现）。 */
  private openConflicts(pr: PullRequest, detail: PullRequestDetail, focusKey?: string): void {
    const preview = this.localPreview(this.taskOf(pr));
    if (!preview) return;
    this.conflictDialog?.dialog.close();
    const dialog = openConflictDialog(
      this.conflictInput(pr, detail, preview),
      resolutions => this.confirmConflicts(pr.id, resolutions),
      focusKey
    );
    this.conflictDialog = { prId: pr.id, dialog };
  }
  /**
   * 确认冲突处理：按所选重新生成合并预览（`candidate`，带此刻的修订号）。成功后清除草稿、关闭面板；被以冲突位置已变化拒绝（`stale`）时
   * 面板不关闭，写明主干刚有新版本并重读，新的三方内容交给面板后按草稿规则逐项重新确认（ADMIN-US-255 AC#6）；其余失败照常提示。
   */
  private confirmConflicts(prId: string, resolutions: Resolution[]): Promise<void> {
    return this.perform(async () => {
      const pr = this.controller.snapshot!.prs.find(item => item.id === prId)!;
      try {
        await this.controller.run({ type: 'candidate', prId, expectedRevision: pr.revision, resolutions });
      } catch (error) {
        if (!(error instanceof CollaborationError) || error.code !== 'stale') throw error;
        this.conflictDialog?.dialog.panel.markStale();
        await this.controller.refresh(true);
        return;
      }
      this.conflictDialog?.dialog.panel.discardDraft();
      this.conflictDialog?.dialog.close();
      this.conflictDialog = null;
    });
  }
  /**
   * 每次重绘把此刻的三方内容交给打开着的面板（内容没变时面板什么都不做）；对话框已关闭、或变更请求已关闭或合并时放下它。
   */
  private syncConflicts(pr: PullRequest, detail: PullRequestDetail): void {
    const open = this.conflictDialog;
    if (!open || open.prId !== pr.id) return;
    if (open.dialog.closed || ['closed', 'merged'].includes(pr.status)) {
      open.dialog.close();
      this.conflictDialog = null;
      return;
    }
    const preview = this.localPreview(this.taskOf(pr));
    if (preview) open.dialog.panel.update(this.conflictInput(pr, detail, preview));
  }
  /**
   * 最终候选的内容：相对目标版本的差异、记录定位与完整数据（展开后才渲染）。差异表上（ADMIN-US-263）检查结果就地标出在那一行，有评论权时
   * 记录首行与字段行各有「评论」（{@link PullRequestView.commentEntry}），打开着的评论框紧跟在那一行之后。
   */
  private candidateContent(pr: PullRequest, detail: PullRequestDetail, candidate: CandidateSummary): HTMLElement {
    const view = element('div', '', 'space-y-3');
    view.dataset['candidate'] = candidate.id;
    view.append(element('h4', tx('最终合并预览 {v0}', { v0: shortId(candidate.id) }), 'text-sm font-semibold', true));
    const content = this.controller.candidateContent(candidate.id);
    const target = this.recordsAt(candidate.target);
    const schema = this.controller.schema();
    const located = this.located?.prId === pr.id ? this.located : undefined;
    // 接替留痕（ADMIN-US-257 步骤三）：覆盖标注随预览保存，「与更新前相比」读最近一次接替的比对
    const comparison = latestComparison(detail.comparisons, pr.taskId);
    const flags = traceFlags(candidate, comparison, this.controller.snapshot!.members);
    const flagged = candidate.overrides.length > 0 || !!comparison?.marks.some(mark => mark.kind !== 'missing');
    const onlyFlagged = flagged && this.onlyFlagged.has(candidate.id);
    const compared = compareSummaryNode(this.taskOf(pr), comparison, mark =>
      this.describeRecord(schema, [content?.records, target], mark)
    );
    if (compared) view.append(compared);
    if (flagged)
      view.append(
        flagFilter(onlyFlagged, () => {
          if (onlyFlagged) this.onlyFlagged.delete(candidate.id);
          else this.onlyFlagged.add(candidate.id);
          this.render();
        })
      );
    if (content && target && schema)
      view.append(
        diffTable(target, content.records, schema, {
          key: `candidate:${candidate.id}`,
          flags,
          onlyFlagged,
          highlight: located,
          issues: recordId =>
            candidate.checks
              .filter(check => check.recordId === recordId)
              .map(check => ({ field: check.field, text: tx(check.message) })),
          comment: this.commentEntry(pr, candidate),
          composer: (recordId, field) => this.changeComposer(pr, candidate, recordId, field)
        }),
        this.recordPicker(pr, detail)
      );
    else view.append(loading());
    const { details, open } = lazyDetails(`candidate-records:${candidate.id}`, this.disclosures);
    details.className = 'group/final rounded-box border border-base-300';
    const summary = element(
      'summary',
      '',
      'flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-sm font-medium hover:bg-base-200/60'
    );
    summary.append(
      icon('chevron-down', 'size-4 -rotate-90 transition group-open/final:rotate-0'),
      element('span', '查看最终完整数据')
    );
    details.append(summary);
    if (open) {
      const body = element('div', '', 'px-3 pb-3');
      body.append(content && schema ? readOnlyRecords(content.records, schema) : loading());
      details.append(body);
    }
    view.append(details);
    return view;
  }
  /**
   * 「与更新前相比」里一处的称呼（ADMIN-US-257 步骤三）：记录标题加字段标签。标题取预览结果或主干里的这条记录，消失的整条记录取更新前的那一行；
   * 都读不到时用短标识。
   */
  private describeRecord(
    schema: SchemaManifest | undefined,
    sources: readonly (Records | undefined)[],
    mark: CompareMark
  ): HTMLElement {
    const { recordId, entity, field } = mark;
    const before = typeof mark.before === 'object' && mark.before !== null ? mark.before : undefined;
    const row = sources.map(records => (records ? rowAt(records, recordId) : undefined)).find(Boolean) ?? before;
    const model = schema ? schemaModel(schema).entity(entity) : undefined;
    const title =
      row ? userElement('span', titleOf(model, recordId, row)) : element('span', shortId(recordId), '', true);
    return field === null || !schema ?
        title
      : withParts('{v0} 的「{v1}」', { v1: tx(fieldText(schema, entity, field)) }, { v0: title });
  }
  /**
   * 记录定位：选一条记录作为当前查看的位置（在线状态里上报，新评论默认锚定到它）；候选内容到齐之后才出现。
   */
  private recordPicker(pr: PullRequest, detail: PullRequestDetail): HTMLElement {
    const candidate = detail.candidates[pr.candidateId!];
    const content = candidate ? this.controller.candidateContent(candidate.id) : undefined;
    const target = candidate ? this.recordsAt(candidate.target) : undefined;
    const schema = this.controller.schema();
    if (!content || !target || !schema) return loading();
    const model = schemaModel(schema);
    const records = { ...target, ...content.records };
    const picker = select(
      '查看记录',
      [
        { value: '', label: tx('（不指定）') },
        ...Object.entries(records).map(([id, row]) => ({
          value: id,
          label: titleOf(model.entity(row.entity), id, row),
          user: true
        }))
      ],
      this.selectedRecord ?? ''
    );
    picker.control.dataset['formKey'] = `record:${pr.id}`;
    picker.control.onchange = () => {
      this.selectedRecord = picker.control.value || null;
      this.viewingChanged();
      this.render();
    };
    const box = element('div', '', 'grid gap-2 sm:max-w-md');
    box.append(picker.wrapper);
    const viewing = this.selectedRecord === null ? undefined : records[this.selectedRecord];
    if (this.selectedRecord && viewing)
      box.append(
        element(
          'p',
          tx('当前查看记录：{v0}', { v0: titleOf(model.entity(viewing.entity), this.selectedRecord, viewing) }),
          'text-xs text-base-content/70 break-all',
          true
        )
      );
    return box;
  }
  /**
   * 合并条件清单与结论动作（ADMIN-US-263 AC#2，`merge-checklist`）：按 `merge-conditions.ts` 的有序列表逐项写明是否满足与原因
   * （{@link PullRequestView.conditionItem}），入参在渲染时由团队页（策略、成员、主干头、来源分支头）与变更请求详情拼出（`detailConditions()`，
   * 与服务端拒绝合并同一份规则与拼装），主干、策略或成员变了不必重读详情。清单下面是不合格时的说明、理由一栏、批准与退回修改，以及
   * 「合并到主干」：停用时原因写第一项未满足的条件，点它聚焦清单上的那一项。离线时一切结论入口保留、停用（AC#1）。已合并的不再逐项判定
   * （终态：逐项会写成「未满足：不在审核中」加八项等待中），只写明已合并（`merge-checklist-merged`）。
   */
  private checklist(pr: PullRequest, detail: PullRequestDetail): HTMLElement {
    const userId = this.controller.user!.id;
    const view = section('合并条件', { icon: 'list-checks', level: 3, className: 'min-w-0' });
    view.dataset['testid'] = 'merge-checklist';
    if (pr.status === 'merged') {
      view.append(mergedNote());
      return view;
    }
    // 团队页里的变更请求可能已指向详情还没读到的新预览：读到之前按没有预览处理
    const candidate = currentSummary(pr, detail);
    const current = !!candidate && this.isCurrent(candidate, this.taskOf(pr));
    const conditions = this.conditions(pr, detail, candidate);
    // 撤销阻塞意见：功能可用，这一条进行中、或已关闭而分支还没合并（ADMIN-US-262 AC#13），且我不在排除名单上——作者、在当前合并预览上
    // 手动填写过取值的人都没有这个入口（ADMIN-US-263，C05 修订第 ⑥ 项；服务端同样拒绝）
    const canDismiss =
      this.allows('dismiss-blocker') &&
      this.unblockable(pr) &&
      reviewExclusion(pr, candidate, detail.governance.branch)(userId) === null;
    const reason = input('审核或撤销理由', '', 'text', { placeholder: '写给作者与其他审核者' });
    const context: ChecklistContext = { pr, detail, candidate, conditions, reason: reason.control, canDismiss };
    const list = element('ul', '', 'space-y-2 text-sm');
    for (const condition of conditions) list.append(this.conditionItem(context, condition));
    view.append(list);
    // 批准、退回修改：有审核权且合格（不是作者、在审批阶段的名单内）；有审核权但不合格时写明原因（ADMIN-US-242）。在当前合并预览上手动
    // 填写过取值的人只有退回修改（ADMIN-US-263 AC#7）
    const ineligible =
      this.allows('review') && pr.status === 'review' ? this.reviewIneligible(pr, detail, candidate) : null;
    const canReview =
      this.allows('review') && pr.status === 'review' && (ineligible === null || ineligible === 'manual-value');
    if (ineligible) view.append(ineligibleNote(ineligible));
    const own = detail.governance.blockers.some(blocker => blocker.prId === pr.id);
    if (canReview || (canDismiss && own)) {
      const form = element('div', '', 'space-y-3 rounded-box bg-base-200/60 p-3');
      form.append(reason.wrapper);
      if (canReview)
        form.append(this.reviewActions(pr, detail, reason.control, current, ineligible === null, conditions));
      view.append(form);
    }
    if (candidate && this.allows('merge') && pr.status === 'review')
      view.append(...this.mergeButton(pr, candidate, conditions));
    view.append(...this.autoMergeControls(pr, conditions));
    return view;
  }
  /**
   * 「批准并合并」（ADMIN-US-263 AC#5，`pr-approve-merge`）：功能可用（同时持有审核与合并权），我此刻可以批准（批准没有停用的原因，`gate` 为
   * null；作者、名单外与第四类在调用方就没有批准），而且只差我这一个批准（`merge-conditions.ts` 的 `onlyMyApproval()`）。否则不出现，只有
   * 「批准」。一次请求：服务端在同一事务里先批准再合并，成功后本机按合并落地（ADMIN-US-235，控制器把它当作合并命令）。
   */
  private approveMergeButton(
    pr: PullRequest,
    detail: PullRequestDetail,
    reason: HTMLInputElement,
    candidate: CandidateSummary | null,
    gate: GateCode | null
  ): HTMLButtonElement[] {
    const data = this.controller.snapshot!;
    const userId = this.controller.user!.id;
    const me = data.members.find(member => member.id === userId);
    if (!candidate || gate !== null || !me || !this.allows('approve-and-merge')) return [];
    const input = {
      pr,
      detail,
      changeCount: this.changeCount(candidate),
      now: this.now(this.taskOf(pr)),
      policy: data.policy,
      members: data.members
    };
    if (!onlyMyApproval(input, me, `pending:${userId}`)) return [];
    const [node] = this.gated(
      pr,
      '批准并合并',
      () =>
        this.runMerge(candidate, {
          type: 'approve_merge',
          prId: pr.id,
          candidateId: candidate.id,
          expectedSource: candidate.source,
          expectedTarget: candidate.target,
          reason: reason.value,
          expectedRevision: reviewRevision(detail.reviews, pr.id, userId)
        }),
      null,
      { tone: 'primary', icon: 'git-merge', testid: 'pr-approve-merge' }
    );
    return [node];
  }
  /**
   * 「通过后自动合并」（ADMIN-US-263 AC#6，`auto-merge`）：变更请求在审核中、主干保护有审批阶段时出现。人人看得到是否已开启与开启者
   * （`auto-merge-status`）；持有合并权的成员另有开关（`auto-merge-toggle`，带 `data-enabled`）。已开启时：开启者已不在成员列表里、失去
   * 合并权或授权代次变了，提前写明已失效（`auto-merge-lapsed`，下一次批准时服务端按同一条件清掉它）；条件已全部满足时写明自动合并只在批准
   * 时触发、需由有合并权的成员手动合并（`auto-merge-manual`）。离线时开关保留、停用（AC#1）。
   */
  private autoMergeControls(pr: PullRequest, conditions: readonly MergeCondition[]): HTMLElement[] {
    const data = this.controller.snapshot!;
    if (pr.status !== 'review' || protectionOf(data.policy.stages) === 'none') return [];
    const box = element('div', '', 'space-y-1 rounded-box bg-base-200/60 p-3 text-sm');
    box.dataset['testid'] = 'auto-merge';
    const flag = pr.autoMerge;
    const status =
      flag === null ?
        element('p', '未开启通过后自动合并', 'break-words')
      : element('p', tx('已开启通过后自动合并（{v0} 开启）', { v0: this.who(flag.by) }), 'break-words', true);
    status.dataset['testid'] = 'auto-merge-status';
    status.dataset['enabled'] = String(flag !== null);
    box.append(status);
    if (flag !== null) box.append(...this.autoMergeNotes(pr, flag, conditions));
    if (!this.allows('auto-merge')) return [box];
    const enabled = flag !== null;
    const [toggle] = this.gated(
      pr,
      enabled ? '关闭自动合并' : '通过后自动合并',
      () => this.run({ type: 'auto_merge', prId: pr.id, enabled: !enabled, expectedRevision: pr.revision }),
      null,
      { tone: 'ghost', icon: enabled ? 'x' : 'git-merge', size: 'sm', testid: 'auto-merge-toggle' }
    );
    toggle.dataset['enabled'] = String(enabled);
    box.append(toggle);
    return [box];
  }
  /** 已开启的自动合并的两种说明：提前看出的失效（{@link PullRequestView.autoMergeControls}），与条件已满足却不会自动触发。 */
  private autoMergeNotes(
    pr: PullRequest,
    flag: NonNullable<PullRequest['autoMerge']>,
    conditions: readonly MergeCondition[]
  ): HTMLElement[] {
    const muted = 'text-xs text-base-content/70 break-words';
    const enabler = this.controller.snapshot!.members.find(member => member.id === flag.by);
    const entitled = !!enabler && enabler.generation === flag.generation && enabler.permissions.includes('merge');
    if (!entitled || this.taskOf(pr).head !== flag.source) {
      const text = entitled ? '自动合并已失效：来源分支有了新版本' : '自动合并已失效：开启者已没有合并权，需重新开启';
      const node = element('p', text, 'text-xs text-warning break-words');
      node.dataset['testid'] = 'auto-merge-lapsed';
      return [node];
    }
    if (!conditions.every(condition => condition.state === 'met')) return [];
    const node = element('p', '条件已全部满足，但自动合并只在批准时触发：需由有合并权的成员手动合并', muted);
    node.dataset['testid'] = 'auto-merge-manual';
    return [node];
  }
  /**
   * 此刻的合并条件（`merge-conditions.ts` 的 `detailConditions()`，与服务端拒绝合并同一份规则与拼装）：「有改动」按读到的预览内容推导
   * （预览内容与它记下的主干版本都读到之前等待中）。
   */
  private conditions(pr: PullRequest, detail: PullRequestDetail, candidate: CandidateSummary | null): MergeCondition[] {
    const data = this.controller.snapshot!;
    return detailConditions({
      pr,
      detail,
      changeCount: candidate === null ? null : this.changeCount(candidate),
      now: this.now(this.taskOf(pr)),
      policy: data.policy,
      members: data.members
    });
  }
  /** 合并预览相对它记下的主干版本的改动数（同服务端存下的 `changes`）；内容没读到时为 null。 */
  private changeCount(candidate: CandidateSummary): number | null {
    const known = this.changeCounts.get(candidate.id);
    if (known !== undefined) return known;
    const content = this.controller.candidateContent(candidate.id);
    const target = this.recordsAt(candidate.target);
    if (!content || !target) return null;
    const count = diffRecords(target, content.records, () => '').length;
    this.changeCounts.set(candidate.id, count);
    return count;
  }
  /**
   * 「合并到主干」：停用时保留、可聚焦，原因写合并条件清单上第一项未满足的条件（与服务端拒绝时同一项、同一说法），点它把焦点移到清单
   * 上的那一项（ADMIN-US-263 AC#2）。只剩等待中的项（改动数还没读到）时不拦，由服务端裁决。
   */
  private mergeButton(pr: PullRequest, candidate: CandidateSummary, conditions: readonly MergeCondition[]) {
    const unmet = firstUnmet(conditions);
    return this.gated(
      pr,
      '合并到主干',
      () =>
        this.runMerge(candidate, {
          type: 'merge',
          prId: pr.id,
          candidateId: candidate.id,
          expectedSource: candidate.source,
          expectedTarget: candidate.target
        }),
      unmet ? gateOf(unmet) : null,
      { tone: 'primary', icon: 'git-merge', size: 'md', className: 'w-full sm:w-auto', testid: 'pr-merge' },
      {},
      () => focusCondition(unmet?.key)
    );
  }
  /**
   * 清单上的一项（`merge-condition`，`#merge-condition-<键>`，带 `data-condition` 与 `data-state`，可由程序聚焦）：状态图标、读屏读出的
   * 状态与一句说明（{@link PullRequestView.conditionText}），再加上这一项的细节（{@link PullRequestView.conditionDetails}）。
   */
  private conditionItem(context: ChecklistContext, condition: MergeCondition): HTMLLIElement {
    const item = element(
      'li',
      '',
      'flex items-start gap-2 rounded-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
    );
    item.id = `merge-condition-${condition.key}`;
    item.tabIndex = -1;
    item.dataset['testid'] = 'merge-condition';
    item.dataset['condition'] = condition.key;
    item.dataset['state'] = condition.state;
    const look = conditionLooks[condition.state];
    const body = element('div', '', 'min-w-0 flex-1 space-y-1');
    const line = element('p', '', 'break-words');
    line.append(
      element('span', tx('{v0}：', { v0: tx(look.label) }), 'sr-only', true),
      element('span', this.conditionText(context, condition), '', true)
    );
    body.append(line, ...this.conditionDetails(context, condition));
    item.append(icon(look.name, `mt-0.5 size-4 shrink-0 ${look.color}`), body);
    return item;
  }
  /** 清单上一项的说明（已翻译）：等待中写「〈名称〉：等前面的条件满足后判定」，改动数还没读到时写正在读取。 */
  private conditionText(context: ChecklistContext, condition: MergeCondition): string {
    if (condition.state === 'waiting') {
      const previewMet = context.conditions.some(item => item.key === 'preview' && item.state === 'met');
      if (condition.key === 'changes' && previewMet) return tx('正在读取改动…');
      return tx('{v0}：等前面的条件满足后判定', { v0: tx(conditionLabels[condition.key]) });
    }
    return metOrUnmetText(condition, context.detail);
  }
  /**
   * 清单上一项的细节：合并预览一项写明审核的是哪一份预览、按哪个主干保护修订号生成、是不是当前版本（原审核区的那一行，`pr-preview-summary`），
   * 待刷新时另有说明与刷新（ADMIN-US-262）；冲突与检查的出路与逐处位置（AC#3，检查带「在改动里查看」）；退回修改
   * 逐条写明是谁（能撤销时带「撤销此阻塞意见」）与在别的变更请求上的分组；必须处理的讨论可跳到那条讨论；各审批阶段的进度与还能批准的成员。
   * 退回修改与讨论按读到的拦截项列出，不看这一项的状态：已撤回的那一条（分支还没合并）上同样要能撤销与处理（ADMIN-US-262 AC#13）；
   * 已合并的不列（分支已是终态）。
   */
  private conditionDetails(context: ChecklistContext, condition: MergeCondition): HTMLElement[] {
    const { pr, detail, candidate } = context;
    if (condition.key === 'preview') return this.previewDetails(pr, detail, candidate);
    if (condition.key === 'stages') return this.stageRows(pr, detail, candidate);
    if (condition.key === 'blockers' && pr.status !== 'merged')
      return this.blockerList(pr, detail, context.reason, context.canDismiss);
    if (condition.key === 'threads' && pr.status !== 'merged') return this.threadLinks(pr, detail);
    if (condition.state !== 'unmet' || !candidate) return [];
    if (condition.key === 'conflicts')
      return [outlet(candidate, 'conflict'), this.issueList(pr, detail, candidate, 'conflict')];
    if (condition.key === 'checks') return [outlet(candidate, 'check'), this.issueList(pr, detail, candidate, 'check')];
    return [];
  }
  /**
   * 合并预览一项的细节：当前预览的标识、主干保护修订号与是否当前，预览对应的分支版本、主干版本与生成者（`pr-preview-origin`，
   * ADMIN-US-262 AC#1；有预览时），待刷新时的说明与刷新。
   */
  private previewDetails(
    pr: PullRequest,
    detail: PullRequestDetail,
    candidate: CandidateSummary | null
  ): HTMLElement[] {
    const nodes: HTMLElement[] = [];
    if (candidate) {
      const current = this.isCurrent(candidate, this.taskOf(pr));
      const summary = element(
        'p',
        tx('合并预览 {v0} · 主干保护修订号 {v1} · {v2}', {
          v0: shortId(candidate.id),
          v1: candidate.policyVersion,
          v2: current ? tx('当前版本') : tx('预览待刷新')
        }),
        'break-words text-xs text-base-content/70',
        true
      );
      summary.dataset['testid'] = 'pr-preview-summary';
      const origin = element(
        'p',
        tx('分支版本 {v0} · 主干版本 {v1} · 生成者 {v2}', {
          v0: shortId(candidate.source),
          v1: shortId(candidate.target),
          v2: this.who(candidate.actorId)
        }),
        'break-words text-xs text-base-content/70',
        true
      );
      origin.dataset['testid'] = 'pr-preview-origin';
      origin.dataset['source'] = candidate.source;
      origin.dataset['target'] = candidate.target;
      origin.dataset['actor'] = candidate.actorId;
      nodes.push(summary, origin);
    }
    if (this.needsRefresh(pr, detail)) nodes.push(this.previewStatus(pr));
    return nodes;
  }
  /**
   * 必须处理的讨论一项的细节：这一条上的每条讨论一个「查看讨论」（链到 `#thread-<标识>`，点它滚到并聚焦那条讨论，不改地址）；分支上没有
   * 退回修改时，拦截项所在的别的变更请求的分组写在这里（有退回修改时已写在退回修改一项下，{@link PullRequestView.blockerList}）。
   */
  private threadLinks(pr: PullRequest, detail: PullRequestDetail): HTMLElement[] {
    const { threads, requests, blockers } = detail.governance;
    const links = threads
      .filter(thread => thread.prId === pr.id)
      .map(thread => {
        const link = element('a', '查看讨论', 'link link-primary text-xs');
        link.href = `#thread-${thread.id}`;
        link.dataset['threadId'] = thread.id;
        link.addEventListener('click', event => {
          event.preventDefault();
          this.revealThread(thread.id);
        });
        return link;
      });
    const nodes: HTMLElement[] = [];
    if (links.length) {
      const line = element('p', '', 'flex flex-wrap gap-x-3');
      line.append(...links);
      nodes.push(line);
    }
    if (blockers.length) return nodes;
    return [
      ...nodes,
      ...requests.map(request =>
        this.blockingRequest(
          request,
          request.taskId === pr.taskId,
          blockers.filter(blocker => blocker.prId === request.id),
          threads.filter(thread => thread.prId === request.id).length
        )
      )
    ];
  }
  /**
   * 滚到讨论区块里的一条讨论并聚焦它（清单上的「查看讨论」）。讨论筛选（「当前版本」「我参与的」……）把它藏起来时先换回「全部」并重绘，
   * 否则这条链接点了没有任何反应。
   */
  private revealThread(threadId: string): void {
    const find = () => document.getElementById(`thread-${threadId}`);
    const collapsed = find();
    if (isDetails(collapsed) && !collapsed.open) {
      // 已解决的讨论折叠着：先展开并通知挂载层重绘（重绘前记下展开状态，重绘后渲染完整讨论）
      collapsed.open = true;
      this.disclosures.reveal();
      return;
    }
    if (!find()) {
      this.filter = 'all';
      this.render();
    }
    const target = find();
    target?.scrollIntoView?.({ block: 'center' });
    target?.focus();
  }
  /**
   * 会发命令的入口：离线时（ADMIN-US-263 AC#1）一律保留、停用，原因指向标题卡上的离线说明（`pr-offline`），点击不发命令、不排队，焦点移到
   * 那段说明；在线时按 `gate` 停用（{@link gatedButton}），点停用的入口时做 `blocked`。
   */
  private gated(
    pr: PullRequest,
    text: string,
    action: () => Promise<unknown>,
    gate: GateCode | null,
    options: ButtonOptions & { testid: string },
    params: Readonly<Record<string, string>> = {},
    blocked: () => void = () => undefined
  ): [HTMLButtonElement] | [HTMLButtonElement, HTMLElement] {
    if (!this.controller.online) {
      const node = button(text, () => document.getElementById(offlineId(pr))?.focus(), false, options);
      disable(node, offlineId(pr), 'offline', tx(gateTexts.offline));
      return [node];
    }
    return gatedButton(text, action, gate, options, params, blocked);
  }
  /**
   * 拦着合并的退回修改与必须处理讨论，按分支列出（ADMIN-US-262 步骤五，AC#13、AC#14，契约 C12）：这一条上的退回修改逐条写明，能撤销时给
   * 「撤销此阻塞意见」；分支上有退回修改时，同一条分支上其他变更请求（含已撤回、已关闭的）与另存前的原分支上变更请求上的拦截项按变更请求
   * 分组（{@link PullRequestView.blockingRequest}），撤销与解决讨论在那一条上进行；只有讨论时分组写在讨论一项下。这一条上的必须处理讨论
   * 在讨论区块里，清单上可以跳过去（ADMIN-US-263）。
   */
  private blockerList(
    pr: PullRequest,
    detail: PullRequestDetail,
    reason: HTMLInputElement,
    canDismiss: boolean
  ): HTMLElement[] {
    const { blockers, threads, requests } = detail.governance;
    const own = blockers
      .filter(blocker => blocker.prId === pr.id)
      .map(blocker => {
        const entry = this.blockerEntry(blocker);
        if (canDismiss) entry.append(this.dismissButton(pr, detail, blocker, reason));
        return entry;
      });
    const elsewhere = (blockers.length ? requests : []).map(request =>
      this.blockingRequest(
        request,
        request.taskId === pr.taskId,
        blockers.filter(blocker => blocker.prId === request.id),
        threads.filter(thread => thread.prId === request.id).length
      )
    );
    return [...own, ...elsewhere];
  }
  /** 这一条上的一条退回修改：审核者与原因。 */
  private blockerEntry(blocker: Review): HTMLElement {
    const entry = element(
      'div',
      '',
      'flex flex-wrap items-center justify-between gap-2 rounded-box border border-error/40 bg-error/10 px-3 py-2'
    );
    entry.append(
      element(
        'p',
        tx('退回修改：{v0} — {v1}', { v0: this.who(blocker.reviewerId), v1: blocker.reason }),
        'text-sm break-words',
        true
      )
    );
    return entry;
  }
  /** 「撤销此阻塞意见」：记在这一条上、针对这名审核者，理由取审核区的理由一栏；离线时保留、停用（{@link PullRequestView.gated}）。 */
  private dismissButton(pr: PullRequest, detail: PullRequestDetail, blocker: Review, reason: HTMLInputElement) {
    return this.gated(
      pr,
      '撤销此阻塞意见',
      () =>
        this.run({
          type: 'dismiss',
          prId: pr.id,
          reviewerId: blocker.reviewerId,
          expectedRevision: reviewRevision(detail.reviews, pr.id, blocker.reviewerId),
          reason: reason.value
        }),
      null,
      { tone: 'ghost', size: 'xs', icon: 'x', testid: 'pr-dismiss' }
    )[0];
  }
  /**
   * 另一条变更请求上的拦截项（ADMIN-US-262 AC#13、AC#14）：写明是哪一条（标题与状态；在另存前的原分支上时连分支名一起写）、上面仍生效的
   * 退回修改与未解决的必须处理讨论条数，并给出「打开这条变更请求」（一屏，清单与讨论都在那一页上，ADMIN-US-263）。
   */
  private blockingRequest(
    request: BlockingRequest,
    sameBranch: boolean,
    blockers: readonly Review[],
    threads: number
  ): HTMLElement {
    const box = element('div', '', 'space-y-1 rounded-box border border-error/40 bg-error/10 px-3 py-2');
    box.dataset['testid'] = 'pr-blocking-request';
    box.dataset['prId'] = request.id;
    const head = element('div', '', 'flex flex-wrap items-center justify-between gap-2');
    const status = tx(prStatus[request.status].label);
    head.append(
      sameBranch ?
        withUserContent(
          '在变更请求「{v0}」（{v1}）上',
          { v0: request.title, v1: status },
          'v0',
          'min-w-0 text-sm font-medium break-words'
        )
      : withUserContent(
          '在分支「{v0}」的变更请求「{v1}」（{v2}）上',
          { v0: request.branch, v1: request.title, v2: status },
          ['v0', 'v1'],
          'min-w-0 text-sm font-medium break-words'
        ),
      button('打开这条变更请求', () => this.openRequest(request.id), false, {
        tone: 'ghost',
        size: 'xs',
        icon: 'arrow-right',
        testid: 'pr-blocking-open'
      })
    );
    const items = element('ul', '', 'space-y-0.5 text-sm');
    for (const blocker of blockers)
      items.append(
        element(
          'li',
          tx('退回修改：{v0} — {v1}', { v0: this.who(blocker.reviewerId), v1: blocker.reason }),
          'break-words',
          true
        )
      );
    if (threads) items.append(element('li', tx('{v0} 条必须处理的讨论未解决', { v0: threads }), '', true));
    box.append(head, items);
    return box;
  }
  /** 打开同一条分支上的另一条变更请求（拦截项所在的那一条）：团队页窗口之外的先读进来，再选中它；地址直接跟上（协作:442）。 */
  private openRequest(prId: string): Promise<void> {
    return this.perform(async () => {
      await this.controller.loadPr(prId);
      this.show(prId);
      this.navigate(changeRequestPath(prId));
      this.render();
    });
  }
  /**
   * 预览待刷新时的说明（ADMIN-US-262 步骤三，AC#6、AC#8）：`preview-stale` 标记，以及接下来怎样——正在刷新；「刷新合并预览」
   * （`preview-refresh`，自动重算失败之后，或停留期间主干又前进了）；只有审核权、有冲突时等分支所有者处理；只读成员等有权的人打开。
   */
  private previewStatus(pr: PullRequest): HTMLElement {
    const box = element(
      'div',
      '',
      'flex flex-wrap items-center gap-2 rounded-box border border-warning/50 bg-warning/10 px-3 py-2 text-sm'
    );
    box.append(staleMarker(pr, 'page'), this.refreshNext(pr));
    return box;
  }
  /** 预览待刷新时的下一步，见 {@link PullRequestView.previewStatus}。 */
  private refreshNext(pr: PullRequest): HTMLElement {
    if (this.refreshing === pr.id) return refreshNote('refreshing', '正在刷新合并预览…');
    const right = this.refreshRight(pr);
    if (right === 'conflict') return refreshNote('conflict', '主干的新版本与这条分支有冲突，等待分支所有者处理');
    if (right === 'none')
      return refreshNote('waiting', '等待分支所有者、审核者或有合并权的成员打开这条变更请求，合并预览随之刷新');
    if (right === 'wait') return loading();
    return button('刷新合并预览', () => this.refreshPreview(pr), false, {
      tone: 'ghost',
      size: 'xs',
      icon: 'refresh-cw',
      testid: 'preview-refresh'
    });
  }
  /**
   * 审核者的操作：批准当前合并预览或退回修改，不选阶段——批准由服务端归入阶段（ADMIN-US-263 步骤二，C05 修订第 ② 项），命令不带阶段标识。
   * 批准做不了时保留、原因写在下方（ADMIN-US-262 步骤三）：合并条件清单上预览、冲突、检查三项里第一项未满足的（预览待刷新、有冲突、检查
   * 不通过，点它聚焦清单上的那一项），或我合格的阶段的前置都还没完成（`stage-waiting`，写明在等哪几个阶段，`approval.ts` 的
   * `stageWaiting()`）。`approvable` 为 false 时（在当前合并预览上手动填写过取值）只有退回修改。离线时两者都保留、停用（AC#1）。
   */
  private reviewActions(
    pr: PullRequest,
    detail: PullRequestDetail,
    reason: HTMLInputElement,
    current: boolean,
    approvable: boolean,
    conditions: readonly MergeCondition[]
  ) {
    const policy = this.controller.snapshot!.policy;
    const userId = this.controller.user!.id;
    const candidate = currentSummary(pr, detail);
    const task = this.taskOf(pr);
    const actions = element('div', '', 'flex flex-wrap items-end gap-2');
    const review = (decision: 'approve' | 'request_changes') =>
      this.run({
        type: 'review',
        prId: pr.id,
        candidateId: current ? candidate!.id : null,
        expectedSource: task.head,
        decision,
        reason: reason.value,
        expectedRevision: reviewRevision(detail.reviews, pr.id, userId)
      });
    const [back] = this.gated(pr, '退回修改', () => review('request_changes'), null, {
      tone: 'warning',
      icon: 'circle-alert',
      testid: 'pr-request-changes'
    });
    if (!approvable) {
      actions.append(back);
      return actions;
    }
    const waiting = stageWaiting(policy, detail.governance.stages, userId);
    const unmet = firstUnmet(conditions.filter(condition => approveKeys.includes(condition.key)));
    const gate: { code: GateCode; key: ConditionKey } | null =
      unmet ? { code: gateOf(unmet), key: unmet.key }
      : waiting.length ? { code: 'stage-waiting', key: 'stages' }
      : null;
    const [approve, why] = this.gated(
      pr,
      '批准当前合并预览',
      () => review('approve'),
      gate?.code ?? null,
      { tone: 'success', icon: 'check', testid: 'pr-approve' },
      {
        v0: policy.stages
          .filter(stage => waiting.includes(stage.id))
          .map(stage => stage.name)
          .join(tx('、'))
      },
      () => focusCondition(gate?.key)
    );
    actions.append(
      approve,
      ...this.approveMergeButton(pr, detail, reason, current ? candidate : null, gate?.code ?? null),
      back
    );
    if (!why && !policy.keepApprovals) return actions;
    const box = element('div', '', 'space-y-1');
    if (policy.keepApprovals) {
      const note = element('p', '工作台已开启保留批准，主干前进后本次批准可能继续有效', 'text-sm text-base-content/70');
      note.dataset['testid'] = 'approval-retention-note';
      box.append(note);
    }
    box.append(actions);
    if (why) box.append(why);
    return box;
  }
  /**
   * 各审批阶段一行（ADMIN-US-263 步骤二，AC#4）：`pr-stage`，写明已有几人、还差几人与计入这一阶段的人（服务端归入的结果，
   * `governance.stages`），{@link PullRequestView.stageHints} 的说明，以及未完成的阶段里还能批准的成员（{@link PullRequestView.stageReach}）。
   * 放在清单「审批阶段」一项下；没有阶段时没有行。
   */
  private stageRows(pr: PullRequest, detail: PullRequestDetail, candidate: CandidateSummary | null): HTMLElement[] {
    if (!detail.governance.stages.length) return [];
    const hints = this.stageHints(pr, detail, candidate);
    const reach = this.stageReach(pr, detail, candidate);
    const list = element('ul', '', 'space-y-2');
    const rows = detail.governance.stages.map(stage => {
      const row = element('li', '', 'flex items-start gap-2');
      row.dataset['testid'] = 'pr-stage';
      row.dataset['stageId'] = stage.id;
      row.dataset['complete'] = String(stage.complete);
      const body = element('div', '', 'min-w-0 space-y-0.5');
      // 阶段名是工作台的配置（用户内容），原样显示、不经翻译
      const status =
        stage.complete ?
          withUserContent('{v0}：已满足（已有 {v1} 人）', { v0: stage.name, v1: stage.approved }, 'v0')
        : withUserContent(
            '{v0}：已有 {v1} 人，还差 {v2} 人',
            { v0: stage.name, v1: stage.approved, v2: stage.minimum - stage.approved },
            'v0'
          );
      const line = element('p', '', 'break-words');
      line.append(status);
      body.append(line);
      if (stage.approverIds.length)
        body.append(
          element(
            'p',
            tx('计入此阶段：{v0}', { v0: stage.approverIds.map(id => this.who(id)).join(tx('、')) }),
            'text-xs text-base-content/70 break-words',
            true
          )
        );
      const carried =
        this.controller.snapshot?.policy.keepApprovals && candidate?.approvalBaseId ?
          carriedPreviews(detail, candidate, stage.approverIds)
        : [];
      if (carried.length) {
        row.dataset['carried'] = 'true';
        for (const prev of carried) {
          const note = element(
            'p',
            tx('{v0} 的批准沿用自预览 {v1}', {
              v0: this.who(prev.reviewerId),
              v1: shortId(prev.previewId)
            }),
            'text-xs text-base-content/70',
            true
          );
          note.dataset['testid'] = 'approval-carried';
          note.dataset['approvalPreview'] = prev.previewId;
          body.append(note);
        }
      }
      body.append(...hints.filter(hint => hint.stageId === stage.id).map(hint => hint.node));
      if (!stage.complete && reach !== null && Object.hasOwn(reach, stage.id))
        body.append(...this.approverLine(reach[stage.id]));
      const state: CheckState = stage.complete ? 'ok' : 'pending';
      row.append(icon(checkIcons[state].name, `mt-0.5 size-4 ${checkIcons[state].color}`), body);
      return row;
    });
    list.append(...rows);
    return [list];
  }
  /**
   * 各个未完成的阶段里还能批准的成员（ADMIN-US-263 AC#3，`approval.ts` 的 `approvableBy()`：有效、持有审核权、不在排除名单上——含第四类
   * ——在该阶段合格、还没有有效批准）：成员取团队页的列表（与服务端同一份归入规则）。离线时不推断（成员列表可能已过时），还没有合并预览时
   * 也没有；这两种情形为 null。
   */
  private stageReach(
    pr: PullRequest,
    detail: PullRequestDetail,
    candidate: CandidateSummary | null
  ): Record<string, string[]> | null {
    if (!candidate || !this.controller.online) return null;
    const data = this.controller.snapshot!;
    const members = Object.fromEntries(data.members.map(member => [member.id, member]));
    const excluded = reviewExclusion(pr, candidate, detail.governance.branch);
    const assignment = stageAssignment(
      data.policy,
      members,
      detail.reviews,
      pr,
      candidate,
      excluded,
      detail.candidates
    );
    return approvableBy(data.policy, members, assignment, excluded);
  }
  /**
   * 一个未完成阶段的「还能批准」一行（ADMIN-US-263 AC#3）：有人时列出（`stage-approvers`）；没有时写明「当前没有可以批准此变更的成员」
   * （`stage-no-approver`）并给出出路——能邀请成员的看到「邀请审核者」（`/invite`，`stage-outlet-invite`），能改主干保护的看到「修改主干
   * 保护」（`/protection`，可以改为无需审核或调整阶段，`stage-outlet-protection`）；两样都不能的看到管理员名单（持有成员管理权的成员，
   * `stage-admins`）。直接推送已取消（D-25），没有「改用直接推送」。入口按功能权限表判定（C08：纯管理入口对无权者隐藏）。
   */
  private approverLine(ids: readonly string[]): HTMLElement[] {
    const muted = 'text-xs text-base-content/70 break-words';
    if (ids.length) {
      const node = element('p', tx('还能批准：{v0}', { v0: ids.map(id => this.who(id)).join(tx('、')) }), muted, true);
      node.dataset['testid'] = 'stage-approvers';
      return [node];
    }
    const none = element('p', '当前没有可以批准此变更的成员', 'text-xs font-medium text-warning');
    none.dataset['testid'] = 'stage-no-approver';
    const outlets: HTMLElement[] = [];
    if (this.allows('invite'))
      outlets.push(
        button('邀请审核者', () => this.navigate(workbenchPath('invite')), false, {
          size: 'xs',
          tone: 'ghost',
          icon: 'user-plus',
          testid: 'stage-outlet-invite'
        })
      );
    if (this.allows('protection'))
      outlets.push(
        button('修改主干保护', () => this.navigate(workbenchPath('protection')), false, {
          size: 'xs',
          tone: 'ghost',
          icon: 'shield-check',
          testid: 'stage-outlet-protection'
        })
      );
    if (outlets.length) {
      const bar = element('div', '', 'flex flex-wrap gap-2');
      bar.append(...outlets);
      return [none, bar];
    }
    const admins = this.controller
      .snapshot!.members.filter(member => member.permissions.includes('manage'))
      .map(member => member.email);
    const contact = element('p', tx('可以联系管理员：{v0}', { v0: admins.join(tx('、')) }), muted, true);
    contact.dataset['testid'] = 'stage-admins';
    return [none, contact];
  }
  /**
   * 阶段行上的说明（ADMIN-US-263 AC#4 配置四），`pr-stage-hint`（`data-kind`），各带所在阶段的标识：有效但暂不计入的批准挂在他合格的第一个
   * 阶段上——那个阶段已满（`full`），或在等前置阶段完成（`waiting`）；名单指定了某人、而他的批准已计入别的阶段时，在这个未完成的阶段上写明
   * 已计入哪个阶段与出路（`counted-elsewhere`，见 {@link reassignmentTexts}）：出路按同一份归入规则推演（`approval.ts` 的 `reassignment()`），
   * 照做确实能改计入时才写，否则只写已计入哪个阶段。暂不计入的批准与出路都用同一份归入规则推导（`stageAssignment()`，成员取团队页的成员
   * 列表）。还没有合并预览时没有说明。
   */
  private stageHints(
    pr: PullRequest,
    detail: PullRequestDetail,
    candidate: CandidateSummary | null
  ): { stageId: string; node: HTMLElement }[] {
    if (!candidate) return [];
    const data = this.controller.snapshot!;
    const members = Object.fromEntries(data.members.map(member => [member.id, member]));
    const excluded = reviewExclusion(pr, candidate, detail.governance.branch);
    const { uncounted } = stageAssignment(
      data.policy,
      members,
      detail.reviews,
      pr,
      candidate,
      excluded,
      detail.candidates
    );
    const stages = detail.governance.stages;
    const hints: { stageId: string; node: HTMLElement }[] = [];
    const add = (stageId: string, kind: 'full' | 'waiting' | 'counted-elsewhere', text: string) => {
      const node = element('p', text, 'text-xs text-base-content/70 break-words', true);
      node.dataset['testid'] = 'pr-stage-hint';
      node.dataset['kind'] = kind;
      hints.push({ stageId, node });
    };
    // 暂不计入的人按他合格的第一个阶段分组（策略顺序）
    const placed = uncounted.flatMap(id => {
      const first = data.policy.stages.find(stage => !stage.reviewers.length || stage.reviewers.includes(id));
      return first ? [{ id, stageId: first.id }] : [];
    });
    for (const [stageId, items] of Map.groupBy(placed, item => item.stageId)) {
      const full = stages.some(stage => stage.id === stageId && stage.complete);
      const text = full ? '此阶段已满：{v0} 的批准已接受，暂不计入' : '{v0} 的批准已接受，等前置阶段完成后计入此阶段';
      add(stageId, full ? 'full' : 'waiting', tx(text, { v0: items.map(item => this.who(item.id)).join(tx('、')) }));
    }
    // 未完成的阶段名单指定的人，批准已计入别的阶段
    const moved = data.policy.stages
      .filter(item => stages.some(row => row.id === item.id && !row.complete))
      .flatMap(stage =>
        stage.reviewers.flatMap(id => {
          const elsewhere = stages.find(row => row.id !== stage.id && row.approverIds.includes(id));
          return elsewhere ? [{ stageId: stage.id, id, elsewhere: elsewhere.name }] : [];
        })
      );
    for (const { stageId, id, elsewhere } of moved) {
      const path = reassignment(
        data.policy,
        members,
        detail.reviews,
        pr,
        candidate,
        excluded,
        id,
        stageId,
        detail.candidates
      );
      add(stageId, 'counted-elsewhere', tx(reassignmentTexts[path ?? 'none'], { v0: this.who(id), v1: elsewhere }));
    }
    return hints;
  }
  /**
   * 评论锚定的候选版本：展开时才读取候选内容并渲染该记录。锚在字段上时先写那份合并预览里这个字段的值（`thread-anchored-value`，与差异表
   * 同一套单元格写法，ADMIN-US-255）——讨论锚在更新前的预览上（历史位置，ADMIN-US-257 AC#6）时就是更新前那份预览里的值。
   */
  private anchoredVersion(thread: Thread, candidateId: string, recordId: string) {
    const { details, open } = lazyDetails(`thread-version:${thread.id}`, this.disclosures);
    details.append(element('summary', '查看评论锚定版本', 'cursor-pointer text-xs font-medium text-base-content/70'));
    if (!open) return details;
    const candidate = this.controller.candidateContent(candidateId);
    const schema = this.controller.schema();
    if (!candidate || !schema) {
      details.append(loading());
      return details;
    }
    const record = rowAt(candidate.records, recordId);
    const body = element('div', '', 'mt-2 space-y-2');
    const value =
      thread.field && record ?
        cellText(schema, candidate.records, record.entity, thread.field, record.fields[thread.field])
      : valueText(record);
    const shown = userElement('p', value, 'text-sm break-all');
    shown.dataset['testid'] = 'thread-anchored-value';
    body.append(shown, readOnlyRecords(record ? { [recordId]: record } : {}, schema));
    details.append(body);
    return details;
  }
  /** 讨论的处理历史：展开时才按线程读取审计事件。 */
  private threadHistory(thread: Thread) {
    const { details, open } = lazyDetails(`thread-history:${thread.id}`, this.disclosures);
    details.append(element('summary', '讨论处理历史', 'cursor-pointer text-xs font-medium text-base-content/70'));
    if (!open) return details;
    const events = this.controller.threadEvents(thread.id);
    if (!events) details.append(loading());
    else {
      const list = element('ul', '', 'mt-2 space-y-1 text-xs text-base-content/70');
      const data = this.controller.snapshot;
      const context = {
        members: data?.members ?? [],
        user: this.controller.user,
        prs: data?.prs ?? [],
        tasks: data?.tasks ?? []
      };
      // 做了什么取审计事件文案登记表的句子（ADMIN-US-259），与审计页同一份
      events.forEach(event => {
        const entry = element('li', `${this.who(event.actorId)} · `, '', true);
        entry.append(auditSentence(describeAudit(event, context)), ' · ', timeElement(event.at));
        list.append(entry);
      });
      details.append(list);
    }
    return details;
  }
  /** 一条评论：头像、作者与时间、正文；自己的评论可以展开编辑或删除。 */
  private comment(pr: PullRequest, thread: Thread, comment: Comment): HTMLElement {
    const userId = this.controller.user!.id;
    const name = this.who(comment.authorId);
    const entry = element('li', '', 'flex gap-3');
    entry.dataset['commentId'] = comment.id;
    entry.dataset['authorId'] = comment.authorId;
    const body = element('div', '', 'min-w-0 flex-1 space-y-1');
    const meta = element('p', '', 'flex flex-wrap items-center gap-x-2 text-xs text-base-content/70');
    meta.append(element('span', name, 'font-medium text-base-content', true), timeElement(comment.at));
    if (this.allows('comment') && !['closed', 'merged'].includes(pr.status) && !comment.deleted) {
      const quote = button(
        '引用',
        () => {
          const box = quote.closest<HTMLElement>('article[id^="thread-"]');
          const target =
            box ?
              [...box.querySelectorAll<HTMLTextAreaElement>('textarea')].find(
                node => node.dataset['formKey'] === `reply:${thread.id}`
              )
            : undefined;
          if (!target) return;
          const quoted =
            comment.body
              .split('\n')
              .map(line => `> ${line}`)
              .join('\n') + '\n\n';
          target.value = target.value ? `${target.value.trimEnd()}\n\n${quoted}` : quoted;
          target.dispatchEvent(new Event('input', { bubbles: true }));
          target.focus();
          target.scrollIntoView?.({ block: 'nearest' });
        },
        false,
        { size: 'xs', tone: 'ghost', icon: 'quote', testid: 'pr-comment-quote' }
      );
      meta.append(quote);
    }
    body.append(
      meta,
      comment.deleted ?
        element('p', '评论已删除', 'text-sm italic text-base-content/70')
      : userElement('p', comment.body, 'whitespace-pre-wrap break-words text-sm')
    );
    const editable =
      comment.authorId === userId &&
      !comment.deleted &&
      this.allows('comment') &&
      !['closed', 'merged'].includes(pr.status);
    if (editable) {
      const editor = element('details', '', 'text-sm');
      editor.dataset['testid'] = 'pr-comment-edit';
      editor.dataset['disclosureKey'] = `comment-edit:${comment.id}`;
      editor.append(element('summary', '编辑', 'cursor-pointer text-xs font-medium text-base-content/70'));
      const edit = input('编辑我的评论', comment.body);
      edit.control.dataset['formKey'] = `comment:${comment.id}:${comment.revision}`;
      const actions = element('div', '', 'mt-2 flex flex-wrap items-end gap-2');
      edit.wrapper.classList.add('flex-1');
      actions.append(
        edit.wrapper,
        ...this.gated(
          pr,
          '保存评论',
          () =>
            this.run({
              type: 'edit_comment',
              threadId: thread.id,
              commentId: comment.id,
              body: edit.control.value,
              deleted: false,
              expectedRevision: comment.revision
            }),
          null,
          { testid: 'pr-comment-save' }
        ),
        ...this.gated(
          pr,
          '删除评论',
          () =>
            this.run({
              type: 'edit_comment',
              threadId: thread.id,
              commentId: comment.id,
              body: '',
              deleted: true,
              expectedRevision: comment.revision
            }),
          null,
          { tone: 'ghost', icon: 'trash-2', testid: 'pr-comment-delete' }
        )
      );
      editor.append(actions);
      body.append(editor);
    }
    entry.append(avatar(name, 'sm'), body);
    return entry;
  }
  /**
   * 对话页签里一条已解决的讨论先折叠成一行（照 GitHub：解决后收进摘要，点开看全文）。折叠容器带线程标识（`#thread-<标识>`），通知与
   * 清单的定位能落在上面：程序展开（{@link PullRequestView.revealThread}）显式通知重绘，重绘后渲染完整讨论；用户点开走 details 的 toggle。
   */
  private collapsedThread(pr: PullRequest, detail: PullRequestDetail, thread: Thread): HTMLElement {
    const { details, open } = lazyDetails(`thread-collapsed:${thread.id}`, this.disclosures);
    details.id = `thread-${thread.id}`;
    details.tabIndex = -1;
    details.dataset['testid'] = 'pr-thread-collapsed';
    details.dataset['resolved'] = 'true';
    details.className = 'group/thread overflow-hidden rounded-box border border-base-300 bg-base-100';
    const summary = element(
      'summary',
      '',
      'flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2.5 text-sm hover:bg-base-200/60'
    );
    summary.append(
      icon('chevron-down', 'size-4 -rotate-90 transition group-open/thread:rotate-0'),
      badge('已解决', 'success'),
      element('span', tx('查看这条讨论的 {v0} 条评论', { v0: String(thread.comments.length) }), 'text-base-content/70'),
      wrap('span', this.threadPlace(detail, thread), 'text-xs text-base-content/70 break-words')
    );
    details.append(summary);
    if (open) details.append(this.thread(pr, detail, thread, true));
    return details;
  }

  /**
   * 一条讨论：必须处理、解决与否、当前版本还是历史位置，定位（`thread-anchor`，记录显示名加字段标签，ADMIN-US-263 AC#8）与「定位到改动」
   * （`thread-locate`，回到改动里那一行），评论、锚定版本与处理历史，以及下方的操作。可由程序聚焦（清单上的「查看讨论」与通知落在这里）。
   * @param embedded 嵌在折叠容器里（已解决的讨论展开后）：容器自带边框，卡不再重复描边。
   */
  private thread(pr: PullRequest, detail: PullRequestDetail, thread: Thread, embedded = false): HTMLElement {
    const box = element(
      'article',
      '',
      embedded ?
        'space-y-3 p-3 focus-visible:outline-2 focus-visible:outline-primary sm:p-4'
      : 'space-y-3 rounded-box border border-base-300 bg-base-100 p-3 focus-visible:outline-2 focus-visible:outline-primary sm:p-4'
    );
    box.id = `thread-${thread.id}`;
    box.tabIndex = -1;
    // 当前版本还是历史位置（锚在更早的一份合并预览上，例如更新分支之前的，ADMIN-US-257 AC#6）、是否已解决，供用例按属性断言
    box.dataset['position'] = thread.candidateId === pr.candidateId ? 'current' : 'history';
    box.dataset['resolved'] = String(thread.resolved);
    const flags = element('div', '', 'flex flex-wrap items-center gap-2');
    if (thread.required) flags.append(badge('必须处理', 'error'));
    flags.append(
      badge(thread.resolved ? '已解决' : '未解决', thread.resolved ? 'success' : 'warning'),
      badge(thread.candidateId === pr.candidateId ? '当前版本' : '历史位置', 'ghost')
    );
    const anchor = wrap('span', this.threadPlace(detail, thread), 'text-xs text-base-content/70 break-words');
    anchor.dataset['testid'] = 'thread-anchor';
    flags.append(anchor);
    const recordId = thread.recordId;
    if (recordId !== null)
      flags.append(
        button('定位到改动', () => this.locate(pr, recordId, thread.field), false, {
          size: 'xs',
          tone: 'ghost',
          icon: 'arrow-right',
          testid: 'thread-locate'
        })
      );
    const copy = button(
      '复制链接',
      () => {
        copyIntoClipboard(absoluteUrl(changeRequestPath(pr.id, 'conversation', thread.id)));
        copied(copy);
      },
      false,
      { size: 'xs', tone: 'ghost', icon: 'link', testid: 'pr-thread-copy-link' }
    );
    copy.dataset['threadId'] = thread.id;
    flags.append(copy);
    box.append(flags);
    const comments = element('ul', '', 'space-y-3');
    thread.comments.forEach(comment => comments.append(this.comment(pr, thread, comment)));
    box.append(comments);
    const extras = element('div', '', 'flex flex-wrap gap-x-4 gap-y-1');
    if (thread.candidateId && thread.recordId && detail.candidates[thread.candidateId])
      extras.append(this.anchoredVersion(thread, thread.candidateId, thread.recordId));
    extras.append(this.threadHistory(thread));
    box.append(extras);
    const actions = this.threadActions(pr, thread);
    if (actions) box.append(actions);
    return box;
  }
  /**
   * 讨论下方的操作：进行中的变更请求上有评论权时可以回复；处理讨论（标记已解决或重新打开）要功能可用，且没有审核权与合并权时须是讨论的
   * 发起者（对象级条件，ADMIN-US-242）——已关闭而分支还没合并的变更请求上同样可以处理（ADMIN-US-262 AC#13：必须处理的讨论按分支拦着
   * 合并），只是不能回复。两样都没有时为 null。
   */
  private threadActions(pr: PullRequest, thread: Thread): HTMLElement | null {
    const initiator = thread.comments[0]?.authorId === this.controller.user!.id;
    const resolvable =
      this.allows('resolve-thread') &&
      this.unblockable(pr) &&
      (initiator || this.holds('review') || this.holds('merge'));
    const replies = this.allows('comment') && !['closed', 'merged'].includes(pr.status);
    if (!replies && !resolvable) return null;
    const form = element('div', '', 'space-y-2 border-t border-base-300 pt-3');
    const actions = element('div', '', 'flex flex-wrap justify-end gap-2');
    if (resolvable) actions.append(this.resolveButton(pr, thread));
    if (!replies) {
      form.append(actions);
      return form;
    }
    const reply = textarea('回复', '', { placeholder: '回复这条讨论' });
    reply.control.dataset['formKey'] = `reply:${thread.id}`;
    const mention = this.mentionPicker(reply.control);
    const [send] = this.gated(
      pr,
      '发送回复',
      () =>
        this.perform(async () => {
          await this.controller.run({
            type: 'reply',
            threadId: thread.id,
            body: reply.control.value,
            mentions: mention.chosen()
          });
          clearComposer(reply.control);
          this.refocusReply(thread.id);
        }),
      null,
      { icon: 'send', testid: 'pr-reply' }
    );
    bindSubmit(reply.control, send);
    actions.append(send);
    form.append(reply.wrapper, actions);
    return form;
  }
  /** 回复发表之后把焦点还给这个线程的回复框（重绘换掉了元素：按草稿键找回）。 */
  private refocusReply(threadId: string): void {
    globalThis.requestAnimationFrame?.(() => {
      const target = [...document.querySelectorAll<HTMLTextAreaElement>('textarea')].find(
        node => node.dataset['formKey'] === `reply:${threadId}`
      );
      target?.focus({ preventScroll: true });
    });
  }
  /** 处理讨论：「标记已解决」或「重新打开讨论」；离线时保留、停用（ADMIN-US-263 AC#1）。 */
  private resolveButton(pr: PullRequest, thread: Thread): HTMLButtonElement {
    const [node] = this.gated(
      pr,
      thread.resolved ? '重新打开讨论' : '标记已解决',
      () =>
        this.run({
          type: 'resolve_thread',
          threadId: thread.id,
          resolved: !thread.resolved,
          expectedRevision: thread.revision
        }),
      null,
      { tone: 'ghost', icon: thread.resolved ? 'circle-dot' : 'circle-check', testid: 'pr-resolve-thread' }
    );
    return node;
  }
  /** 输入 @ 时筛选有查看权的有效成员；提交时按正文中的邮箱现算通知收件人。 */
  private mentionPicker(control: HTMLTextAreaElement): { chosen: () => string[] } {
    const userId = this.controller.user!.id;
    const members = this.controller.snapshot!.members.filter(
      member => member.id !== userId && member.active && member.permissions.includes('read')
    );
    if (!members.length) return { chosen: () => [] };
    const popup = element(
      'div',
      '',
      'absolute left-0 top-full z-50 mt-1 hidden max-h-56 w-full overflow-auto rounded-box border border-base-300 bg-base-100 p-1 text-sm shadow-xl'
    );
    popup.id = `pr-mention-list-${++mentionListIds}`;
    popup.dataset['testid'] = 'pr-mention-suggestions';
    popup.setAttribute('role', 'listbox');
    popup.setAttribute('aria-label', tx('提及成员'));
    control.setAttribute('aria-autocomplete', 'list');
    control.setAttribute('aria-haspopup', 'listbox');
    control.setAttribute('aria-controls', popup.id);
    control.setAttribute('aria-expanded', 'false');
    const field = control.closest<HTMLElement>('ui-field');
    field?.classList.add('relative');
    field?.append(popup);
    let context: MentionContext | null = null;
    let matches: MentionMember[] = [];
    let active = 0;
    const hide = () => {
      popup.classList.add('hidden');
      popup.replaceChildren();
      control.setAttribute('aria-expanded', 'false');
      control.removeAttribute('aria-activedescendant');
      context = null;
      matches = [];
      active = 0;
    };
    const choose = (member: MentionMember) => {
      if (!context) return;
      const start = context.start;
      const before = control.value.slice(0, start);
      const after = control.value.slice(control.selectionEnd);
      const insertion = `@${member.email} `;
      control.value = `${before}${insertion}${after}`;
      const caret = before.length + insertion.length;
      control.focus();
      control.setSelectionRange(caret, caret);
      control.dispatchEvent(new Event('input', { bubbles: true }));
      hide();
    };
    const refresh = () => {
      const next = mentionContext(control.value, control.selectionStart);
      if (!next) return hide();
      context = next;
      matches = members.filter(member => member.email.toLowerCase().includes(next.query.toLowerCase()));
      active = Math.min(active, Math.max(matches.length - 1, 0));
      popup.replaceChildren();
      popup.classList.remove('hidden');
      control.setAttribute('aria-expanded', 'true');
      if (!matches.length) {
        popup.append(element('p', '没有匹配的可提及成员', 'px-3 py-2 text-xs text-base-content/60'));
        control.removeAttribute('aria-activedescendant');
        return;
      }
      matches.forEach((member, index) => {
        const option = element(
          'div',
          '',
          `flex w-full items-center gap-2 rounded-field px-3 py-2 text-left hover:bg-base-200 ${index === active ? 'bg-base-200' : ''}`
        );
        option.tabIndex = -1;
        option.id = `${popup.id}-${index}`;
        option.dataset['testid'] = 'pr-mention-option';
        option.dataset['memberId'] = member.id;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(index === active));
        option.append(avatar(member.email, 'xs'), userElement('span', member.email, 'min-w-0 break-all'));
        option.addEventListener('pointerdown', event => event.preventDefault());
        option.addEventListener('click', () => choose(member));
        popup.append(option);
      });
      control.setAttribute('aria-activedescendant', `${popup.id}-${active}`);
    };
    control.addEventListener('input', () => {
      active = 0;
      refresh();
    });
    control.addEventListener('click', refresh);
    control.addEventListener('keyup', event => {
      if (['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(event.key)) return;
      refresh();
    });
    control.addEventListener('keydown', event => {
      if (popup.classList.contains('hidden')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        hide();
        return;
      }
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && matches.length) {
        event.preventDefault();
        active = (active + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length;
        refresh();
        return;
      }
      if (event.key === 'Enter' && matches.length && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        event.preventDefault();
        choose(matches[active]!);
      }
    });
    control.addEventListener('blur', () =>
      globalThis.setTimeout(() => {
        if (!popup.contains(document.activeElement)) hide();
      }, 0)
    );
    return { chosen: () => mentionedMemberIds(control.value, members) };
  }
  /**
   * 改动行上的「评论」（ADMIN-US-263 AC#8，`change-comment`，带 `data-record-id` 与 `data-field`）：功能可用（有评论权）、变更请求没有关闭或
   * 合并时才有；点它在那一行之后打开评论框（{@link PullRequestView.changeComposer}），焦点落进评论框。离线时保留、停用。
   */
  private commentEntry(
    pr: PullRequest,
    candidate: CandidateSummary
  ): ((recordId: string, field: string | null) => HTMLElement) | undefined {
    if (!this.allows('comment') || ['closed', 'merged'].includes(pr.status)) return undefined;
    return (recordId, field) => {
      const [node] = this.gated(
        pr,
        '评论',
        async () => {
          this.composer = { prId: pr.id, recordId, field };
          this.render();
          globalThis.requestAnimationFrame?.(() =>
            document.querySelector<HTMLElement>('[data-testid="change-composer"] textarea')?.focus()
          );
        },
        null,
        { size: 'xs', tone: 'ghost', icon: 'message-square', testid: 'change-comment' }
      );
      // 无障碍名称「评论：记录显示名 · 字段标签」由按钮里的读屏文字给出：记录显示名标为用户内容（ADMIN-US-255），不写进 aria-label
      const label = withParts('评论：{v0}', {}, { v0: this.place(candidate, recordId, field) }, 'sr-only');
      label.id = `change-comment-label-${++commentLabels}`;
      node.append(label);
      node.setAttribute('aria-labelledby', label.id);
      node.dataset['recordId'] = recordId;
      if (field !== null) node.dataset['field'] = field;
      return node;
    };
  }
  /**
   * 改动行上的评论框（ADMIN-US-263 AC#8，`change-composer`）：只在打开它的那一行之后出现，写明评论的是哪一处（记录显示名 · 字段标签），
   * 发表时自动带上当前合并预览、记录与字段——不需要填写任何标识；可以标为必须处理（有这项功能时）、提及多名成员。发表成功后收起，失败时
   * 留着（统一的失败提示）。
   */
  private changeComposer(
    pr: PullRequest,
    candidate: CandidateSummary,
    recordId: string,
    field: string | null
  ): HTMLElement | undefined {
    const open = this.composer;
    if (!open || open.prId !== pr.id || open.recordId !== recordId || open.field !== field) return undefined;
    const box = element('div', '', 'space-y-2 py-1');
    box.dataset['testid'] = 'change-composer';
    const scope = `change:${recordId}:${field ?? ''}`;
    const body = textarea('对这一处的评论', '', { placeholder: '写下你对这一处的意见' });
    body.control.dataset['formKey'] = `comment:${scope}`;
    const required = checkbox('必须处理');
    required.control.dataset['formKey'] = `required:${scope}`;
    required.wrapper.dataset['testid'] = 'pr-comment-required';
    const mention = this.mentionPicker(body.control);
    const actions = element('div', '', 'flex flex-wrap items-center justify-end gap-2');
    if (this.allows('mark-required')) actions.append(required.wrapper);
    actions.append(
      button('取消', () => this.closeComposer(), false, { tone: 'ghost' }),
      ...this.gated(
        pr,
        '发表评论',
        () =>
          this.perform(async () => {
            await this.controller.run({
              type: 'thread',
              id: crypto.randomUUID(),
              prId: pr.id,
              candidateId: candidate.id,
              recordId,
              field,
              body: body.control.value,
              required: isChecked(required.control),
              mentions: mention.chosen()
            });
            clearComposer(body.control);
            this.closeComposer();
            this.refocusCommentEntry(recordId, field);
          }),
        null,
        { tone: 'primary', icon: 'send', testid: 'pr-comment' }
      )
    );
    const submit = actions.querySelector<HTMLButtonElement>('[data-testid="pr-comment"]')!;
    bindSubmit(body.control, submit);
    box.append(
      wrap('p', withParts('评论 {v0}', {}, { v0: this.place(candidate, recordId, field) }), 'text-sm font-medium'),
      body.wrapper,
      actions
    );
    return box;
  }
  /** 收起行评论框之后把焦点还给那一行的「评论」入口（照 GitHub 在改动上连续评论）。 */
  private refocusCommentEntry(recordId: string, field: string | null): void {
    globalThis.requestAnimationFrame?.(() => {
      const entry = [...document.querySelectorAll<HTMLElement>('[data-testid="change-comment"]')].find(
        node => node.dataset['recordId'] === recordId && (node.dataset['field'] ?? null) === field
      );
      entry?.focus({ preventScroll: true });
    });
  }
  /** 收起改动行上的评论框。 */
  private closeComposer(): void {
    this.composer = null;
    this.render();
  }
  /**
   * 讨论与审核结论的时间线（`pr-discussions`，GitHub 对话页签的时间线）：筛选、这一条上的讨论；筛选为「全部」时按时间穿插审核结论（批准、退回
   * 修改、撤销阻塞意见，`pr-timeline-review`）。对记录或字段的评论从改动页签的行上发起（{@link PullRequestView.commentEntry}），对整条变更请求的
   * 评论在合并框下面（{@link PullRequestView.commentForm}）。
   */
  private discussions(pr: PullRequest, detail: PullRequestDetail) {
    const view = section('讨论', { icon: 'message-square', level: 3, className: 'min-w-0' });
    view.dataset['testid'] = 'pr-discussions';
    const userId = this.controller.user!.id;
    const filter = select(
      '讨论筛选',
      [
        { value: 'all', label: tx('全部') },
        { value: 'required', label: tx('必须处理') },
        { value: 'open', label: tx('未解决') },
        { value: 'mine', label: tx('我参与的') },
        { value: 'current', label: tx('当前版本') }
      ],
      this.filter
    );
    filter.control.onchange = () => {
      this.filter = filter.control.value;
      this.render();
    };
    filter.wrapper.classList.add('max-w-xs');
    view.append(filter.wrapper);
    const visible = detail.threads.filter(
      t =>
        t.prId === pr.id &&
        (this.filter !== 'required' || t.required) &&
        (this.filter !== 'open' || !t.resolved) &&
        (this.filter !== 'mine' || t.comments.some(c => c.authorId === userId)) &&
        (this.filter !== 'current' || t.candidateId === pr.candidateId)
    );
    if (!visible.length) view.append(element('p', '没有符合筛选的讨论', 'text-sm text-base-content/70'));
    const reviews = this.filter === 'all' ? detail.reviews.filter(review => review.prId === pr.id) : [];
    const feed = this.filter === 'all' ? this.prEvents(pr) : null;
    const events = [
      ...visible.map(thread => ({
        at: thread.comments[0]?.at ?? 0,
        draw: () =>
          this.filter === 'all' && thread.resolved ?
            this.collapsedThread(pr, detail, thread)
          : this.thread(pr, detail, thread)
      })),
      ...reviews.map(review => ({ at: review.at, draw: () => this.reviewEvent(review) })),
      ...(feed?.events ?? []).map(event => ({ at: event.at, draw: () => this.prEvent(event) }))
    ].sort((a, b) => a.at - b.at);
    for (const event of events) view.append(event.draw());
    if (feed?.hasEarlier)
      view.append(
        button(
          '加载更早的变更请求动态',
          () => this.perform(() => this.controller.loadEarlierAuditFeed({ actions: null, actorId: null, prId: pr.id })),
          false,
          { tone: 'ghost', size: 'sm', className: 'self-center', testid: 'pr-events-earlier' }
        )
      );
    return view;
  }
  /** 时间线上这条变更请求的生命周期事件（审计按 `prId` 过滤；讨论、评论与审核结论的审计事件由各自的区块呈现，不取）。 */
  private prEvents(pr: PullRequest): { readonly events: readonly Audit[]; readonly hasEarlier: boolean } | null {
    const feed = this.controller.auditFeed({ actions: null, actorId: null, prId: pr.id });
    if (!feed) return null;
    return { events: feed.events.filter(event => prTimelineActions.has(event.action)), hasEarlier: feed.hasEarlier };
  }
  /**
   * 时间线上的一次生命周期事件（`pr-timeline-event`，`data-action`，照 GitHub 时间线的灰行事件）：与审计页同一份徽章登记表与文案登记表，
   * 一行写谁、做了什么与何时。
   */
  private prEvent(event: Audit): HTMLElement {
    const data = this.controller.snapshot;
    const context = {
      members: data?.members ?? [],
      user: this.controller.user,
      prs: data?.prs ?? [],
      tasks: data?.tasks ?? []
    };
    const description = describeAudit(event, context);
    const mark = auditBadgeOf(event);
    const row = element('div', '', 'flex items-start gap-3 text-sm');
    row.dataset['testid'] = 'pr-timeline-event';
    row.dataset['action'] = event.action;
    const badge = element(
      'span',
      '',
      `grid size-7 shrink-0 place-items-center rounded-full ${prEventTones[mark.tone]}`
    );
    badge.dataset['testid'] = 'pr-timeline-event-badge';
    badge.dataset['tone'] = mark.tone;
    badge.setAttribute('aria-hidden', 'true');
    badge.append(icon(mark.icon, 'size-4'));
    const body = element('div', '', 'min-w-0 flex-1 space-y-1.5 pt-1');
    const line = element('p', '', 'flex flex-wrap items-baseline gap-x-2 break-words');
    line.append(
      element('span', this.who(event.actorId), 'font-medium text-base-content', true),
      element('span', description.text, '', true),
      wrap('span', timeElement(event.at), 'text-xs text-base-content/60')
    );
    body.append(line);
    row.append(badge, body);
    return row;
  }
  /**
   * 时间线上的一次审核结论（`pr-timeline-review`，`data-decision`，GitHub 时间线上的 approved / changes requested）：按结论着色的圆形徽章，
   * 一行写谁、做了什么（批准、退回修改、撤销谁的阻塞意见）与何时；带理由时理由另起一块（`pr-timeline-reason`，GitHub 的审核正文），不与合并框里
   * 「退回修改：〈谁〉 — 〈理由〉」写成同一句。
   */
  private reviewEvent(review: Review): HTMLElement {
    const look = reviewLooks[review.decision];
    const row = element('div', '', 'flex items-start gap-3 text-sm');
    row.dataset['testid'] = 'pr-timeline-review';
    row.dataset['decision'] = review.decision;
    const mark = element('span', '', `grid size-7 shrink-0 place-items-center rounded-full ${look.badge}`);
    mark.append(icon(look.icon, 'size-4'));
    const said = tx(look.said, { v0: this.who(review.reviewerId), v1: this.who(review.dismissedReviewerId) });
    const line = element('p', '', 'flex flex-wrap items-baseline gap-x-2 break-words');
    line.append(element('span', said, '', true), wrap('span', timeElement(review.at), 'text-xs text-base-content/60'));
    const body = element('div', '', 'min-w-0 flex-1 space-y-1.5 pt-1');
    body.append(line);
    if (review.reason) {
      const reason = userElement(
        'p',
        review.reason,
        'whitespace-pre-wrap break-words rounded-box border border-base-300 bg-base-100 px-3 py-2'
      );
      reason.dataset['testid'] = 'pr-timeline-reason';
      body.append(reason);
    }
    row.append(mark, body);
    return row;
  }
  /**
   * 整条变更请求的评论框（`pr-comment-form`，GitHub 对话页签底部的评论框）：有评论权、变更请求没有关闭或合并时才有；可以标为必须处理（有这项
   * 功能时）、提及多名成员。对记录或字段的意见在改动页签那一行上评论。
   */
  private commentForm(pr: PullRequest): HTMLElement | null {
    if (!this.allows('comment') || ['closed', 'merged'].includes(pr.status)) return null;
    const form = element('div', '', 'space-y-3 rounded-box border border-base-300 bg-base-100 p-3');
    form.dataset['testid'] = 'pr-comment-form';
    form.append(element('h4', '评论整条变更请求', 'text-sm font-semibold'));
    const body = textarea('新评论', '', {
      placeholder: '对整条变更请求发表意见；对某条记录或某个字段的意见在改动里那一行上评论'
    });
    const required = checkbox('必须处理');
    required.wrapper.dataset['testid'] = 'pr-comment-required';
    const mention = this.mentionPicker(body.control);
    const threadId = crypto.randomUUID();
    const actions = element('div', '', 'flex flex-wrap items-center justify-between gap-3');
    const [send] = this.gated(
      pr,
      '发表评论',
      () =>
        this.perform(async () => {
          await this.controller.run({
            type: 'thread',
            id: threadId,
            prId: pr.id,
            candidateId: pr.candidateId,
            recordId: null,
            field: null,
            body: body.control.value,
            required: isChecked(required.control),
            mentions: mention.chosen()
          });
          clearComposer(body.control);
          this.scrollToNewThread(threadId);
          this.refocusCommentForm();
        }),
      null,
      { tone: 'primary', icon: 'send', testid: 'pr-comment' }
    );
    bindSubmit(body.control, send);
    actions.append(this.allows('mark-required') ? required.wrapper : element('span'), send);
    form.append(body.wrapper, actions);
    return form;
  }
  /** 发表整条变更请求的评论之后滚到新线程（按线程标识找回；页签或筛选把它藏起来时不动）。 */
  private scrollToNewThread(threadId: string): void {
    globalThis.requestAnimationFrame?.(() => {
      document.getElementById(`thread-${threadId}`)?.scrollIntoView?.({ block: 'center' });
    });
  }
  /** 发表后回到评论框接着写；等待重绘期间用户已移走焦点时不抢回。 */
  private refocusCommentForm(): void {
    globalThis.requestAnimationFrame?.(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      document.querySelector<HTMLTextAreaElement>('[data-testid="pr-comment-form"] textarea')?.focus({
        preventScroll: true
      });
    });
  }
}

/** 已计入的批准里，找出来源相同而针对旧预览的结论。 */
function carriedPreviews(detail: PullRequestDetail, candidate: CandidateSummary, approverIds: readonly string[]) {
  const included = new Set(approverIds);
  const latest = new Map<string, PullRequestDetail['reviews'][number]>();
  for (const review of detail.reviews)
    if (included.has(review.reviewerId) && review.decision !== 'dismiss') latest.set(review.reviewerId, review);
  return [...latest.values()].flatMap(review => {
    const id = review.candidateId;
    if (review.decision !== 'approve' || !id || id === candidate.id) return [];
    const base = detail.candidates[id]?.approvalBaseId ?? id;
    return base === candidate.approvalBaseId ? [{ reviewerId: review.reviewerId, previewId: id }] : [];
  });
}

/** 审核决定在界面上的写法。 */
function reviewLabel(decision: string): string {
  return (
    decision === 'approve' ? '批准'
    : decision === 'request_changes' ? '退回修改'
    : decision
  );
}

/**
 * 「预览待刷新」标记 `preview-stale`（ADMIN-US-262）：列表项旁与变更请求页上各一个，带变更请求标识，`data-place` 区分在列表
 * （`list`）还是页面（`page`）上。
 */
function staleMarker(pr: PullRequest, place: 'list' | 'page'): HTMLElement {
  const marker = badge('预览待刷新', 'warning');
  marker.id = `preview-stale-${place}-${pr.id}`;
  marker.dataset['testid'] = 'preview-stale';
  marker.dataset['prId'] = pr.id;
  marker.dataset['place'] = place;
  return marker;
}

/** 预览待刷新时写明的下一步（`preview-refresh-note`，`data-reason` 区分正在刷新、有冲突等分支所有者、等有权的人打开）。 */
function refreshNote(reason: 'refreshing' | 'conflict' | 'waiting', text: string): HTMLElement {
  const node = element('span', text, 'text-base-content/80');
  node.dataset['testid'] = 'preview-refresh-note';
  node.dataset['reason'] = reason;
  return node;
}

/**
 * 合并预览有冲突或检查不通过时的出路（AC#3，`preview-outlet`），写在清单上冲突与检查两项下；逐处的位置紧跟在后面（`preview-issue`）。
 */
function outlet(candidate: CandidateSummary, issue: 'conflict' | 'check'): HTMLElement {
  const text =
    issue === 'conflict' ?
      tx('合并预览有 {v0} 处冲突：由分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式', {
        v0: candidate.conflicts.length
      })
    : tx('合并预览有 {v0} 项检查不通过：由分支所有者到实体页修改、推送后重新生成合并预览', {
        v0: candidate.checks.length
      });
  const node = element('p', text, 'break-words rounded-box border border-error/40 bg-error/10 px-3 py-2', true);
  node.dataset['testid'] = 'preview-outlet';
  node.dataset['issue'] = issue;
  return node;
}

/** 清单要的几样东西（{@link PullRequestView.checklist}）：变更请求、详情、当前合并预览、合并条件，以及撤销阻塞意见用的理由与权限。 */
interface ChecklistContext {
  readonly pr: PullRequest;
  readonly detail: PullRequestDetail;
  readonly candidate: CandidateSummary | null;
  readonly conditions: readonly MergeCondition[];
  readonly reason: HTMLInputElement;
  readonly canDismiss: boolean;
}

/** 变更请求的当前合并预览摘要：团队页里的变更请求可能已指向详情还没读到的新预览，读到之前为 null。 */
function currentSummary(pr: PullRequest, detail: PullRequestDetail): CandidateSummary | null {
  return pr.candidateId !== null && Object.hasOwn(detail.candidates, pr.candidateId) ?
      detail.candidates[pr.candidateId]
    : null;
}

/** 已合并的变更请求在合并条件一节里的那一句（不再逐项判定）。 */
function mergedNote(): HTMLElement {
  const note = element('p', '', 'flex items-start gap-2 text-sm');
  note.dataset['testid'] = 'merge-checklist-merged';
  note.append(
    icon('git-merge', 'mt-0.5 size-4 shrink-0 text-success'),
    element('span', '变更请求已合并，合并条件不再判定')
  );
  return note;
}
/**
 * 清单上已判定的一项的说明（已翻译，ADMIN-US-263 AC#2）：满足时写明满足了什么；未满足时写明原因——冲突、检查、退回修改与讨论写条数，
 * 来源链过长与没有改动沿用服务端拒绝时的说法（`conditionRefusals`）。
 */
function metOrUnmetText(condition: EvaluatedCondition, detail: PullRequestDetail): string {
  const met = condition.state === 'met';
  switch (condition.key) {
    case 'status':
      return met ?
          tx('变更请求在审核中')
        : tx('变更请求{v0}，不在审核中', { v0: tx(prStatus[condition.params.status].label) });
    case 'preview':
      if (met) return tx('合并预览是最新的');
      return condition.params.reason === 'stale' ? tx('合并预览待刷新') : tx('还没有当前的合并预览');
    case 'conflicts':
      return met ? tx('没有未解决的冲突') : tx('还有 {v0} 处未解决的冲突', { v0: condition.params.count });
    case 'checks':
      return met ? tx('检查全部通过') : tx('{v0} 项检查未通过', { v0: condition.params.checks.length });
    case 'changes':
      return met ? tx('合并预览有 {v0} 处改动', { v0: condition.params.count }) : tx(conditionRefusals.changes.message);
    case 'lineage':
      return met ? tx('来源链没有超过深度上限') : tx(conditionRefusals.lineage.message);
    case 'blockers':
      return met ? tx('没有未解除的退回修改') : tx('{v0} 条未解除的退回修改', { v0: condition.params.reviews.length });
    case 'threads':
      return met ?
          tx('必须处理的讨论都已解决')
        : tx('{v0} 条必须处理的讨论未解决', { v0: condition.params.threads.length });
    case 'stages':
      if (!met) return tx('审批阶段还没有满足');
      return detail.governance.stages.length ? tx('各审批阶段都已满足') : tx('不需要批准：没有审批阶段');
  }
}

/** 拦截项所在之处与对应的原因码：退回修改、讨论各一个，按先后取第一个有拦截项的地方。 */
const placeGates: readonly (readonly [BlockingPlace, GateCode, GateCode])[] = [
  ['here', 'blockers', 'threads'],
  ['branch', 'branch-blockers', 'branch-threads'],
  ['origin', 'origin-blockers', 'origin-threads']
];
/**
 * 合并条件清单上第一项未满足的条件对应的停用原因码（ADMIN-US-263 步骤三：合并与批准的停用原因都从清单来）：退回修改与必须处理的讨论按
 * 所在之处细分（AC#13、AC#14）——在这一条上的先于同一条分支另一条上的、再先于另存前的原分支上的；其余各项一一对应。
 */
function gateOf(unmet: EvaluatedCondition): GateCode {
  switch (unmet.key) {
    case 'status':
      return 'state';
    case 'preview':
      return 'preview-stale';
    case 'conflicts':
      return 'conflicts';
    case 'checks':
      return 'checks';
    case 'changes':
      return 'empty';
    case 'lineage':
      return 'lineage-limit';
    case 'blockers': {
      const places = new Set(unmet.params.reviews.map(review => review.place));
      return placeGates.find(([place]) => places.has(place))![1];
    }
    case 'threads': {
      const places = new Set(unmet.params.threads.map(thread => thread.place));
      return placeGates.find(([place]) => places.has(place))![2];
    }
    case 'stages':
      return 'approval';
  }
}

/** 把焦点移到合并条件清单上的那一项并滚到它（点停用的合并或批准时，ADMIN-US-263 AC#2）；没有对应的项时什么都不做。 */
function focusCondition(key: ConditionKey | undefined): void {
  if (key === undefined) return;
  const item = document.getElementById(`merge-condition-${key}`);
  item?.scrollIntoView?.({ block: 'center' });
  item?.focus();
}

/** 标题卡上离线说明的元素标识：停用的结论入口经 `aria-describedby` 指向它。 */
const offlineId = (pr: PullRequest) => `pr-offline-${pr.id}`;
/**
 * 离线说明（ADMIN-US-263 AC#1，`pr-offline`，读屏作为状态读出）：已读到的内容照常可读；批准、退回修改、合并与评论的入口保留、停用，
 * 原因都指向这一句，离线时不会发出请求，也不排队到联网后（`controller.run` 离线即拒绝）。
 */
function offlineNote(pr: PullRequest): HTMLElement {
  const note = element('p', gateTexts.offline, 'rounded-box border border-warning/50 bg-warning/10 px-3 py-2 text-sm');
  note.id = offlineId(pr);
  note.tabIndex = -1;
  note.setAttribute('role', 'status');
  note.dataset['testid'] = 'pr-offline';
  note.dataset['code'] = 'offline';
  return note;
}

/** 把入口改成停用（保留、可聚焦）：`aria-disabled`，原因经 `aria-describedby` 读出，原因码记在 `data-disabled-reason`。 */
function disable(node: HTMLButtonElement, describedBy: string, code: GateCode, said: string): void {
  node.setAttribute('aria-disabled', 'true');
  node.setAttribute('aria-describedby', describedBy);
  node.dataset['disabledReason'] = code;
  node.title = said;
  node.classList.add('btn-disabled', 'pointer-events-auto');
}

/**
 * 做不了时保留、可聚焦的入口（写法同「我的修改」页的主动作）：`aria-disabled`，原因写在入口下方并经 `aria-describedby` 读出，原因码记在
 * `data-disabled-reason`，点击不执行，改做 `blocked`（合并与批准把焦点移到清单上的那一项）。可以做时就是普通按钮。
 *
 * @returns 按钮，以及停用时写在下方的原因
 */
function gatedButton(
  text: string,
  action: () => Promise<unknown>,
  gate: GateCode | null,
  options: ButtonOptions & { testid: string },
  params: Readonly<Record<string, string>> = {},
  blocked: () => void = () => undefined
): [HTMLButtonElement] | [HTMLButtonElement, HTMLElement] {
  const node = button(text, () => (gate ? blocked() : action()), false, options);
  if (!gate) return [node];
  const said = tx(gateTexts[gate], params);
  const reason = element('p', said, 'text-xs text-base-content/70', true);
  reason.id = `${options.testid}-reason`;
  reason.dataset['testid'] = `${options.testid}-reason`;
  reason.dataset['code'] = gate;
  disable(node, reason.id, gate, said);
  return [node, reason];
}

/**
 * 批准已计入别的阶段时阶段行上的说明（ADMIN-US-263 AC#4 配置四），按改计入的出路（`approval.ts` 的 `reassignment()`）：他现在再批准一次即可、
 * 要那个阶段另有一名合格成员先批准，或照做也改不过来（那个阶段还差不止一人、没有别的合格成员、这一阶段另有前置没完成）时只写已计入哪个阶段。
 */
const reassignmentTexts: Readonly<Record<Reassignment | 'none', string>> = {
  reapprove: '{v0} 的批准已计入「{v1}」：{v0} 再批准一次即改计入这一阶段',
  another: '{v0} 的批准已计入「{v1}」：「{v1}」另有一名合格成员批准之后，{v0} 再批准一次即改计入这一阶段',
  none: '{v0} 的批准已计入「{v1}」'
};
/** 不合格原因的说明文案（中文原文）。 */
const ineligibleTexts: Readonly<Record<ReviewIneligible, string>> = {
  author: '不能审核自己的变更请求',
  owner: '你是这条分支的当前或历任所有者，不能审核它的变更请求',
  'version-author': '你写过这条分支上的版本，不能审核它的变更请求',
  'not-assigned': '你不在任何审批阶段的审核人名单里',
  'manual-value': '你在当前合并预览上手动填写过取值，不能批准它'
};
/**
 * 有审核权但不合格时的说明（ADMIN-US-242，C08「对不合格者写明原因」）：作者与不在名单内的人批准与退回修改都不出现，在当前合并预览上
 * 手动填写过取值的人只有退回修改（ADMIN-US-263 AC#7），写明为什么。
 */
function ineligibleNote(reason: ReviewIneligible): HTMLElement {
  const node = element('p', ineligibleTexts[reason], 'rounded-box bg-base-200 px-3 py-2 text-sm text-base-content/70');
  node.setAttribute('role', 'note');
  node.dataset['testid'] = 'pr-review-ineligible';
  node.dataset['reason'] = reason;
  return node;
}
