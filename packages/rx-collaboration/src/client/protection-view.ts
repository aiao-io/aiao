/**
 * 「主干保护」页（侧栏「设置」组，`/protection`，ADMIN-US-243）：三档主干保护单选（无需审核、需要审核、多级审批），多级审批时
 * 配置审批阶段；保存前确认原档与新档和受影响的进行中变更请求数，离线时只读显示上次读到的配置。
 *
 * @remarks
 * 页面按分区组织（{@link settingsSections} 登记表）：本故事登记「主干保护」分区，之后的分区（ADMIN-US-264 的开关、ADMIN-US-248 的
 * 用量与配额）按同一张表登记，没有登记的分区不渲染空壳。页面本身由路由的门把关（ADMIN-US-242），分区里不另写权限判断。
 *
 * 档位由阶段配置推导（`protection.ts` 的 `protectionOf()`）；单选是用户的选择，编辑期间不随表单内容跳动，保存时再按推导结果确认。
 * 草稿跟着控制器存放并记下它所基于的策略修订号：别人先保存之后，没保存的输入不被冲掉，页面提示配置已变化并给出「载入最新」，
 * 按旧修订号保存由服务端以 `stale` 拒绝。有未保存的改动时挂离开提示（`unsaved-input.ts`）。
 */
import { stageCoverage, type StageCoverage } from '../approval.js';
import { protectionLevelWords } from '../glossary.js';
import { invitationsEnabled } from '../invitations-switch.js';
import { CollaborationError, demand, type Member, type Policy, type Stage, type WorkspaceSummary } from '../model.js';
import { protectionOf, stagesFor, type ProtectionLevel } from '../protection.js';
import { canonical } from '../records.js';
import type { SpaceFeatureKey } from '../space-features.js';
import type { CollaborationController } from './controller.js';
import {
  alert,
  badge,
  button,
  checkbox,
  checkControl,
  element,
  input,
  modal,
  modalActions,
  section,
  showToned,
  toned,
  userElement,
  withUserContent,
  type CheckControl,
  type Perform
} from './elements.js';
import { dateTime, shortId } from './format.js';
import type { IconName } from './icons.js';
import { workbenchPath } from './space-directory.js';
import type { CachedProtection } from './task-ledger.js';
import { tx } from './translate.js';
import { UnsavedInput } from './unsaved-input.js';

/** 三档的档名（中文原文，经词条表翻译）：取自术语表，中英文各只有这三个（契约 C12）。 */
export const protectionLevelNames: Readonly<Record<ProtectionLevel, string>> = Object.freeze({
  none: protectionLevelWords.none.zh,
  review: protectionLevelWords.review.zh,
  staged: protectionLevelWords.stages.zh
});

/**
 * 三档各一句说明（中文原文，经词条表翻译）：修改怎样进入主干、由谁合并，三档都写明仍要通过检查、解决冲突并处理退回修改。
 * 「无需审核」一句随 ADMIN-US-262（一键合并与请求合并）改写一次，档名不变。
 */
export const protectionLevelDescriptions: Readonly<Record<ProtectionLevel, string>> = Object.freeze({
  none: '不需要审核。修改推送到分支并发起变更请求后，由有合并权的成员直接合并到主干；仍要通过检查、解决冲突并处理退回修改',
  review:
    '修改先推送到分支并送审，至少一名不是作者的审核者批准后，由有合并权的成员合并；仍要通过检查、解决冲突并处理退回修改',
  staged:
    '按阶段审核：可以设置阶段名、所需人数、指定审核人与先后，全部阶段满足后由有合并权的成员合并；仍要通过检查、解决冲突并处理退回修改'
});

/** 「主干保护」页的选项。 */
export interface ProtectionViewOptions {
  /** 应用内跳转：合格审核者不足时的出路（去「邀请成员」、到「成员与权限」）经它导航 */
  readonly navigate: (path: string) => void;
}

/** 单选组从左到右的三档。 */
const levels: readonly ProtectionLevel[] = ['none', 'review', 'staged'];
/** 服务端的上限（`server/input.ts` 与 `policy` 命令）：至多 20 个阶段，每阶段 1～100 人。 */
const maxStages = 20;
const maxMinimum = 100;
/** 离线时三档与保存保留、停用的原因。 */
const offlineReason = '离线时不能修改主干保护，联网后可用';

/** 一个分区的渲染入口拿到的东西：控制器、执行入口、页面选项，以及分区自己的整块重绘（可指定重绘后把焦点给谁）。 */
interface SectionHost {
  readonly controller: CollaborationController;
  readonly perform: Perform;
  readonly options: ProtectionViewOptions;
  readonly redraw: (focus?: string | null) => void;
}
/** 分区登记表的一行：分区键、标题、说明、功能权限表里的功能键（ADMIN-US-242）与渲染函数。 */
interface SettingsSection {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly icon: IconName;
  readonly feature: SpaceFeatureKey;
  readonly render: (host: SectionHost) => HTMLElement[];
}

/**
 * 「主干保护」页。
 *
 * @param controller - 协作控制器（策略与成员取自它的快照；离线时读此设备上次在线读到的主干保护）
 * @param perform - 执行命令并处理失败
 * @param options - 页面选项
 * @returns 页面内容
 */
export function protectionView(
  controller: CollaborationController,
  perform: Perform,
  options: ProtectionViewOptions
): HTMLElement {
  const page = element('div', '', 'flex flex-col gap-4');
  page.dataset['testid'] = 'protection-page';
  for (const entry of settingsSections) page.append(sectionFrame(entry, controller, perform, options));
  return page;
}

