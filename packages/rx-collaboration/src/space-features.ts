/**
 * 功能权限表（ADMIN-US-242，契约 C08「功能权限表」、C12「一个工作台」）：工作台里每个入口一行，「功能 → 工作台级所需权限 →
 * 对象级条件 → 无权时的呈现 → 对应的服务端命令」。侧栏、路由的门、顶栏同步按钮与分支菜单、页面内入口四层都只经这里判定。
 *
 * @remarks
 * 放在 `src/` 而不是 `client/`：服务端的契约矩阵（`server/space-features.contract.spec.ts`）同时引它与引擎，逐项比对
 * 「判定为可用」与「命令不以 forbidden 拒绝」。表里没有「适用空间」一列（C12），判定函数的入参只有授权状态与权限集合，
 * 不接角色名，也不接空间类型与空间状态；自定义权限组合与五个角色预设走同一条路径。
 *
 * 两列分工：{@link SpaceFeature.requires}（工作台级权限）是判定纯函数的全部依据，由契约矩阵验收；
 * {@link SpaceFeature.objects}（对象级条件：是不是分支所有者、作者、讨论发起者、阶段的审核人等）不进纯函数，由入口所在的页面在
 * 纯函数判为可用之后叠加判断，矩阵用夹具满足它们。
 *
 * 之后的故事新增入口时在 {@link spaceFeatures} 里加行、在契约矩阵里加命令的探针、在绕过界面的用例里加命令；
 * 不加行时入口没有功能键可用（键是这张表的联合类型），源码扫描也会拦下直接判定权限的写法（`space-features.spec.ts`）。
 */
import type { EntityType } from '@aiao/rx';
import { validateChannelEntities } from './channel-entities.js';
import { invitationsEnabled } from './invitations-switch.js';
import { permissions, type EngineCommand, type MemberAction, type Permission } from './model.js';
import { roleIds, rolePresets, type Role, type RoleId } from './roles.js';

/** 功能键：表里的每一行。 */
export type SpaceFeatureKey =
  | 'browse'
  | 'browse-changes'
  | 'write'
  | 'create-branch'
  | 'push'
  | 'create-change-request'
  | 'update-branch'
  | 'rename-branch'
  | 'archive-branch'
  | 'restore-branch'
  | 'delete-branch'
  | 'transfer-branch'
  | 'answer-transfer'
  | 'cancel-transfer'
  | 'merge-to-main'
  | 'refresh-preview'
  | 'manage-change-request'
  | 'restore-version'
  | 'comment'
  | 'mark-required'
  | 'resolve-thread'
  | 'review'
  | 'dismiss-blocker'
  | 'merge'
  | 'approve-and-merge'
  | 'auto-merge'
  | 'members'
  | 'invite'
  | 'invitations'
  | 'protection'
  | 'leave-workbench'
  | 'usage'
  | 'orders-browse'
  | 'orders-write'
  | 'orders-customer-email'
  | 'orders-delete-cancelled';

/**
 * 对应的服务端动作：命令入口的命令类型，或成员与邀请动作（ADMIN-US-290 阶段 M 起由浏览器直接调用平台的 `rx_team_*` RPC，规则在平台的
 * 事务里裁决）。
 */
export type SpaceCommand = EngineCommand['type'] | MemberAction;

/** 入口所在的层：侧栏菜单、路由的门、顶栏同步按钮与分支菜单、页面内入口。 */
export type SpaceLayer = 'menu' | 'route' | 'header' | 'page';

/**
 * 对象级条件的代号（不进判定纯函数；页面在纯函数判为可用之后叠加判断，契约矩阵用夹具满足）：
 *
 * - `branch-owner`：是分支所有者
 * - `author-unless-merge`：只有编辑权、没有合并权时须是来源分支的当前所有者（ADMIN-US-254 引入移交后由作者改为当前所有者；代号沿用）
 * - `owner-unless-manage`：只有编辑权、没有成员管理权时须是分支的当前所有者（ADMIN-US-254 的发起移交）
 * - `transfer-recipient`：是这条待接收移交的接收方（ADMIN-US-254 的接收与拒绝）
 * - `transfer-party-unless-manage`：没有成员管理权时须是这条移交的发起人或分支的当前所有者（ADMIN-US-254 的撤回）
 * - `comment-author`：编辑评论时须是评论的作者
 * - `initiator-unless-moderator`：没有审核权与合并权时须是讨论的发起者
 * - `not-author`：不是变更请求的作者（不能审核自己的变更请求）
 * - `stage-reviewer`：在该审批阶段的审核人范围内
 * - `preview-stale`：只凭审核权刷新合并预览时（不是有编辑权的作者，也没有合并权），预览须已待刷新，且不带冲突选择（ADMIN-US-262）
 * - `protection-none`：主干保护为无需审核，即零个审批阶段（`protection.ts` 的 `protectionOf()`）：一键合并到主干只在这一档出现
 *   （ADMIN-US-262 步骤四，C12），服务端按事务内读到的策略裁决
 * - `not-excluded`：不在 C05 修订第 ① 项的排除名单内（按整条分支上未合并的变更请求判定，ADMIN-US-263）：服务端 `dismiss()` 对这条分支上
 *   每一条未合并的变更请求按它的当前预览判定，在任一条的名单上都以 forbidden 拒绝；变更请求页只按这一条判定（同一分支另一条上的第四类
 *   见故事的已知遗留）
 * - `member-subset`：被调整成员的权限是操作者权限的子集，之后仍有六项俱全的有效成员（ADMIN-US-241）
 */
