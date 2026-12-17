/**
 * 角色预设（ADMIN-US-227、契约 C08）：五个角色到六项权限的固定组合、显示名与反查。
 *
 * @remarks
 * 界面（`useSpaceAccess()` 的 `role`、成员管理的角色下拉）、服务端按预设校验、开发种子与 E2E 角色夹具共用这一份；
 * 放在 `src/` 而不是 `client/`，服务端构建也引用它。权限组合不等于任何预设时是「自定义」。
 */
import { permissions, type Permission } from './model.js';

/** 五个角色预设的标识，按权限从多到少排列。 */
export const roleIds = ['admin', 'merger', 'editor', 'reviewer', 'viewer'] as const;

/** 角色预设的标识。 */
export type RoleId = (typeof roleIds)[number];

/** 角色：五个预设之一，或权限组合不等于任何预设时的「自定义」。 */
export type Role = RoleId | 'custom';

/** 每个角色预设的权限组合（六项权限的子集，按 {@link permissions} 的顺序）。 */
export const rolePresets: Readonly<Record<RoleId, readonly Permission[]>> = {
  admin: [...permissions],
  merger: ['read', 'edit', 'comment', 'review', 'merge'],
  editor: ['read', 'edit', 'comment'],
  reviewer: ['read', 'comment', 'review'],
  viewer: ['read']
};

/** 角色的显示名（中文原文，经协作词条目录翻译）。 */
const roleLabels: Readonly<Record<Role, string>> = {
  admin: '管理员',
  merger: '合并者',
  editor: '编辑者',
  reviewer: '审核者',
  viewer: '只读成员',
  custom: '自定义'
};

/**
 * 角色的显示名。
 *
 * @param role - 角色
 * @returns 中文原文；界面显示前经 `tx()` 翻译
 */
export const roleLabel = (role: Role): string => roleLabels[role];

/**
 * 按权限组合反查角色：与某个预设的集合完全相同才是那个角色，否则是「自定义」。
 *
 * @param granted - 成员持有的权限（顺序与重复不影响结果）
 * @returns 角色
 */
export function roleOf(granted: Iterable<Permission>): Role {
  const held = new Set(granted);
  const match = roleIds.find(id => {
    const preset = rolePresets[id];
    return preset.length === held.size && preset.every(permission => held.has(permission));
  });
  return match ?? 'custom';
}

/** 五个角色各一句说明（中文原文，经协作词条目录翻译）：成员页的角色下拉与邀请表单共用。 */
const roleDescriptions: Readonly<Record<RoleId, string>> = {
  admin: '管理成员、权限与主干保护，并拥有合并者的全部能力',
  merger: '编辑、评论、审核，并能把修改合并到主干',
  editor: '编辑数据、推送自己的分支并送审，可以评论',
  reviewer: '查看与评论，批准或退回修改，不能编辑',
  viewer: '只能查看'
};

/**
 * 角色预设的一句说明。
 *
 * @param role - 角色预设
 * @returns 中文原文；界面显示前经 `tx()` 翻译
 */
export const roleDescription = (role: RoleId): string => roleDescriptions[role];

/** 一组权限是否全部落在另一组里（顺序与重复不影响）：授予与调整共用的同一个子集判断。 */
function within(inner: Iterable<Permission>, outer: Iterable<Permission>): boolean {
  const held = new Set(outer);
  return [...inner].every(permission => held.has(permission));
}

/**
 * 操作者能否授予一组权限（契约 C08「不能授予自己没有的权限」）：要授予的每一项都在操作者的权限里。
 *
 * @remarks
 * 成员页决定下拉里哪些角色不可选、服务端校验 `member` 命令的新权限集合、`invite` 命令的邀请权限集合都调用它，
 * 界面判为不可授予的组合恰好是服务端拒绝的组合。
 *
 * @param actor - 操作者持有的权限
 * @param granted - 要授予的权限
 * @returns 是否可以授予
 */
export const canGrant = (actor: Iterable<Permission>, granted: Iterable<Permission>): boolean => within(granted, actor);

/**
 * 操作者能否调整或移除某名成员（契约 C08「不能降级或移除权限比自己多的人」）：成员当前持有的每一项权限都在操作者的权限里。
 *
 * @remarks
 * 与 {@link canGrant} 是同一个子集判断，入参不同：这里看的是成员当前的权限，不是要授予的权限。调整自己不受影响（自己的权限总是自己的子集）。
 *
 * @param actor - 操作者持有的权限
 * @param member - 被调整或移除的成员此刻持有的权限（停用的成员传空）
 * @returns 是否可以调整或移除
 */
export const canAdjustMember = (actor: Iterable<Permission>, member: Iterable<Permission>): boolean =>
  canGrant(actor, member);