/** 一个分区的外框：标题、说明与内容；内容的结构变化（换档、增删阶段、勾选）只重绘这一块，焦点还给同一个控件。 */
function sectionFrame(
  entry: SettingsSection,
  controller: CollaborationController,
  perform: Perform,
  options: ProtectionViewOptions
): HTMLElement {
  const node = section(entry.title, { icon: entry.icon, description: entry.description });
  node.dataset['testid'] = 'settings-section';
  node.dataset['section'] = entry.key;
  const body = element('div', '', 'space-y-4');
  const redraw = (focus: string | null = focusedKey(body)) => {
    body.replaceChildren(...entry.render({ controller, perform, options, redraw }));
    if (focus !== null) body.querySelector<HTMLElement>(`[data-focus-key="${focus}"]`)?.focus();
  };
  redraw(null);
  node.append(body);
  return node;
}

/** 焦点所在控件的重绘键（`data-focus-key`，由阶段标识、成员标识与固定名组成，不含引号）。 */
function focusedKey(body: HTMLElement): string | null {
  const active = document.activeElement;
  return active && body.contains(active) ? active.getAttribute('data-focus-key') : null;
}

/** 编辑草稿：所属账号与工作台、所基于的修订号与阶段配置、所选的档、多级审批表单里的阶段，以及上一次保存是否因过期被拒。 */
interface ProtectionDraft {
  readonly scope: string;
  readonly base: number;
  readonly baseStages: readonly Stage[];
  readonly baseKeepApprovals: boolean;
  keepApprovals: boolean;
  /** 所基于的阶段配置的规范化 JSON：要保存的配置与它相同即没有改动 */
  readonly original: string;
  level: ProtectionLevel;
  readonly stages: Stage[];
  rejected: boolean;
}
const drafts = new WeakMap<CollaborationController, ProtectionDraft>();

const scopeOf = (controller: CollaborationController) =>
  JSON.stringify([controller.user?.id, controller.workspace?.teamId, controller.workspace?.appId]);
/** 保存时要发出的阶段：多级审批用表单里的阶段，另外两档用规范形态。 */
const savedStages = (draft: ProtectionDraft): Stage[] =>
  draft.level === 'staged' ? draft.stages : stagesFor(draft.level);
const isDirty = (draft: ProtectionDraft) =>
  canonical(savedStages(draft)) !== draft.original || draft.keepApprovals !== draft.baseKeepApprovals;

/** 以当前策略为基准的新草稿：改选多级审批时以当前阶段配置为起点，当前是无需审核则以需要审核的规范阶段为起点。 */
function freshDraft(scope: string, policy: Policy): ProtectionDraft {
  const level = protectionOf(policy.stages);
  return {
    scope,
    base: policy.version,
    baseStages: structuredClone(policy.stages),
    baseKeepApprovals: policy.keepApprovals === true,
    keepApprovals: policy.keepApprovals === true,
    original: canonical(policy.stages),
    level,
    stages: level === 'none' ? stagesFor('review') : structuredClone(policy.stages),
    rejected: false
  };
}

/**
 * 取编辑草稿：换账号或工作台时重建；策略修订前进时，没有改动就换成最新策略，有改动则保留——别人并发保存不会冲掉它，
 * 页面提示配置已变化，保存时仍按它所基于的修订号提交，由服务端判定过期。
 */
function draftOf(controller: CollaborationController, policy: Policy): ProtectionDraft {
  const scope = scopeOf(controller);
  const kept = drafts.get(controller);
  if (kept?.scope === scope && (policy.version <= kept.base || isDirty(kept))) return kept;
  const draft = freshDraft(scope, policy);
  drafts.set(controller, draft);
  return draft;
}

/** 各控制器的离开提示入口：有未保存的改动时浏览器在刷新、关闭或离开站点之前先问一句（`unsaved-input.ts`）。 */
const leaveReports = new WeakMap<CollaborationController, (dirty: boolean) => void>();
function reportUnsaved(controller: CollaborationController, dirty: boolean): void {
  let report = leaveReports.get(controller);
  if (!report) {
    report = new UnsavedInput(window, () => undefined).open();
    leaveReports.set(controller, report);
  }
  report(dirty);
}

/** 主干保护分区一次渲染的上下文。 */
interface Context extends SectionHost {
  readonly data: WorkspaceSummary;
  readonly draft: ProtectionDraft;
  /** 文字输入之后跟着更新的部分（行内错误、合格审核者提示、保存按钮）：打字时不整块重绘，免得打断输入 */
  readonly updaters: (() => void)[];
}
/** 文字输入之后：更新行内错误、提示与保存按钮，并报告有没有未保存的改动。 */
function refresh(ctx: Context): void {
  for (const update of ctx.updaters) update();
  reportUnsaved(ctx.controller, isDirty(ctx.draft));
}

/** 分区登记表：本故事登记「主干保护」。 */
const settingsSections: readonly SettingsSection[] = [
  {
    key: 'protection',
    title: '主干保护',
    description: '决定修改怎样进入主干：三档里选一档；需要更细的规则时选「多级审批」并配置审批阶段',
    icon: 'shield-check',
    feature: 'protection',
    render: protectionContent
  }
];

/** 主干保护分区的内容：在线时编辑，离线时只读。 */
function protectionContent(host: SectionHost): HTMLElement[] {
  const data = host.controller.snapshot;
  if (!host.controller.online || !data) return offlineContent(host.controller);
  const ctx: Context = { ...host, data, draft: draftOf(host.controller, data.policy), updaters: [] };
  const nodes = [
    revisionLine(data.policy.version),
    ...staleNotice(ctx),
    levelGroup(ctx.draft.level, {
      choose: level => choose(ctx, level),
      reasonId: null,
      extra: level => (level === 'review' && ctx.draft.level === 'review' ? reviewerHint(ctx) : [])
    }),
    ...stageEditor(ctx),
    keepApprovalsToggle(
      ctx.draft.keepApprovals,
      ctx.draft.level === 'none' ?
        null
      : checked => {
          ctx.draft.keepApprovals = checked;
          refresh(ctx);
        },
      ctx.draft.level === 'none' ? '无需审核时不保留批准' : undefined
    ),
    saveBar(ctx)
  ];
  refresh(ctx);
  return nodes;
}