export type SpaceObjectCondition =
  | 'branch-owner'
  | 'author-unless-merge'
  | 'owner-unless-manage'
  | 'transfer-recipient'
  | 'transfer-party-unless-manage'
  | 'comment-author'
  | 'initiator-unless-moderator'
  | 'not-author'
  | 'stage-reviewer'
  | 'preview-stale'
  | 'protection-none'
  | 'not-excluded'
  | 'member-subset';

/**
 * 无权时的呈现：
 *
 * - `workbench`：浏览类的行，见 ADMIN-US-237——非成员与失去查看权由工作台守卫给出「还不是成员」或无权访问页，本表不另设门；
 *   授权未知时照常浏览（AC#4），能否进入工作台由读取接口校验
 * - `hidden`：入口不出现
 * - `disabled`：保留、可聚焦、停用，读屏读出原因（`code` 是原因码，同步按钮的停用原因表沿用它）
 * - `read-only`：实体页的行只读并写明原因（平台按授权快照停用写入口）
 * - `page`：菜单不出现；直达地址时路由的门显示无权访问页并写明需要的角色
 */
export type SpaceDenial =
  | { readonly kind: 'workbench' }
  | { readonly kind: 'hidden' }
  | { readonly kind: 'disabled'; readonly code: 'no-edit' }
  | { readonly kind: 'read-only' }
  | { readonly kind: 'page' };

/** 功能权限表的一行。 */
export interface SpaceFeature {
  readonly key: SpaceFeatureKey;
  /**
   * 工作台级所需权限：几组里任一组全部满足即可（多数行只有一组）。每组都含 `read`：除 read 外的每一项都以同时持有 read 为前提（C08）。
   * 必须与对应命令的授权要求相同，不得更宽（C08），由契约矩阵对 32 种权限组合逐项验收。
   */
  readonly requires: readonly (readonly Permission[])[];
  /** 对象级条件（见 {@link SpaceObjectCondition}） */
  readonly objects: readonly SpaceObjectCondition[];
  /** 无权时的呈现 */
  readonly denied: SpaceDenial;
  /** 对应的服务端命令（绕过界面调用时由服务端以 forbidden 拒绝） */
  readonly commands: readonly SpaceCommand[];
  /** 对应的读取投影里只对持有这项权限的成员返回行的那些（邀请投影） */
  readonly reads: readonly string[];
  /** 入口所在的层 */
  readonly layers: readonly SpaceLayer[];
  /** 入口的标识：侧栏菜单项的标识（`space-…`）与页面、顶栏里入口的 testid */
  readonly entries: readonly string[];
}

/** 判定要用到的授权：从没取到过（`unknown`，所有权限为否）或已知，以及已知时持有的权限。 */
export interface SpaceGrants {
  readonly status: 'unknown' | 'known';
  readonly permissions: readonly string[];
}

/** 授权快照里判定要读的两样：状态与逐项权限（工作台本机库，`TeamDatabase` 的同名方法）。 */
export interface SpaceGrantsSnapshot {
  grantsStatus(): 'unknown' | 'known';
  permits(permission: Permission): boolean;
}

/** 还没进入工作台（没有本机库）时的授权：未知。 */
export const unknownGrants: SpaceGrants = Object.freeze({ status: 'unknown', permissions: Object.freeze([]) });

/**
 * 工作台本机库的授权快照读成判定用的授权（C08「授权来源」：工作台内只读授权快照，随库落盘、离线沿用）。同步工作台内核
 * （`useSpaceAccess()`）与协作控制器（协作页里的入口）都经这一个函数读同一份快照，同一屏不会有两个口径。
 *
 * @param snapshot - 工作台本机库；还没打开时为 undefined
 * @returns 授权：库没打开或快照从没取到过时为未知（所有权限为否）
 */
export function snapshotGrants(snapshot: SpaceGrantsSnapshot | undefined): SpaceGrants {
  const status = snapshot?.grantsStatus() ?? 'unknown';
  if (!snapshot || status === 'unknown') return unknownGrants;
  return Object.freeze({ status, permissions: Object.freeze(permissions.filter(name => snapshot.permits(name))) });
}

/** 不可用的原因码：还没取到授权、缺少所需权限，或推送行自己的原因码（同步按钮停用原因表里的 `no-edit`）。 */
export type SpaceFeatureReason = 'grants-unknown' | 'missing-permission' | 'no-edit' | 'turned-off';

/**
 * 一个功能此刻的判定：可用；保留并停用（带原因码，含实体页的行只读）；或不出现（带原因码，路由的门据它写明原因）。
 */