/**
 * 权限是否六项俱全（角色预设里的「管理员」）。
 *
 * @param held - 成员持有的权限
 * @returns 是否俱全
 */
export const isFullAccess = (held: Iterable<Permission>): boolean => within(rolePresets.admin, held);

/** 一次成员变动之后某名成员的状态：调整（`active` 为 true）、停用或移除、退出（`active` 为 false，权限传空）。 */
export interface MemberChange {
  readonly userId: string;
  readonly active: boolean;
  readonly permissions: readonly Permission[];
}

/**
 * 一次成员变动之后工作台里是否仍有六项俱全的有效成员（契约 C08：任何成员命令或退出之后都必须仍至少有一名）。
 *
 * @remarks
 * 只持有成员管理的自定义成员不算，停用成员存储的权限也不算；变动成员取变动后的状态，不在清单里（新加入）时同样按变动后的状态算。
 * 拦截判断用 {@link dropsLastFullMember}（只拦「从有到无」），它在变动前有这类成员时调用本函数。
 *
 * @param members - 变动之前的成员清单
 * @param change - 这次变动
 * @returns 变动之后是否仍有六项俱全的有效成员
 */
export function keepsFullMember(
  members: Iterable<{ readonly id: string; readonly active: boolean; readonly permissions: readonly Permission[] }>,
  change: MemberChange
): boolean {
  const others = [...members].filter(member => member.id !== change.userId);
  return [...others, { id: change.userId, active: change.active, permissions: change.permissions }].some(
    member => member.active && isFullAccess(member.permissions)
  );
}

/**
 * 一次成员变动会不会让工作台失去最后一名六项俱全的有效成员（契约 C08 的拦法）：变动前有、变动后没有才算。
 *
 * @remarks
 * 只拦「从有到无」：升级前就没有这类成员的存量工作台不拦——授予任何一项都要授予者本人持有，那里没人授得出管理员，
 * 按「变动后必须有」去拦，所有成员命令都会被拒、工作台从此无法调整成员。服务端的 `member` 命令与成员页的停用判断都用它。
 *
 * @param members - 变动之前的成员清单
 * @param change - 这次变动
 * @returns 是否失去最后一名六项俱全的有效成员
 */
export function dropsLastFullMember(
  members: Iterable<{ readonly id: string; readonly active: boolean; readonly permissions: readonly Permission[] }>,
  change: MemberChange
): boolean {
  const list = [...members];
  return list.some(member => member.active && isFullAccess(member.permissions)) && !keepsFullMember(list, change);
}

/** 主干保护的三档（ADMIN-US-243 的 `protectionOf()` 给出）：无需审核、需要审核、多级审批。 */
export type InviteProtectionLevel = 'none' | 'review' | 'staged';

/**
 * 受邀人的默认角色（ADMIN-US-245，契约 C12「主干保护与一键合并」）：主干保护为无需审核时是合并者，需要审核与多级审批时是编辑者。
 * 默认角色只随主干保护档位走，不因工作台里缺能批准的人而改变。
 */
export const defaultInviteRoles: Readonly<Record<InviteProtectionLevel, RoleId>> = {
  none: 'merger',
  review: 'editor',
  staged: 'editor'
};

/** 邀请表单预选角色时依次退到的角色：合并者、编辑者、只读成员。 */
const inviteFallbacks: readonly RoleId[] = ['merger', 'editor', 'viewer'];

/** 邀请表单的角色预选：预选的角色，以及按主干保护给出的默认角色（两者不同即默认角色邀请人授不了，被退选了）。 */
export interface InviteRoleChoice {
  readonly role: RoleId;
  readonly defaultRole: RoleId;
}

/**
 * 邀请表单预选哪个角色：默认角色邀请人授得了就是它；授不了时（例如无需审核时没有合并权的成员管理者）按
 * 「合并者 → 编辑者 → 只读成员」依次退到第一个授得了的角色。退到只读成员仍授不了的情形不存在：能打开邀请表单的人持有成员管理，
 * 有效成员必有查看权；这种输入（不会出现）按最后一档只读成员返回。
 *
 * @remarks
 * 判断「授得了」与服务端 `invite()` 是同一个函数 {@link canGrant}；退选规则三端共用，写在这里而不是各端的表单里。
 *
 * @param actor - 邀请人持有的权限
 * @param level - 当前的主干保护档位
 * @returns 预选的角色与默认角色
 */
export function inviteRoleChoice(actor: Iterable<Permission>, level: InviteProtectionLevel): InviteRoleChoice {
  const held = [...actor];
  const defaultRole = defaultInviteRoles[level];
  const chain = inviteFallbacks.slice(inviteFallbacks.indexOf(defaultRole));
  const role = chain.find(candidate => canGrant(held, rolePresets[candidate])) ?? chain[chain.length - 1];
  return { role, defaultRole };
}