/** 主干保护的修订号（界面称「修订」，不称「版本」）。 */
function revisionLine(version: number): HTMLElement {
  const line = element('p', tx('修订 {v0}', { v0: version }), 'text-sm text-base-content/70', true);
  line.dataset['testid'] = 'protection-revision';
  return line;
}

/** 草稿所基于的修订已不是最新：提示并给出「载入最新」；没保存的输入仍在，按旧修订号保存会被拒绝。 */
function staleNotice(ctx: Context): HTMLElement[] {
  const current = ctx.data.policy.version;
  if (current <= ctx.draft.base) return [];
  const text = tx(
    ctx.draft.rejected ?
      '保存被拒：主干保护已在别处被修改（现为修订 {v0}）。你没保存的修改还在，载入最新后可以在其上重新修改'
    : '主干保护已在别处被修改（现为修订 {v0}）。你没保存的修改还在，但直接保存会被拒绝；载入最新后可以在其上重新修改',
    { v0: current }
  );
  const body = element('div', '', 'flex flex-wrap items-center gap-3');
  const reload = button(
    '载入最新',
    () => {
      drafts.delete(ctx.controller);
      ctx.redraw(`level-${protectionOf(ctx.data.policy.stages)}`);
    },
    false,
    { tone: 'ghost', size: 'xs', icon: 'refresh-cw' }
  );
  reload.dataset['testid'] = 'settings-reload';
  body.append(element('p', text, 'min-w-0 flex-1', true), reload);
  const notice = alert(body, 'warning');
  notice.dataset['testid'] = 'settings-stale';
  return [notice];
}

/** 主干前进时保留批准的设置。切换时与审批阶段一起进入草稿。 */
function keepApprovalsToggle(
  checked: boolean,
  change: ((checked: boolean) => void) | null,
  disabledReason?: string
): HTMLElement {
  const input = checkControl(checked, 'switch');
  input.disabled = change === null;
  input.setAttribute('aria-label', tx('主干前进但没有冲突时保留已有批准'));
  input.dataset['testid'] = 'keep-approvals-toggle';
  input.dataset['focusKey'] = 'keep-approvals';
  const help = element(
    'p',
    disabledReason ?? '主干前进后，修改与冲突选择均相同时可沿用批准。审核时看到的主干可能与合并时不同',
    'text-sm text-base-content/70'
  );
  help.id = 'keep-approvals-help';
  input.setAttribute('aria-describedby', help.id);
  if (change) input.addEventListener('change', () => change(input.checked));
  const label = element('label', '', 'flex items-center gap-2 text-sm font-semibold');
  label.append(input, element('span', '主干前进但没有冲突时保留已有批准'));
  const section = element('div', '', 'space-y-2');
  section.append(label, help);
  return section;
}

/** 三档单选的交互：在线时选中即换档；离线时 `choose` 为 null，单选保留焦点、读出原因、不能改选。 */
interface LevelGroupOptions {
  readonly choose: ((level: ProtectionLevel) => void) | null;
  /** 只读时读屏读出的原因节点 */
  readonly reasonId: string | null;
  /** 某一档下方附加的内容（「需要审核」一档下的合格审核者提示） */
  readonly extra: (level: ProtectionLevel) => HTMLElement[];
}

/** 三档单选组。 */
function levelGroup(selected: ProtectionLevel, options: LevelGroupOptions): HTMLElement {
  const group = element('div', '', 'grid gap-3 lg:grid-cols-3');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', tx('主干保护'));
  group.dataset['testid'] = 'protection-level';
  for (const level of levels) group.append(levelOption(level, level === selected, options));
  if (options.choose) return group;
  // 只读：点击或方向键换选之后立即改回原来的那一档（不靠取消点击：各实现取消之后不一定还原单选组）
  const restore = () => {
    for (const radio of group.querySelectorAll<HTMLInputElement>('input[type="radio"]'))
      radio.checked = radio.value === selected;
  };
  group.addEventListener('click', restore);
  group.addEventListener('change', restore);
  return group;
}

/** 一档：单选、档名与一句说明，以及附加内容。 */
function levelOption(level: ProtectionLevel, checked: boolean, options: LevelGroupOptions): HTMLElement {
  const box = element(
    'div',
    '',
    `space-y-2 rounded-box border p-3 ${checked ? 'border-primary bg-primary/5' : 'border-base-300'}`
  );
  box.dataset['testid'] = 'protection-level-option';
  box.dataset['level'] = level;
  const description = element('p', protectionLevelDescriptions[level], 'text-sm text-base-content/70');
  description.id = `protection-level-${level}-description`;
  const radio = element('input', '', 'radio radio-sm radio-primary');
  radio.type = 'radio';
  radio.name = 'protection-level';
  radio.value = level;
  radio.checked = checked;
  radio.dataset['focusKey'] = `level-${level}`;
  radio.setAttribute('aria-describedby', [description.id, options.reasonId].filter(Boolean).join(' '));
  const pick = options.choose;
  if (pick) radio.addEventListener('change', () => pick(level));
  else radio.setAttribute('aria-disabled', 'true');
  const label = element('label', '', 'flex cursor-pointer items-center gap-2 text-sm font-semibold');
  label.append(radio, element('span', protectionLevelNames[level]));
  box.append(label, description, ...options.extra(level));
  return box;
}

/** 换档：只改草稿里的选择，整块重绘（多级审批时展开阶段配置）。 */
function choose(ctx: Context, level: ProtectionLevel): void {
  ctx.draft.level = level;
  if (level === 'none') ctx.draft.keepApprovals = false;
  ctx.redraw(`level-${level}`);
}