export type SpaceFeatureState =
  { readonly state: 'available' } | { readonly state: 'disabled' | 'hidden'; readonly reason: SpaceFeatureReason };

const r = (...held: Permission[]): readonly Permission[] => Object.freeze(['read', ...held]);
const hidden: SpaceDenial = { kind: 'hidden' };
const page: SpaceDenial = { kind: 'page' };

/**
 * 功能权限表（阶段 3 交付时的行）。权限口径逐条取自服务端代码：`server/access.ts` 的 `authorize()`、`editTask()`、`managePr()`，
 * 以及 `team-rules.ts`、`tasks.ts`、`discussion.ts`、`membership.ts` 里各命令的校验；按 C08 的功能权限表与 C12「一个工作台」的改名。
 */
export const spaceFeatures: readonly SpaceFeature[] = Object.freeze([
  {
    // 浏览：进入工作台、实体页、「我的修改」页（含历史页签，2026-12-08 起历史并入）与审计页（ADMIN-US-259）等只读页面、拉取；读取投影与
    // 下发函数按成员关系过滤，每条命令先核 read
    key: 'browse',
    requires: [r()],
    objects: [],
    denied: { kind: 'workbench' },
    commands: [],
    reads: [],
    layers: ['menu', 'route', 'page'],
    entries: [
      'space-dashboard',
      'space-search',
      'space-my-changes',
      // 顶栏通知铃铛（ADMIN-US-265）：取代侧栏的「通知」项
      'shell-notifications',
      'space-entity-nav-link',
      'space-audit',
      'space-branches'
    ]
  },
  {
    // 浏览变更请求：侧栏「变更请求」、变更请求页与其中的订阅
    key: 'browse-changes',
    requires: [r()],
    objects: [],
    denied: { kind: 'workbench' },
    commands: ['subscribe'],
    reads: [],
    layers: ['menu', 'route', 'page'],
    entries: ['space-changes']
  },
  {
    // 写数据：实体页的新增、编辑、删除；本机写入被平台以 PermissionDeniedError 拒绝，上传时 editTask()
    key: 'write',
    requires: [r('edit')],
    objects: [],
    denied: { kind: 'read-only' },
    commands: ['upload'],
    reads: [],
    layers: ['page'],
    // 只读时实体列表顶部的说明由平台列表显示（根 US-542 外部只读，原因写明角色）
    entries: ['entity-write-blocked']
  },
  {
    // 新建分支：分支菜单的「新建分支…」（平台状态栏插槽交付之前在顶栏的分支芯片上），与分支页页头右侧的「新建分支」（同一个对话框与判定）
    key: 'create-branch',
    requires: [r('edit')],
    objects: [],
    denied: hidden,
    commands: ['task'],
    reads: [],
    layers: ['header', 'page'],
    entries: ['branch-new', 'branches-new']
  },
  {
    // 推送：同步按钮的推送态、「我的修改」页底部的「推送」
    key: 'push',
    requires: [r('edit')],
    objects: ['branch-owner'],
    denied: { kind: 'disabled', code: 'no-edit' },
    commands: ['task', 'upload'],
    reads: [],
    layers: ['header', 'page'],
    entries: ['sync-action', 'my-changes-action']
  },
  {
    // 送审与请求合并（ADMIN-US-262，一步完成）：「我的修改」页与分支菜单里的主动作，变更请求页上升级前未送审那一条的「送审」，
    // 分支页变更请求一列、变更请求列表页头与状态栏的「新建变更请求」（D-33）；送审命令经 editTask()。分三步时的「创建变更请求…」已撤下，`pr` 命令只留给发布窗口内的
    // 上一版前端，不再有入口
    key: 'create-change-request',
    requires: [r('edit')],
    objects: ['branch-owner'],
    denied: hidden,
    commands: ['submit'],
    reads: [],
    layers: ['header', 'page'],
    entries: [
      'my-changes-main-action',
      'branch-main-action',
      'change-request-submit',
      'branch-row-new-request',
      'pulls-new',
      'branch-new-request'
    ]
  },
  {
    // 更新分支（ADMIN-US-256，C08）：分支菜单里的「更新分支」；接替登记经 editTask() 核对编辑权与分支所有者
    key: 'update-branch',
    requires: [r('edit')],
    objects: ['branch-owner'],
    denied: hidden,
    commands: ['succeed'],
    reads: [],
    layers: ['header'],
    entries: ['branch-update']
  },
  {
    // 分支管理（ADMIN-US-253，C08：管理自己的分支需要 edit）：分支页行内的改名；命令经 editTask() 核对编辑权与分支所有者，
    // 「是不是所有者」由分支页按行判定（只列我的分支）
    key: 'rename-branch',
    requires: [r('edit')],
    objects: ['branch-owner'],
    denied: hidden,
    commands: ['rename_task'],
    reads: [],
    layers: ['page'],
    entries: ['branch-row-rename']
  },
  {
    // 分支管理（ADMIN-US-253）：分支页行内的归档
    key: 'archive-branch',
    requires: [r('edit')],
    objects: ['branch-owner'],
    denied: hidden,
    commands: ['archive_task'],
    reads: [],
    layers: ['page'],
    entries: ['branch-row-archive']
  },
  {
    // 分支管理（ADMIN-US-253）：分支页行内的恢复
    key: 'restore-branch',
    requires: [r('edit')],
    objects: ['branch-owner'],
    denied: hidden,
    commands: ['restore_task'],
    reads: [],
    layers: ['page'],
    entries: ['branch-row-restore']
  },
  {
    // 分支管理（ADMIN-US-253）：分支页行内的删除
    key: 'delete-branch',
    requires: [r('edit')],
    objects: ['branch-owner'],
    denied: hidden,
    commands: ['delete_task'],
    reads: [],
    layers: ['page'],
    entries: ['branch-row-delete']
  },
  {
    // 发起移交（ADMIN-US-254，C09「移交」）：分支页行内的「移交」与移交对话框；分支的当前所有者有编辑权，或持有成员管理权（管理员替离开的
    // 成员处置），两组任一满足。命令在 server/transfer.ts 里按同样两组裁决
    key: 'transfer-branch',
    requires: [r('edit'), r('manage')],
    objects: ['owner-unless-manage'],
    denied: hidden,
    commands: ['transfer_task'],
    reads: [],
    layers: ['page'],
    entries: ['branch-row-transfer', 'branch-transfer-dialog']
  },
  {
    // 接收与拒绝移交（ADMIN-US-254）：「团队分支」行内与通知行上的两个动作；只有接收方本人、答复时仍有编辑权
    key: 'answer-transfer',
    requires: [r('edit')],
    objects: ['transfer-recipient'],
    denied: hidden,
    commands: ['answer_transfer'],
    reads: [],
    layers: ['page'],
    entries: [
      'branch-row-transfer-accept',
      'branch-row-transfer-decline',
      'notice-transfer-accept',
      'notice-transfer-decline'
    ]
  },
  {
    // 撤回移交（ADMIN-US-254）：「我的分支」行内的「撤回移交」；发起人或当前所有者有编辑权，或持有成员管理权
    key: 'cancel-transfer',
    requires: [r('edit'), r('manage')],
    objects: ['transfer-party-unless-manage'],
    denied: hidden,
    commands: ['cancel_transfer'],
    reads: [],
    layers: ['page'],
    entries: ['branch-row-transfer-cancel']
  },
  {
    // 合并到主干（ADMIN-US-262 步骤四，C12「主干保护与一键合并」）：主干保护为无需审核时，同时持有 edit 与 merge 的分支所有者对自己已推送的
    // 分支一键合并，入口是「我的修改」页与分支菜单里的主动作；没有合并权的成员看到的是上一行的「请求合并」。`merge_branch` 在事务内重新授权，
    // 按事务内读到的主干保护裁决
    key: 'merge-to-main',
    requires: [r('edit', 'merge')],
    objects: ['branch-owner', 'protection-none'],
    denied: hidden,
    commands: ['merge_branch'],
    reads: [],
    layers: ['header', 'page'],
    entries: ['my-changes-main-action', 'branch-main-action']
  },
  {
    // 刷新合并预览（ADMIN-US-262，C04 修订）：作者与有合并权的成员照旧经 managePr()；只有审核权的成员也能刷新，但只在预览待刷新时、
    // 不带冲突选择（candidateGuards()），界面先用本机的 mergeRecords() 预判，有冲突就不发。打开变更请求页即重算，自动重算失败或停留
    // 期间主干又前进时给出「刷新合并预览」按钮（步骤三）
    key: 'refresh-preview',
    requires: [r('edit'), r('review'), r('merge')],
    objects: ['author-unless-merge', 'preview-stale'],
    denied: hidden,
    commands: ['candidate'],
    reads: [],
    layers: ['page'],
    entries: ['preview-refresh']
  },
  {
    // 生成合并预览与选择冲突取值、撤回或关闭、重新打开：都经 managePr()
    key: 'manage-change-request',
    requires: [r('edit'), r('merge')],
    objects: ['author-unless-merge'],
    denied: hidden,
    commands: ['candidate', 'pr_state'],
    reads: [],
    layers: ['page'],
    entries: ['change-request-withdraw', 'change-request-reopen', 'pr-preview']
  },
  {
    // 恢复到某个版本：历史页
    key: 'restore-version',
    requires: [r('edit')],
    objects: [],
    denied: hidden,
    commands: ['task'],
    reads: [],
    layers: ['page'],
    entries: ['history-restore']
  },
  {
    // 评论：发表、回复、编辑自己的评论
    key: 'comment',
    requires: [r('comment')],
    objects: ['comment-author'],
    denied: hidden,
    commands: ['thread', 'reply', 'edit_comment'],
    reads: [],
    layers: ['page'],
    entries: ['pr-comment', 'pr-reply', 'pr-comment-edit']
  },
  {
    // 标为必须处理：评论表单里的勾选
    key: 'mark-required',
    requires: [r('comment', 'review'), r('comment', 'merge')],
    objects: [],
    denied: hidden,
    commands: ['thread'],
    reads: [],
    layers: ['page'],
    entries: ['pr-comment-required']
  },
  {
    // 处理讨论：标记已解决、重新打开
    key: 'resolve-thread',
    requires: [r('comment')],
    objects: ['initiator-unless-moderator'],
    denied: hidden,
    commands: ['resolve_thread'],
    reads: [],
    layers: ['page'],
    entries: ['pr-resolve-thread']
  },
  {
    // 批准、退回修改：有审核权但不合格（作者本人、不在任一阶段的名单内）时不出现并写明原因
    key: 'review',
    requires: [r('review')],
    objects: ['not-author', 'stage-reviewer'],
    denied: hidden,
    commands: ['review'],
    reads: [],
    layers: ['page'],
    entries: ['pr-approve', 'pr-request-changes', 'pr-review-ineligible']
  },
  {
    // 撤销阻塞意见：不在 C05 修订第 ① 项的排除名单内（按整条分支上未合并的变更请求判定，ADMIN-US-263）
    key: 'dismiss-blocker',
    requires: [r('manage', 'review')],
    objects: ['not-excluded'],
    denied: hidden,
    commands: ['dismiss'],
    reads: [],
    layers: ['page'],
    entries: ['pr-dismiss']
  },
  {
    // 合并到主干：变更请求页
    key: 'merge',
    requires: [r('merge')],
    objects: [],
    denied: hidden,
    commands: ['merge'],
    reads: [],
    layers: ['page'],
    entries: ['pr-merge']
  },
  {
    // 批准并合并（ADMIN-US-263 AC#5，C05 修订第 ④ 项）：同时持有审核与合并权、不是作者、在阶段名单内、不在排除名单上（含第四类），且把我的
    // 批准算进去之后合并条件全部满足时，变更请求页的清单旁出现；服务端在同一事务里先批准再合并，合并权在触发时核对（D-19）
    key: 'approve-and-merge',
    requires: [r('review', 'merge')],
    objects: ['not-author', 'stage-reviewer', 'not-excluded'],
    denied: hidden,
    commands: ['approve_merge'],
    reads: [],
    layers: ['page'],
    entries: ['pr-approve-merge']
  },
  {
    // 通过后自动合并的开关（ADMIN-US-263 AC#6，C05 修订第 ⑤ 项）：持有合并权的成员按变更请求开启与关闭；没有合并权的成员只看得到是否已开启
    key: 'auto-merge',
    requires: [r('merge')],
    objects: [],
    denied: hidden,
    commands: ['auto_merge'],
    reads: [],
    layers: ['page'],
    entries: ['auto-merge-toggle']
  },
  {
    // 成员与权限：侧栏「设置」组、`/members`
    key: 'members',
    requires: [r('manage')],
    objects: ['member-subset'],
    denied: page,
    commands: ['member'],
    reads: [],
    layers: ['menu', 'route'],
    entries: ['space-members']
  },
  {
    // 邀请成员（页面由 ADMIN-US-245 登记）：侧栏「设置」组、`/invite`
    key: 'invite',
    requires: [r('manage')],
    objects: [],
    denied: page,
    commands: ['invite'],
    reads: [],
    layers: ['menu', 'route'],
    entries: ['space-invite']
  },
  {
    // 邀请记录（页面由 ADMIN-US-245 登记）：邀请投影只对持有 manage 的成员返回行；重发 invite、撤销 revoke_invite
    key: 'invitations',
    requires: [r('manage')],
    objects: [],
    denied: page,
    commands: ['invite', 'revoke_invite'],
    reads: ['admin_invitations'],
    layers: ['menu', 'route'],
    entries: ['space-invitations']
  },
  {
    // 主干保护（页面由 ADMIN-US-243 登记）：侧栏「设置」组、`/protection`
    key: 'protection',
    requires: [r('manage')],
    objects: [],
    denied: page,
    commands: ['policy'],
    reads: [],
    layers: ['menu', 'route'],
    entries: ['space-protection']
  },
  {
    // 用量与配额（页面由 ADMIN-US-248 登记）：侧栏「设置」组第五项、`/usage`；页面只读，没有命令
    key: 'usage',
    requires: [r('manage')],
    objects: [],
    denied: page,
    commands: [],
    reads: [],
    layers: ['menu', 'route'],
    entries: ['space-usage']
  },
  {
    // 退出工作台（ADMIN-US-272，C08 功能权限表「有效成员」）：账号菜单里的入口，每个角色都有；命令只要求是有效成员。退出之后仍要
    // 有六项俱全的有效成员（不变式，服务端以 state 拒绝），由确认框先选接任者满足，不是权限，所以不进对象级条件
    key: 'leave-workbench',
    requires: [r()],
    objects: [],
    denied: { kind: 'workbench' },
    commands: ['leave'],
    reads: [],
    layers: ['header'],
    entries: ['workbench-leave']
  },
  {
    // 订单（ADMIN-US-284 的功能权限表第一行）：侧栏「订单」、订单页与「拉取订单」。订单是服务端优先的实体，副本按工作台分区拉取（读要 read），
    // 不经协作命令入口，所以命令一列为空
    key: 'orders-browse',
    requires: [r()],
    objects: [],
    denied: { kind: 'workbench' },
    commands: [],
    reads: [],
    layers: ['menu', 'route', 'page'],
    entries: ['space-orders', 'orders-pull']
  },
  {
    // 订单的写入口与推送（ADMIN-US-284 第二行，ADMIN-US-287 的状态动作同属这一行）：新建、修改、删除成员建的订单、确认完成取消与处理备注、
    // 撤销重做只在有 edit 时出现，「推送订单」保留并停用。推送调用数据库里的订单命令 `admin_order_command()`（不是协作命令入口，不进命令一列），
    // 它同样按 `rx_caller_grants()` 判 edit；绕过界面的负例在 `rx-admin-template/apps/fullstack-e2e/e2e/shell/orders.spec.ts` 与 `server/orders.integration.spec.ts`
    key: 'orders-write',
    requires: [r('edit')],
    objects: [],
    denied: { kind: 'disabled', code: 'no-edit' },
    commands: [],
    reads: [],
    layers: ['page'],
    entries: ['orders-push', 'orders-form']
  },
  {
    key: 'orders-customer-email',
    requires: [r('manage')],
    objects: [],
    denied: hidden,
    commands: [],
    reads: [],
    layers: ['page'],
    entries: ['orders-customer-email']
  },
  {
    // 清理已取消的用户订单（ADMIN-US-287 AC#15 追加的一行）：要 edit 与 manage，没有时入口不出现；成员建的订单的删除归上一行
    key: 'orders-delete-cancelled',
    requires: [r('edit', 'manage')],
    objects: [],
    denied: hidden,
    commands: [],
    reads: [],
    layers: ['page'],
    entries: ['orders-delete']
  }
] satisfies SpaceFeature[]);

