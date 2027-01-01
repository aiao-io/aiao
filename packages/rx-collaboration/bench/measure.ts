import { randomUUID } from 'node:crypto';
import type { Command, Identity } from '../src/model.js';
import type { CommandExecutor } from '../src/server/local-commands.js';

/** 几份基准共用的小函数：分位数与取整、一个新账号、以某人执行一条协作命令。 */

/** 分位数（最近秩，`values` 不必有序，不能为空）。 */
export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

/** 保留 `digits` 位小数。 */
export const round = (value: number, digits: number): number => Number(value.toFixed(digits));

/** 一个新的邮箱已验证的账号。 */
export const person = (name: string): Identity => ({
  id: randomUUID(),
  email: `${name}-${randomUUID().slice(0, 8)}@example.test`,
  verified: true
});

/** 以 `actor` 在工作台上执行一条协作命令，幂等键每次都是新的。 */
export const operation = (
  commands: CommandExecutor,
  actor: Identity,
  workspace: { readonly teamId: string; readonly appId: string },
  data: Record<string, unknown>
): ReturnType<CommandExecutor['operation']> =>
  commands.operation(actor, workspace.teamId, workspace.appId, { operationId: randomUUID(), ...data } as Command);
