import type { Command, Environment, Identity } from '../model.js';
import type { AdminTestStack } from './admin-stack.testing.js';
import { adminKey } from './team-app-store.js';

/**
 * 合并并写下一个升级前形状的版本（ADMIN-US-275 AC#6 的旧数据）：种类 `merge`，第一父是主干头、第二父是来源分支的头，版本行带合并预览标识。
 * 平台的合并规则没有写明压缩合并时写的就是这种版本，只是版本行不带合并预览标识。Admin 的命令写不出这条规则，直接改平台里的行；写完改回来，
 * 之后的合并照常是压缩合并。
 *
 * @param stack - 内存里的整套服务端
 * @param prId - 要合并的变更请求，按它当前的合并预览
 * @param merger - 合并人
 * @param env - 合并的时刻与标识
 * @returns 新的主干头，即这个合并版本的标识
 */
export async function legacyMerge(
  stack: AdminTestStack,
  prId: string,
  merger: Identity,
  env: Environment
): Promise<string> {
  const workbench = adminKey(stack.partition);
  /** 每条命令换一份新的内存状态：改之前都重新取 */
  const rows = () => stack.database.state;
  const { candidateId } = stack.state.prs[prId];
  const { id, source, target } = stack.state.candidates[candidateId!];
  const merge = { type: 'merge', prId, candidateId: id, expectedSource: source, expectedTarget: target };
  const { policy } = rows().workbenches[workbench];
  Object.assign(rows().workbenches[workbench], { policy: { ...policy, mergeMethod: 'merge' } });
  const result = await stack.run(merger, { ...merge, operationId: env.id() } as Command, env);
  const head = String(result['head']);
  Object.assign(rows().workbenches[workbench], { policy });
  Object.assign(rows().trunk[adminKey(stack.partition, head)], { candidateId: id });
  return head;
}