const byKey = new Map(spaceFeatures.map(feature => [feature.key, feature]));

/**
 * 取表里的一行。
 *
 * @param key - 功能键
 * @returns 那一行
 */
export function spaceFeature(key: SpaceFeatureKey): SpaceFeature {
  return byKey.get(key)!;
}

/**
 * 一组权限是否满足所需权限：几组里任一组全部持有。
 *
 * @param requires - 所需权限（几组里任一组）
 * @param held - 持有的权限
 * @returns 是否满足
 */
export function satisfiesSpaceRequirement(
  requires: readonly (readonly Permission[])[],
  held: readonly string[]
): boolean {
  return requires.some(group => group.every(permission => held.includes(permission)));
}

/**
 * 判定一个功能此刻可不可用（纯函数）：入参只有功能键、授权状态与权限集合。
 *
 * @remarks
 * 授权未知（从没取到过）时一律不可用，原因码 `grants-unknown`——写入口全部关闭；浏览类的行（无权时见 ADMIN-US-237）例外：
 * 浏览不受影响，能否进入工作台由读取接口校验（AC#4）。授权已知时按 {@link SpaceFeature.requires} 判定，缺权限的原因码是
 * `missing-permission`，推送行用它自己的 `no-edit`（同步按钮停用原因表的原因码与文案不变）。保留并停用的行（推送、实体页的写入）
 * 判为 `disabled`，其余判为 `hidden`。不用邀请的部署（{@link invitationsEnabled}）里邀请的两行对谁都是 `hidden`，原因码 `turned-off`。
 *
 * @param key - 功能键
 * @param grants - 授权状态与权限集合
 * @returns 判定
 */
