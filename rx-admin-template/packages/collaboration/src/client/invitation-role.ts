/**
 * 邀请授予的角色在界面上的写法（ADMIN-US-245）：邀请表单、邀请记录与落地卡片共用。
 *
 * @remarks
 * 邀请只接受五个预设角色，角色名与一句说明取自 `roles.ts`（同一份常量）；升级前已发出的自定义组合邀请在有效期内照常可接受，
 * 显示为「自定义」并列出权限，重发时须改选一个角色。
 */
import type { Permission } from '../model.js';
import { roleDescription, roleLabel, roleOf, type Role } from '../roles.js';
import { tx } from './translate.js';

/** 六项权限的显示名（中文原文，经词条表翻译），只用来写「自定义」组合里有哪几项。 */
const permissionNames: Readonly<Record<Permission, string>> = {
  read: '查看',
  edit: '编辑',
  comment: '评论',
  review: '审核',
  merge: '合并',
  manage: '成员管理'
};

/** 一份邀请授予的角色：角色、已翻译的角色名、一句说明（自定义没有）与自定义组合里的权限（预设没有）。 */
export interface InvitationRole {
  readonly role: Role;
  readonly label: string;
  readonly description: string | null;
  readonly custom: string | null;
}

/**
 * 邀请授予的权限集合对应的角色。
 *
 * @param permissions - 邀请的权限集合
 * @returns 角色、角色名与一句说明；不等于任何预设时是「自定义」并带上权限清单
 */
export function invitationRole(permissions: readonly Permission[]): InvitationRole {
  const role = roleOf(permissions);
  if (role === 'custom')
    return {
      role,
      label: tx(roleLabel(role)),
      description: null,
      custom: permissions.map(permission => tx(permissionNames[permission])).join(tx('、'))
    };
  return { role, label: tx(roleLabel(role)), description: tx(roleDescription(role)), custom: null };
}
