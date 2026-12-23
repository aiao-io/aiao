/**
 * @fileoverview 已知的浅边界（US-329）：父没有下载到本机的那些提交。
 *
 * @remarks
 * 导入时只收最近一段历史，最早那批提交的父不在本库里。把这些提交的 id 登记在这里，提交图的遍历在它们身上停下、
 * 不再往父那边走，损坏守卫也就不把「父读不回来」判成损坏。一行一个提交、按提交 id 主键：守卫与遍历一次整表读出集合，
 * 不沿父链走到根才判定。浅边界是本机状态，不参与同步；之后导入更早的提交把父补齐时，对应的行删掉（边界后移）。
 */

import { Entity, PropertyType, SYSTEM_ENTITY_PERMISSIONS } from '@aiao/rx';

/**
 * 浅边界上的一个提交。
 *
 * @public
 */
@Entity({
  namespace: 'rx',
  name: 'CommitShallow',
  tableName: 'rx_commit_shallow',
  log: false,
  permissions: SYSTEM_ENTITY_PERMISSIONS,
  properties: [
    {
      name: 'id',
      type: PropertyType.string,
      primary: true
    }
  ]
})
export class CommitShallow {
  /** 提交 id：这个提交在本库，它的父没有下载 */
  id!: string;
}