export function spaceFeatureState(key: SpaceFeatureKey, grants: SpaceGrants): SpaceFeatureState {
  if (featureTurnedOff(key)) return { state: 'hidden', reason: 'turned-off' };
  const feature = spaceFeature(key);
  const { denied } = feature;
  const browse = denied.kind === 'workbench';
  if (browse && grants.status === 'unknown') return available;
  if (grants.status === 'known' && satisfiesSpaceRequirement(feature.requires, grants.permissions)) return available;
  const state = denied.kind === 'disabled' || denied.kind === 'read-only' ? 'disabled' : 'hidden';
  if (grants.status === 'unknown') return { state, reason: 'grants-unknown' };
  return { state, reason: denied.kind === 'disabled' ? denied.code : 'missing-permission' };
}

/** 这个部署没有启用的功能：不用邀请时的「邀请成员」与「邀请记录」。 */
export const featureTurnedOff = (key: SpaceFeatureKey): boolean =>
  !invitationsEnabled() && (key === 'invite' || key === 'invitations');

const available: SpaceFeatureState = Object.freeze({ state: 'available' });

/**
 * 「需要的角色」（无权访问页写明的那一句）：持有所需权限的角色预设里权限项数最少的那个；项数相同的并列全部列出
 * （只要评论权时是编辑者或审核者）。管理员预设持有全部六项，所以总有一个预设满足。
 *
 * @param requires - 所需权限（几组里任一组）
 * @returns 角色预设，按 {@link roleIds} 的顺序
 */
