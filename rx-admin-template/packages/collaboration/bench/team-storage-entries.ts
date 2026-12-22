/**
 * `team-storage.bench.ts` 发命令的执行路径（ADMIN-US-290 构建计划 §8、T57）。都经同一个组合入口（`compositeHandler()`，装配同
 * `runtime.ts`），在进程内调用，不含网络：
 * - `permanent`：Admin 自己的十六种发到 Admin 的命令入口；走平台的十三种由共用的翻译层翻成平台的请求（`command-driver.ts`），发到
 *   `/teams`，平台的引擎挂着常设扩展（`adminTeamExtension()`、`adminTeamDatabase()`）；
 * - `stage-c`：全部发到 Admin 的命令入口，走平台的十三种由阶段 C 的包装（`lifted-commands.ts`）执行。只为与 `permanent` 在同一台机器上
 *   比较，随旧入口一起在 E2-10 删掉。
 *
 * 翻译与翻译之前读平台的状态是浏览器做的，不算进命令的耗时（{@link CommandEntry.prepare}）；读状态的那次请求另由 `read` 计。
 */
import type { Command } from '../src/model.js';
import { adminReplyOf, entryReads, entryRequestOf } from '../src/server/command-driver.js';
import {
  tokenOf,
  type Answer,
  type Bench,
  type GoldenContext,
  type Person
} from '../src/server/command-golden.testing.js';

/** 执行路径的名字。 */
export type EntryName = 'permanent' | 'stage-c';

/** 一条执行路径。 */
export interface CommandEntry {
  /**
   * 准备一条命令，什么都还没写。
   *
   * @param actor - 调用者
   * @param command - Admin 命令，带幂等键
   * @returns 发出它，交回命令入口写法的响应；要计时的就是这一步
   */
  readonly prepare: (actor: Person, command: Command) => Promise<() => Promise<Answer>>;
}

/** 翻译之前读一次平台的状态：调用方据此计时。 */
export type StateRead = (read: () => Promise<Answer>) => Promise<Answer>;

/** 向组合入口发一个请求：有请求体时是 `POST`。 */
async function call(handler: GoldenContext['handler'], actor: Person, path: string, body?: object): Promise<Answer> {
  const headers = { authorization: `Bearer ${tokenOf(actor)}`, 'content-type': 'application/json' };
  const init = body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) };
  const response = await handler(new Request(`http://bench.test${path}`, init));
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

/**
 * 建出一条执行路径。
 *
 * @param name - 见文件说明
 * @param context - 组合入口的上下文（`compositeGoldenContext()`）
 * @param bench - 工作台
 * @param read - 怎么计翻译之前读平台状态的那次请求
 * @returns 执行路径
 */
export function commandEntry(name: EntryName, context: GoldenContext, bench: Bench, read: StateRead): CommandEntry {
  const { handler } = context;
  const workspace = { teamId: bench.teamId, appId: bench.appId };
  const commands = `/workspaces/${bench.teamId}/${bench.appId}/commands`;
  if (name === 'stage-c') return { prepare: async (actor, command) => () => call(handler, actor, commands, command) };
  return {
    prepare: async (actor, command) => {
      const reads = entryReads(workspace, path => read(() => call(handler, actor, path)));
      // 推送都是首次登记，云端还没有这条分支
      const { path, body } = await entryRequestOf(workspace, command, reads, { refHead: null });
      return async () => adminReplyOf(command, await call(handler, actor, path, body));
    }
  };
}