/** 合格审核者人数相对所需人数：少于是 `shortfall`，恰好等于是 `self-review`（这几人自己发起的变更请求凑不齐人数）。 */
type Severity = 'shortfall' | 'self-review';
function severityOf(eligible: number, minimum: number): Severity | null {
  if (eligible < minimum) return 'shortfall';
  return eligible === minimum ? 'self-review' : null;
}
/** 一个阶段的合格审核者：有效、持有审核权、在名单内（名单为空则不限名单）。 */
const eligibleReviewers = (members: readonly Member[], stage: Stage) =>
  members.filter(
    member =>
      member.active &&
      member.permissions.includes('review') &&
      (!stage.reviewers.length || stage.reviewers.includes(member.id))
  );
const validMinimum = (minimum: number) => Number.isInteger(minimum) && minimum >= 1 && minimum <= maxMinimum;
/**
 * 全部阶段放在一起、一人只计一个阶段时的严重程度（ADMIN-US-263，`approval.ts` 的 `stageCoverage()`，与批准归入共用资格判定）：凑不齐是
 * `shortfall`；凑得齐但有关键成员——他自己发起的变更请求凑不齐全部阶段——是 `self-review`。
 */
function coverageSeverity(coverage: StageCoverage): Severity | null {
  if (coverage.matched < coverage.seats) return 'shortfall';
  return coverage.critical.length ? 'self-review' : null;
}
/** 按成员列表的口径算全部阶段的匹配（{@link coverageSeverity}）。 */
const coverageOf = (members: readonly Member[], stages: readonly Stage[]) =>
  stageCoverage(stages, Object.fromEntries(members.map(member => [member.id, member])));
/** 成员的邮箱（关键成员都取自成员列表）。 */
const emailsOf = (members: readonly Member[], ids: readonly string[]) =>
  ids.map(id => members.find(member => member.id === id)!.email).join(tx('、'));

/**
 * 「需要审核」一档下方的提示（AC#11）：能批准的人不够或恰好 1 人时写明，并给出出路；提示不拦保存。按同一份一人只计一个阶段的匹配判断
 * （ADMIN-US-263）：这一档只有一个需 1 人的阶段，关键成员就是唯一的合格审核者。
 */
function reviewerHint(ctx: Context): HTMLElement[] {
  const members = ctx.data.members;
  const coverage = coverageOf(members, stagesFor('review'));
  const severity = coverageSeverity(coverage);
  if (!severity) return [];
  const text =
    severity === 'shortfall' ?
      element('p', '没有成员能批准变更请求：这一档下变更请求都得不到批准')
    : withUserContent(
        '能批准变更请求的只有 {v0} 1 人，{v0} 自己发起的变更请求在这一档下没有人能批准',
        { v0: emailsOf(members, coverage.critical) },
        'v0'
      );
  return [shortfallNotice(ctx, 'protection-reviewer-hint', severity, text)];
}

/** 合格审核者不足的警告与出路：去「邀请成员」邀请（不用邀请的部署没有这一项）、到「成员与权限」调整角色、改为无需审核。 */
function shortfallNotice(ctx: Context, testid: string, severity: Severity, content: HTMLElement): HTMLElement {
  const body = element('div', '', 'space-y-2');
  const outlets = element('div', '', 'flex flex-wrap gap-2');
  outlets.append(
    ...(invitationsEnabled() ?
      [
        outlet('去「邀请成员」邀请审核者、合并者或管理员', 'invite', () =>
          ctx.options.navigate(workbenchPath('invite'))
        )
      ]
    : []),
    outlet('到「成员与权限」调整角色', 'members', () => ctx.options.navigate(workbenchPath('members')))
  );
  if (ctx.draft.level !== 'none') outlets.append(outlet('改为无需审核', 'none', () => choose(ctx, 'none')));
  body.append(content, outlets);
  const notice = alert(body, 'warning');
  notice.dataset['testid'] = testid;
  notice.dataset['severity'] = severity;
  return notice;
}
function outlet(text: string, kind: string, action: () => void): HTMLButtonElement {
  const node = button(text, action, false, { tone: 'ghost', size: 'xs' });
  node.dataset['testid'] = 'protection-outlet';
  node.dataset['outlet'] = kind;
  return node;
}

/** 多级审批的阶段配置：阶段卡片与「添加审批阶段」。 */
function stageEditor(ctx: Context): HTMLElement[] {
  if (ctx.draft.level !== 'staged') return [];
  const list = element('ol', '', 'space-y-3');
  ctx.draft.stages.forEach((stage, index) => list.append(stageCard(ctx, stage, index)));
  const full = ctx.draft.stages.length >= maxStages;
  const add = button('添加审批阶段', () => (full ? undefined : addStage(ctx)), false, { icon: 'plus' });
  add.dataset['testid'] = 'stage-add';
  add.dataset['focusKey'] = 'stage-add';
  const coverage = coverageSlot(ctx);
  return full ? [list, coverage, add, inert(add, '至多 20 个审批阶段')] : [list, coverage, add];
}
/** 阶段列表下方的全部阶段警告（{@link coverageWarning}）：人数与名单改动时跟着更新。 */
function coverageSlot(ctx: Context): HTMLElement {
  const slot = element('div');
  ctx.updaters.push(() => slot.replaceChildren(...coverageWarning(ctx)));
  return slot;
}
/**
 * 全部阶段放在一起的合格审核者警告（ADMIN-US-263，`protection-coverage`）：各阶段单看都够，一人只计一个阶段时凑不齐（`shortfall`，写明共需
 * 与至多凑得出的人次），或刚好够（`self-review`，写明关键成员）。有阶段单看就凑不齐、所需人数不合规时只看阶段卡片上的警告与行内错误。
 * 刚好够时只写还没有阶段卡片写到的关键成员：写明恰好够的卡片说的是它自己的合格审核者，关键成员都在这些卡片的合格审核者里时不再重复；
 * 有关键成员不在其中（例如会签 1 人含甲乙、复核只指定乙时的甲）就写出他们。警告不拦保存。
 */
