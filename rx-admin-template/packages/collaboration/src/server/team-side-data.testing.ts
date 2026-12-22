/**
 * @fileoverview 铺垫用的平台扩展（ADMIN-US-290 阶段 E2，E2-10）：直接调平台的接口或引擎函数造历史的用例不经翻译，请求里没有写明 Admin 操作
 * （`meta.admin`），常设扩展会按 X6 拒绝它们。这里照常按 Admin 的规则判（{@link adminTeamRules}）、写 Admin 的附表与用量，但没有守卫、
 * 不核对 `meta.admin`、不收尾：不写审计与通知，也不交回 Admin 的结果。只给用例铺垫，不能挂在部署的命令入口上。
 */
import type { TeamServerExtension } from '@aiao/rx-plugin-team/server';
import type { AdminCommandStore } from './team-app-store.js';
import { adminTeamRules } from './team-extension.js';
import { addAccrued } from './team-finish.js';
import { storedFacts } from './team-hook-facts.js';
import { revisePulls, writeSideData, type SideDataOptions } from './team-side-data.js';

/**
 * 铺垫用的扩展（见文件说明）。推送主干的根不是 Admin 的命令，不写附表。
 *
 * @param options - 部署级的配额设置与部署注入的特殊业务检查
 * @returns 交给平台引擎函数或内存命令入口的扩展
 */
export function sideDataExtension(options: SideDataOptions): TeamServerExtension<AdminCommandStore> {
  return {
    ...adminTeamRules(options),
    afterCommand: async (context, event) => {
      const { reads, partition } = context;
      if (event.command === 'upload' && event.input.ref === (await reads.readTrunk(partition))) return;
      const scope = { options, context, facts: storedFacts(context) };
      const { accrued } = await writeSideData(scope, event, touches => revisePulls(context, touches, null));
      await addAccrued(context, accrued);
    }
  };
}
