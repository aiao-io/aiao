/**
 * @fileoverview 三端分支命令用到的类型（US-106）：分支列表的元素与分支对比的结果。
 *
 * @remarks
 * 两者都是别的包里已有的类型，这里只起一个本包的名字：三端绑定只依赖本包，入参与返回值用同一份类型，不各自重定义。
 */

import type { AiaoRxBranch } from '@aiao/rx';
import type { BranchComparison } from '@aiao/rx-plugin-history';

/**
 * 分支列表里的一条分支，即本地分支表的一行。
 *
 * @public
 */
export type WorkingTreeBranch = AiaoRxBranch;

/**
 * 两条分支的对比结果，与 `VersionManager.compareBranches()` 的返回值同一个类型。
 *
 * @public
 */
export type WorkingTreeBranchComparison = BranchComparison;

/**
 * 分支列表是不是空的；库里至少有 `main`，空列表只出现在库还没初始化分支时。
 *
 * @param branches - 分支列表
 * @returns 一条都没有为 `true`
 *
 * @public
 */
export const isWorkingTreeBranchListEmpty = (branches: readonly WorkingTreeBranch[]): boolean => branches.length === 0;