function coverageWarning(ctx: Context): HTMLElement[] {
  const { stages } = ctx.draft;
  const members = ctx.data.members;
  if (!stages.every(stage => validMinimum(stage.minimum))) return [];
  const alone = stages.map(stage => severityOf(eligibleReviewers(members, stage).length, stage.minimum));
  if (alone.includes('shortfall')) return [];
  const coverage = coverageOf(members, stages);
  const severity = coverageSeverity(coverage);
  const covered = new Set(
    stages
      .filter((_, index) => alone[index] === 'self-review')
      .flatMap(stage => eligibleReviewers(members, stage).map(member => member.id))
  );
  const named = coverage.critical.filter(id => !covered.has(id));
  if (!severity || (severity === 'self-review' && !named.length)) return [];
  const text =
    severity === 'shortfall' ?
      element(
        'p',
        tx(
          '一人只计一个阶段时合格审核者凑不齐全部审批阶段：共需 {v0} 人次，至多凑得出 {v1} 人次，变更请求得不到全部阶段的批准，仍可以保存',
          { v0: coverage.seats, v1: coverage.matched }
        ),
        '',
        true
      )
    : withUserContent(
        '一人只计一个阶段时合格审核者刚好够：{v0} 自己发起的变更请求凑不齐全部审批阶段（不能审核自己的变更请求）',
        { v0: emailsOf(members, named) },
        'v0'
      );
  return [shortfallNotice(ctx, 'protection-coverage', severity, text)];
}

/** 停用但保留焦点：原因写在控件旁边，读屏经 `aria-describedby` 读出；点击由调用方拦下。 */
let reasonSerial = 0;
function inert(node: HTMLElement, reason: string): HTMLElement {
  const note = element('p', reason, 'text-xs text-base-content/70');
  note.id = `protection-reason-${++reasonSerial}`;
  note.dataset['testid'] = 'protection-reason';
  node.setAttribute('aria-disabled', 'true');
  node.setAttribute('aria-describedby', note.id);
  node.classList.add('btn-disabled', 'pointer-events-auto');
  return note;
}

function addStage(ctx: Context): void {
  const stage: Stage = { id: crypto.randomUUID(), name: tx('新阶段'), minimum: 1, reviewers: [], after: [] };
  ctx.draft.stages.push(stage);
  ctx.redraw(`${stage.id}-name`);
}
function removeStage(ctx: Context, index: number): void {
  const [removed] = ctx.draft.stages.splice(index, 1);
  for (const stage of ctx.draft.stages) stage.after = stage.after.filter(id => id !== removed.id);
  ctx.redraw('stage-add');
}

/** 一个阶段卡片：阶段名、所需人数、删除；是否等待前面的阶段；指定审核人；合格审核者不足的警告。 */
function stageCard(ctx: Context, stage: Stage, index: number): HTMLLIElement {
  const card = element('li', '', 'space-y-3 rounded-box border border-base-300 bg-base-200/40 p-3');
  card.dataset['testid'] = 'stage-card';
  card.dataset['stageId'] = stage.id;
  const fields = element('div', '', 'grid items-start gap-3 sm:grid-cols-[auto_minmax(0,1fr)_9rem_auto]');
  fields.append(
    badge(tx('第 {v0} 阶段', { v0: index + 1 }), 'neutral', true),
    textField(ctx, {
      key: `${stage.id}-name`,
      label: '阶段名称',
      value: stage.name,
      problem: () => (stage.name.trim() ? null : '阶段名不能为空'),
      write: value => {
        stage.name = value;
      }
    }),
    textField(ctx, {
      key: `${stage.id}-minimum`,
      label: '所需人数',
      value: String(stage.minimum),
      type: 'number',
      problem: () => (validMinimum(stage.minimum) ? null : '人数须为 1～100 的整数'),
      write: value => {
        stage.minimum = Number(value);
      }
    }),
    removeButton(ctx, stage, index)
  );
  card.append(fields, ...stageOrder(ctx, stage, index), reviewerField(ctx, stage), shortfallSlot(ctx, stage));
  return card;
}

/** 阶段卡片里的一个文字输入：边打边更新行内错误、提示与保存按钮，不整块重绘。 */
interface TextField {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  readonly type?: 'text' | 'number';
  readonly problem: () => string | null;
  readonly write: (value: string) => void;
}
function textField(ctx: Context, field: TextField): HTMLElement {
  const { wrapper, control } = input(field.label, field.value, field.type ?? 'text');
  // 取值在草稿里，不交给面板的表单草稿（同名的多个阶段会互相覆盖）
  delete control.dataset['formKey'];
  control.dataset['focusKey'] = field.key;
  if (field.type === 'number') Object.assign(control, { min: '1', max: String(maxMinimum), step: '1' });
  const error = toned('p', '', 'error', 'text-xs');
  error.id = `protection-error-${field.key}`;
  error.dataset['testid'] = 'stage-field-error';
  wrapper.append(error);
  control.addEventListener('input', () => {
    field.write(control.value);
    refresh(ctx);
  });
  ctx.updaters.push(() => {
    const problem = field.problem();
    showToned(error, 'error', problem ? tx(problem) : '');
    error.hidden = !problem;
    control.setAttribute('aria-invalid', String(!!problem));
    control.setAttribute('aria-describedby', error.id);
  });
  return wrapper;
}