export function requiredRoles(requires: readonly (readonly Permission[])[]): RoleId[] {
  const holders = roleIds.filter(role => satisfiesSpaceRequirement(requires, rolePresets[role]));
  const fewest = Math.min(...holders.map(role => rolePresets[role].length));
  return holders.filter(role => rolePresets[role].length === fewest);
}

/**
 * 一个工作台路由要过的门：路由清单里该项的功能键、它是不是在门上方显示「还没取到授权」的常驻说明，以及二次开发者为这个地址
 * 声明的所需权限（实体页与登记进工作台的自定义页面，AC#6；没有声明时为空）。
 */
export interface SpaceRouteRequirement {
  readonly feature: SpaceFeatureKey;
  /** 授权未知时门在内容上方显示常驻说明（实体页由 EntityList 的提示条负责，不重复） */
  readonly notice: boolean;
  /** 声明的所需权限；没有声明时为 null */
  readonly declared: readonly Permission[] | null;
}

/**
 * 路由的门：放行（授权未知时可能带常驻说明），或不放行并写明原因——缺权限时给出需要的角色与我当前的角色，授权未知时只写明还没取到授权
 * （不写需要某个角色）。
 */
export type SpaceGate =
  | { readonly open: true; readonly feature: SpaceFeatureKey; readonly notice: boolean }
  | {
      readonly open: false;
      readonly feature: SpaceFeatureKey;
      readonly reason: 'missing-permission' | 'grants-unknown';
      /** 需要的角色（缺权限时），授权未知时为空 */
      readonly requiredRoles: readonly RoleId[];
      /** 我当前的角色；授权未知时为空 */
      readonly currentRole: Role | null;
    };