/** 删除阶段：多级审批至少留一个阶段，最后一个的删除保留焦点并写明原因。 */
function removeButton(ctx: Context, stage: Stage, index: number): HTMLElement {
  const last = ctx.draft.stages.length === 1;
  const remove = button('删除阶段', () => (last ? undefined : removeStage(ctx, index)), false, {
    tone: 'ghost',
    icon: 'trash-2'
  });
  remove.dataset['testid'] = 'stage-remove';
  remove.dataset['focusKey'] = `${stage.id}-remove`;
  if (!last) return remove;
  const wrapper = element('div', '', 'space-y-1');
  wrapper.append(remove, inert(remove, '多级审批至少要有一个审批阶段；不需要审核时选「无需审核」'));
  return wrapper;
}

/** 两组标识是否同一个集合。 */
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && b.every(id => a.includes(id));
/** 一组阶段标识对应的阶段名。 */
const stageNames = (stages: readonly Stage[], ids: readonly string[]) =>
  ids.map(id => stages.find(stage => stage.id === id)?.name ?? shortId(id)).join(tx('、'));

/**
 * 是否等待前面的阶段：勾选即把前置设为排在它前面的全部阶段。经命令写入的部分前置（只等其中几个阶段）原样显示为阶段名清单，
 * 用户没有动这一项时保存不改写它。第一个阶段前面没有阶段，没有这一项。
 */
function stageOrder(ctx: Context, stage: Stage, index: number): HTMLElement[] {
  if (index === 0) return [];
  const previous = ctx.draft.stages.slice(0, index).map(item => item.id);
  const waitsAll = sameIds(stage.after, previous);
  const toggle = checkbox('等待前面所有阶段', waitsAll, true);
  delete toggle.control.dataset['formKey'];
  toggle.control.dataset['focusKey'] = `${stage.id}-after`;
  toggle.control.addEventListener('change', () => {
    stage.after = toggle.control.checked ? previous : [];
    ctx.redraw();
  });
  if (!stage.after.length || waitsAll) return [toggle.wrapper];
  return [
    toggle.wrapper,
    withUserContent(
      '只等待这些阶段：{v0}',
      { v0: stageNames(ctx.draft.stages, stage.after) },
      'v0',
      'block text-xs text-base-content/70'
    )
  ];
}

/**
 * 指定审核人：按成员名单与阶段里已有的名单逐个渲染。没有审核权的成员不可勾选并标注；名单里已有、现在没有审核权的成员与已离开的成员
 * 单独标出，要求移除（或恢复前者的审核权）之后才能保存。
 */
function reviewerField(ctx: Context, stage: Stage): HTMLElement {
  const field = element('fieldset', '', 'space-y-1.5');
  field.append(element('legend', '指定审核人（不选即所有有审核权的成员）', 'mb-1 text-sm font-medium'));
  const choices = element('div', '', 'flex flex-wrap gap-x-4 gap-y-2');
  for (const member of ctx.data.members) choices.append(memberChoice(ctx, stage, member));
  const listed = new Set(ctx.data.members.map(member => member.id));
  for (const id of stage.reviewers.filter(item => !listed.has(item))) choices.append(leftChoice(ctx, stage, id));
  field.append(choices);
  return field;
}
function reviewerBox(ctx: Context, stage: Stage, id: string, checked: boolean): CheckControl {
  const control = checkControl(checked);
  control.dataset['testid'] = 'stage-reviewer';
  control.dataset['memberId'] = id;
  control.dataset['focusKey'] = `${stage.id}-reviewer-${id}`;
  control.addEventListener('change', () => {
    stage.reviewers = control.checked ? [...stage.reviewers, id] : stage.reviewers.filter(item => item !== id);
    ctx.redraw();
  });
  return control;
}
function memberChoice(ctx: Context, stage: Stage, member: Member): HTMLElement {
  const canReview = member.permissions.includes('review');
  const checked = stage.reviewers.includes(member.id);
  const choice = element('label', '', 'flex cursor-pointer items-center gap-2 text-sm');
  const control = reviewerBox(ctx, stage, member.id, checked);
  control.disabled = !canReview && !checked;
  choice.append(control, userElement('span', member.email, 'break-all'));
  const note =
    canReview ? null
    : checked ? toned('span', tx('（已没有审核权：移除他或恢复他的审核权后才能保存）'), 'error', 'text-xs')
    : element('span', '（没有审核权）', 'text-xs text-base-content/70');
  // ui-sdk 的复选框不从外面的 label 取名称：标注写进名称，读屏随复选框一起读出
  control.setAttribute('aria-label', `${member.email}${note?.textContent ?? ''}`);
  if (!note) return choice;
  control.dataset['ineligible'] = 'no-review';
  choice.append(note);
  return choice;
}
function leftChoice(ctx: Context, stage: Stage, id: string): HTMLElement {
  const choice = element('label', '', 'flex cursor-pointer items-center gap-2 text-sm');
  const control = reviewerBox(ctx, stage, id, true);
  control.setAttribute('aria-label', tx('已离开的成员 {v0}', { v0: shortId(id) }));
  control.dataset['ineligible'] = 'left';
  choice.append(
    control,
    element('span', tx('已离开的成员 {v0}', { v0: shortId(id) }), 'break-all', true),
    toned('span', tx('（移除后才能保存）'), 'error', 'text-xs')
  );
  return choice;
}

/** 阶段卡片上的合格审核者警告：人数改动时跟着更新；所需人数不合规时只显示行内错误。 */
function shortfallSlot(ctx: Context, stage: Stage): HTMLElement {
  const slot = element('div');
  ctx.updaters.push(() => slot.replaceChildren(...stageShortfall(ctx, stage)));
  return slot;
}
function stageShortfall(ctx: Context, stage: Stage): HTMLElement[] {
  if (!validMinimum(stage.minimum)) return [];
  const eligible = eligibleReviewers(ctx.data.members, stage).length;
  const severity = severityOf(eligible, stage.minimum);
  if (!severity) return [];
  const text =
    severity === 'shortfall' ?
      tx('合格审核者 {v0} 人，少于所需的 {v1} 人：这一阶段凑不齐批准，仍可以保存', { v0: eligible, v1: stage.minimum })
    : tx('合格审核者恰好 {v0} 人：他们自己发起的变更请求在这一阶段凑不齐人数（不能审核自己的变更请求）', {
        v0: eligible
      });
  return [shortfallNotice(ctx, 'stage-shortfall', severity, element('p', text, '', true))];
}

/** 一个阶段里不允许保存的问题（逐项指出）：阶段名为空、人数不合规、指定审核人里有没有审核权或已离开的成员。 */
function stageProblems(ctx: Context, stage: Stage): string[] {
  const reviewers = new Set(
    ctx.data.members.filter(member => member.permissions.includes('review')).map(member => member.id)
  );
  return [
    ...(stage.name.trim() ? [] : ['阶段名不能为空']),
    ...(validMinimum(stage.minimum) ? [] : ['人数须为 1～100 的整数']),
    ...(stage.reviewers.every(id => reviewers.has(id)) ?
      []
    : ['指定审核人里有已没有审核权或已离开的成员：移除他们或恢复审核权后才能保存'])
  ];
}
/** 保存不可用的原因：没有改动，或配置里的第一个问题；可以保存时为 null。 */
function saveReason(ctx: Context): string | null {
  if (!isDirty(ctx.draft)) return '没有改动';
  if (ctx.draft.level !== 'staged') return null;
  return ctx.draft.stages.flatMap(stage => stageProblems(ctx, stage))[0] ?? null;
}

/** 保存按钮：不可用时保留焦点并写明原因；可用时先确认影响再保存。 */
function saveBar(ctx: Context): HTMLElement {
  const bar = element('div', '', 'flex flex-wrap items-center gap-3');
  const reason = element('p', '', 'text-xs text-base-content/70');
  reason.id = 'protection-save-reason';
  reason.dataset['testid'] = 'protection-reason';
  const save = button('保存', () => (saveReason(ctx) ? undefined : ctx.perform(() => confirmSave(ctx))), false, {
    tone: 'primary',
    icon: 'check'
  });
  save.dataset['testid'] = 'settings-save';
  save.dataset['focusKey'] = 'save';
  save.setAttribute('aria-describedby', reason.id);
  ctx.updaters.push(() => {
    const blocked = saveReason(ctx);
    reason.textContent = blocked ? tx(blocked) : '';
    reason.hidden = !blocked;
    save.setAttribute('aria-disabled', String(!!blocked));
    save.classList.toggle('btn-disabled', !!blocked);
    save.classList.toggle('pointer-events-auto', !!blocked);
  });
  bar.append(save, reason);
  return bar;
}

/** 点「保存」：先现读进行中的变更请求数（窗口外的会漏，不用团队页里的列表），再打开确认框。 */
async function confirmSave(ctx: Context): Promise<void> {
  const workspace = ctx.controller.workspace;
  demand(workspace, 'locked', '先进入工作台');
  const count = await ctx.controller.reader.openRequests(workspace);
  openConfirm(ctx, count);
}

const levelName = (level: ProtectionLevel) => tx(protectionLevelNames[level]);
/** 确认框里的一条影响，`data-effect` 标明哪一类。 */
function effect(kind: string, content: string | HTMLElement): HTMLLIElement {
  const item = element('li');
  item.dataset['testid'] = 'settings-confirm-effect';
  item.dataset['effect'] = kind;
  item.append(content);
  return item;
}
/** 确认框的影响：原档与新档、与所选不同时保存后显示的档、被替换掉的阶段、受影响的进行中变更请求与通知。 */
function confirmLines(draft: ProtectionDraft, stages: Stage[], count: number): HTMLLIElement[] {
  const from = protectionOf(draft.baseStages);
  const to = protectionOf(stages);
  const lines = [
    effect(
      'level',
      from === to ?
        tx('主干保护仍为「{v0}」，审批阶段的配置会更新', { v0: levelName(to) })
      : tx('主干保护将由「{v0}」改为「{v1}」', { v0: levelName(from), v1: levelName(to) })
    )
  ];
  if (draft.level !== to)
    lines.push(effect('shown-as', tx('这份配置与「{v0}」相同，保存后显示为「{v0}」', { v0: levelName(to) })));
  if (from === 'staged' && to !== 'staged')
    lines.push(
      effect(
        'replaced',
        withUserContent(
          '将被替换掉的阶段：{v0}',
          { v0: draft.baseStages.map(stage => stage.name).join(tx('、')) },
          'v0'
        )
      )
    );
  if (draft.keepApprovals !== draft.baseKeepApprovals)
    lines.push(effect('keep-approvals', tx(draft.keepApprovals ? '保存后开启保留已有批准' : '保存后关闭保留已有批准')));
  const requests = effect(
    'requests',
    count ?
      tx('{v0} 条进行中的变更请求的合并预览与已有批准会过期，之后由分支所有者或有合并权的成员重新生成合并预览', {
        v0: count
      })
    : tx('没有进行中的变更请求受影响')
  );
  requests.dataset['count'] = String(count);
  lines.push(requests, effect('notify', tx('保存后通知工作台的其他成员')));
  return lines;
}