/** 门要用到的授权：授权状态、权限集合、我当前的角色，以及工作台本机库是否已打开（没打开时授权还读不到，不下结论）。 */
export interface SpaceGateAccess extends SpaceGrants {
  readonly role: Role | null;
  /**
   * 工作台本机库已打开：还没进入、首次载入中、载入失败或不是成员时为 false，门放行且不带说明，由协作界面显示进入中、载入失败或
   * 「还不是成员」页（ADMIN-US-237）
   */
  readonly ready: boolean;
}

/**
 * 路由的门的判定（纯函数，三端的门组件与协作界面共用）：功能行的呈现是 `page`（「设置」组四页），或地址有所需权限的声明时设门；
 * 浏览类的路由不设门，授权未知时带常驻说明。工作台本机库还没打开时不下结论。
 *
 * @param route - 路由的功能键、常驻说明与声明
 * @param access - 授权状态、权限集合、我当前的角色与本机库是否已打开
 * @returns 门
 */
export function spaceGate(route: SpaceRouteRequirement, access: SpaceGateAccess): SpaceGate {
  const feature = spaceFeature(route.feature);
  const { declared } = route;
  if (!access.ready) return { open: true, feature: feature.key, notice: false };
  if (feature.denied.kind !== 'page' && declared === null)
    return { open: true, feature: feature.key, notice: route.notice && access.status === 'unknown' };
  if (access.status === 'unknown')
    return { open: false, feature: feature.key, reason: 'grants-unknown', requiredRoles: [], currentRole: null };
  const requires = declared ? feature.requires.map(group => [...new Set([...group, ...declared])]) : feature.requires;
  if (satisfiesSpaceRequirement(requires, access.permissions))
    return { open: true, feature: feature.key, notice: false };
  return {
    open: false,
    feature: feature.key,
    reason: 'missing-permission',
    requiredRoles: requiredRoles(requires),
    currentRole: access.role
  };
}

/** 一项所需权限声明（`app.config.json` 的 `spaceAccess` 里的值）：本故事只定义 `requires`，ADMIN-US-246 在同一个值对象上加字段。 */
export interface SpaceAccessEntry {
  /** 所需权限（六项之内）；判定时与 read 一起要求 */
  readonly requires: readonly Permission[];
}

/**
 * 所需权限声明：键是 `<命名空间>/<实体名>`（实体菜单与工作台实体页）或登记进工作台的自定义页面的菜单标识。
 *
 * @remarks
 * 声明只作用于工作台的菜单与路由，是导航层的限制，不是功能权限表里的一行：它没有对应的服务端命令，不进契约矩阵；
 * 既不隔离读取，也不阻止写入（C08「界面层不是安全边界」）。
 */
export type SpaceAccessDeclarations = Readonly<Record<string, SpaceAccessEntry>>;

/** 没有任何声明（默认模板）。 */
export const noSpaceAccess: SpaceAccessDeclarations = Object.freeze({});

/** 声明可以指向的东西：工作台实体（`<命名空间>/<实体名>`）与登记进工作台的自定义页面的菜单标识。 */
export interface SpaceAccessTargets {
  readonly entities: readonly string[];
  readonly pages: readonly string[];
}