/** 保存前的确认框（`settings-confirm`）：确认才发命令。 */
function openConfirm(ctx: Context, count: number): void {
  const stages = structuredClone(savedStages(ctx.draft));
  const keepApprovals = ctx.draft.keepApprovals;
  const { dialog, box, close } = modal('保存主干保护', { icon: 'shield-check' });
  dialog.dataset['testid'] = 'settings-confirm';
  const list = element('ul', '', 'list-disc space-y-2 ps-5 text-sm');
  list.append(...confirmLines(ctx.draft, stages, count));
  const cancel = button('取消', close, false, { tone: 'ghost' });
  cancel.dataset['testid'] = 'settings-confirm-cancel';
  const submit = button(
    '确认保存',
    () => {
      close();
      return ctx.perform(() => save(ctx, stages, keepApprovals));
    },
    false,
    { tone: 'primary' }
  );
  submit.dataset['testid'] = 'settings-confirm-submit';
  box.append(list, modalActions(cancel, submit));
  dialog.showModal();
}

/**
 * 按草稿所基于的修订号发 `policy` 命令。成功后草稿作废，按（已重读的）新策略重建；别人先保存了（`stale`）时不覆盖：
 * 重读工作台，保留没保存的输入，页面提示保存被拒并给出「载入最新」。其余失败原样抛出，交给执行入口提示。
 */
async function save(ctx: Context, stages: Stage[], keepApprovals: boolean): Promise<void> {
  const level = ctx.draft.level;
  const original = canonical(stages);
  try {
    await ctx.controller.run({
      type: 'policy',
      stages,
      expectedVersion: ctx.draft.base,
      ...(keepApprovals !== ctx.draft.baseKeepApprovals && { keepApprovals })
    });
  } catch (error) {
    if (!(error instanceof CollaborationError) || error.code !== 'stale') throw error;
    ctx.draft.rejected = true;
    await ctx.controller.refresh(true);
    ctx.redraw();
    return;
  }
  if (drafts.get(ctx.controller) === ctx.draft) {
    if (
      ctx.draft.level === level &&
      ctx.draft.keepApprovals === keepApprovals &&
      canonical(savedStages(ctx.draft)) === original
    ) {
      drafts.delete(ctx.controller);
    } else {
      drafts.set(ctx.controller, {
        ...ctx.draft,
        base: ctx.draft.base + 1,
        baseStages: stages,
        baseKeepApprovals: keepApprovals,
        original,
        rejected: false
      });
    }
  }
  ctx.redraw();
}

/** 此设备上次在线读到的主干保护：当前工作台，离线冷启动时取此设备上这个身份进入过的工作台。 */
function cachedPolicy(controller: CollaborationController): CachedProtection | null {
  const user = controller.user;
  const space = controller.workspace ?? controller.rememberedWorkbench();
  if (!user || !space) return null;
  return controller.tasks.ledger.protection({ userId: user.id, teamId: space.teamId, appId: space.appId });
}

/**
 * 离线只读（AC#8）：显示上次读到的档位与各阶段（阶段名、所需人数、指定审核人人数与先后）并标注读取时间；三档与保存保留、
 * 可聚焦并读出离线的原因，不排队任何修改。从未在线读到过时写明联网后才能查看与修改。成员名单不缓存，所以不显示审核人的邮箱。
 */
function offlineContent(controller: CollaborationController): HTMLElement[] {
  const cached = cachedPolicy(controller);
  if (!cached) {
    const note = alert('主干保护需要联网才能查看与修改，联网后自动载入', 'info');
    note.dataset['testid'] = 'protection-offline';
    return [note];
  }
  const level = protectionOf(cached.stages);
  const reason = element('p', offlineReason, 'text-sm text-base-content/70');
  reason.id = 'protection-offline-reason';
  reason.dataset['testid'] = 'protection-offline-reason';
  const readAt = element('p', tx('上次在线读取于 {v0}', { v0: dateTime(cached.readAt) }), 'text-xs', true);
  readAt.dataset['testid'] = 'settings-read-at';
  readAt.dataset['readAt'] = new Date(cached.readAt).toISOString();
  const save = button('保存', () => undefined, false, { tone: 'primary', icon: 'check' });
  save.dataset['testid'] = 'settings-save';
  save.setAttribute('aria-disabled', 'true');
  save.setAttribute('aria-describedby', reason.id);
  save.classList.add('btn-disabled', 'pointer-events-auto');
  return [
    revisionLine(cached.version),
    readAt,
    reason,
    levelGroup(level, { choose: null, reasonId: reason.id, extra: () => [] }),
    ...(level === 'staged' ? [stageSummary(cached.stages)] : []),
    keepApprovalsToggle(cached.keepApprovals === true, null, offlineReason),
    save
  ];
}

/** 离线时的阶段清单（只读）。 */
function stageSummary(stages: readonly Stage[]): HTMLElement {
  const list = element('ol', '', 'space-y-2');
  stages.forEach((stage, index) => {
    const item = element('li', '', 'space-y-1 rounded-box border border-base-300 px-3 py-2 text-sm');
    item.dataset['testid'] = 'stage-card';
    item.dataset['stageId'] = stage.id;
    const facts = [
      tx('所需人数 {v0}', { v0: stage.minimum }),
      stage.reviewers.length ? tx('指定审核人 {v0} 人', { v0: stage.reviewers.length }) : tx('不限审核人'),
      orderText(stages, stage, index)
    ];
    item.append(
      withUserContent('第 {v0} 阶段：{v1}', { v0: index + 1, v1: stage.name }, 'v1', 'block font-medium'),
      element('span', facts.join(' · '), 'block text-xs text-base-content/70', true)
    );
    list.append(item);
  });
  return list;
}
function orderText(stages: readonly Stage[], stage: Stage, index: number): string {
  if (!stage.after.length) return tx('不等待其他阶段');
  const previous = stages.slice(0, index).map(item => item.id);
  if (sameIds(stage.after, previous)) return tx('等待前面所有阶段');
  return tx('只等待这些阶段：{v0}', { v0: stageNames(stages, stage.after) });
}