/**
 * 启动期校验所需权限声明（AC#6）：键指向不存在的实体或菜单标识、值不是对象、`requires` 不是数组或含六项之外的权限名、带了未定义的
 * 字段时抛错并指出是哪一项，不静默忽略。三端在派生工作台实体清单处、任何库建库之前调用（与 ADMIN-US-246 的声明校验同一处）。
 *
 * @param raw - `app.config.json` 里 `spaceAccess` 的值（没有这个键时为 undefined）
 * @param targets - 工作台实体与自定义页面的菜单标识
 * @returns 校验过的声明
 * @throws Error 声明有误，消息以 `spaceAccess["<键>"]` 开头指出位置
 */
export function validateSpaceAccess(raw: unknown, targets: SpaceAccessTargets): SpaceAccessDeclarations {
  if (raw === undefined) return noSpaceAccess;
  if (!isRecord(raw))
    throw new Error('spaceAccess: must be an object keyed by "<namespace>/<entity>" or page menu key');
  const known = new Set([...targets.entities, ...targets.pages]);
  const entries = Object.entries(raw).map(([key, value]): [string, SpaceAccessEntry] => {
    const where = `spaceAccess[${JSON.stringify(key)}]`;
    if (!known.has(key)) throw new Error(`${where}: no workbench entity or registered page with this key`);
    if (!isRecord(value)) throw new Error(`${where}: must be an object like { "requires": ["merge"] }`);
    const extra = Object.keys(value).filter(name => name !== 'requires');
    if (extra.length) throw new Error(`${where}: unknown field ${extra.map(name => JSON.stringify(name)).join(', ')}`);
    const requires = value['requires'];
    if (!Array.isArray(requires)) throw new Error(`${where}.requires: must be an array of permissions`);
    const unknown = requires.filter(item => !(permissions as readonly unknown[]).includes(item));
    if (unknown.length)
      throw new Error(`${where}.requires: ${unknown.map(item => JSON.stringify(item)).join(', ')} is not a permission`);
    return [key, Object.freeze({ requires: Object.freeze([...(requires as Permission[])]) })];
  });
  return Object.freeze(Object.fromEntries(entries));
}

/**
 * 工作台声明的启动期校验（ADMIN-US-242 AC#6、ADMIN-US-246 AC#2）：三端在注册清单的导出处（`entities/workbench-entities.ts`）、
 * 任何库建库之前只调这一个入口。先查注册清单里的每个实体能不能进提交通道（取值类型、加密字段、指向未注册实体的关联，见
 * {@link validateChannelEntities}），再查所需权限声明（{@link validateSpaceAccess}）。注册即进工作台，没有「仅本机」的出路：
 * 实体不合格时应用不带着错误配置继续运行，也不把它降级为只在本机。
 *
 * @param entities - 注册清单（工作台实体的唯一声明）
 * @param raw - `app.config.json` 里 `spaceAccess` 的值（没有这个键时为 undefined）
 * @param targets - 工作台实体与自定义页面的菜单标识
 * @returns 校验过的所需权限声明
 * @throws WorkbenchEntityError 注册的实体有提交通道放不下的声明，逐条写明实体、字段与原因（`channel-entities.ts`）
 * @throws Error 所需权限声明有误，消息以 `spaceAccess["<键>"]` 开头指出位置
 */
export function validateWorkbenchDeclarations(
  entities: readonly EntityType[],
  raw: unknown,
  targets: SpaceAccessTargets
): SpaceAccessDeclarations {
  validateChannelEntities(entities);
  return validateSpaceAccess(raw, targets);
}

/**
 * 三端的声明逐项相同（AC#6）：三份 `app.config.json` 本来就按端不同（`dbName`、`storagePrefix` 等），声明这一项必须一致。
 *
 * @param declared - 各端名字到它的 `spaceAccess`（没有时为 undefined）
 * @returns 不一致之处，每条以「端: spaceAccess["键"]」开头；为空表示一致
 */
export function spaceAccessMismatches(declared: Readonly<Record<string, unknown>>): string[] {
  const frameworks = Object.keys(declared);
  const normalized = new Map(frameworks.map(name => [name, normalize(declared[name])]));
  const keys = [...new Set(frameworks.flatMap(name => Object.keys(normalized.get(name)!)))].sort();
  return keys.flatMap(key => {
    const values = frameworks.map(name => normalized.get(name)![key] ?? null);
    if (values.every(value => value === values[0])) return [];
    return frameworks
      .filter((_, index) => values[index] !== mostCommon(values))
      .map(name => `${name}: spaceAccess[${JSON.stringify(key)}] = ${normalized.get(name)![key] ?? 'missing'}`);
  });
}

/** 一端的声明规范化成「键 → 排好序的所需权限（JSON）」，权限的顺序与重复不影响比较。 */
function normalize(raw: unknown): Record<string, string> {
  if (!isRecord(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).map(([key, value]) => {
      const requires = isRecord(value) && Array.isArray(value['requires']) ? value['requires'] : [];
      return [key, JSON.stringify({ requires: [...new Set(requires.map(String))].sort() })];
    })
  );
}

/** 出现最多的值（并列时取先出现的）：不一致时只把少数的那几端报出来。 */
function mostCommon(values: readonly (string | null)[]): string | null {
  const counts = new Map<string | null, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best))[0];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
