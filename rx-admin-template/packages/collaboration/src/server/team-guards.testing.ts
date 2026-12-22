/**
 * @fileoverview 一条 Admin 命令在平台的钩子 `beforePullCommand` 眼里的样子（ADMIN-US-290 阶段 E2，T19）：按翻译层翻成平台的请求、经平台的
 * 解析，再配上目标变更请求此刻的行。平台后续 P-E2、P-E5 合进来之前由测试拼出，内存与 PostgreSQL 两处的用例共用。
 */
import type { TeamPull } from '@aiao/rx-plugin-team';
import {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamCandidateCommand,
  parseTeamMergeCommand,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamReviewCommand,
  parseTeamSubmitCommand,
  type TeamJsonObject
} from '@aiao/rx-plugin-team/server';
import { teamRequestOf, type TeamCommandCall, type TeamRequestFacts } from '../team-commands/request.js';
import type { FinishedPullCommand } from './team-finish.js';
import type { PullCommandCheck } from './team-guards.js';

/** 上移命令的金样里守卫之外给出的拒绝，写成 `<命令>/<错误码>/<说明>`：平台那一步（生成预览之后）、目录触发器，与发送之前的翻译。 */
export const afterGuards: readonly string[] = [
  'candidate/conflict/还有未解决的冲突',
  'candidate/stale/冲突位置已变化，请刷新预览',
  'merge_branch/conflict/与主干有同字段冲突：先更新分支，再合并到主干',
  'merge_branch/checks/合并之后有检查不通过：修改后再推送，或先更新分支',
  'merge_branch/empty/分支上的修改已全部在主干上，没有可合并的修改',
  'merge_branch/invalid/公开商品的售价超出范围：最多 10 位整数、2 位小数',
  'merge_branch/invalid/商品的记录标识必须是规范的小写 UUID'
];
/** 没有阶段却保留批准：翻译总把它写成关，平台的请求里不会同时出现（写法同 {@link afterGuards}）。 */
export const translatedAway: readonly string[] = ['policy/invalid/需要审核时才能开启保留批准'];

/** 平台客户端的每个方法对应的平台命令名与请求体的解析；一步转换是平台后续 P-E5，这里还没有它的解析。 */
const platformCalls: Readonly<
  Record<
    Exclude<TeamCommandCall, 'upload'>,
    readonly [name: PullCommandCheck['name'], parse: ((body: unknown) => object) | null]
  >
> = {
  create: ['create', parseTeamPullCreateCommand],
  submit: ['submit', parseTeamSubmitCommand],
  mergeBranch: ['merge_branch', parseTeamSubmitCommand],
  transition: ['transition', null],
  generateCandidate: ['candidate', parseTeamCandidateCommand],
  review: ['review', parseTeamReviewCommand],
  merge: ['merge', parseTeamMergeCommand],
  approveAndMerge: ['approve_merge', parseTeamApproveMergeCommand],
  autoMerge: ['auto_merge', parseTeamAutoMergeCommand],
  setPolicy: ['policy', parseTeamPolicyCommand]
};

/**
 * 命令指向的变更请求。
 *
 * @param sent - Admin 命令
 * @returns 它的标识（送审是选定的那个，未必已经有）；没有指向的为 `null`
 */
export const targetOf = (sent: FinishedPullCommand): string | null =>
  'prId' in sent ? sent.prId
  : sent.type === 'submit' ? sent.id
  : null;

/**
 * 一条 Admin 命令在平台的钩子眼里的样子。
 *
 * @param sent - Admin 命令
 * @param facts - 翻译之前先读的平台状态
 * @param pull - 目标变更请求此刻的行；不在为 `null`
 * @param raw - 不经平台的解析：平台的解析先拒绝它，只看钩子怎么判
 * @returns 平台交给钩子的命令
 * @throws CollaborationError 翻译时就拒绝了，请求没有发出去
 * @throws TeamCommitError 平台的解析拒绝
 */
export async function checkOf(
  sent: FinishedPullCommand,
  facts: TeamRequestFacts,
  pull: TeamPull | null,
  raw = false
): Promise<PullCommandCheck> {
  const { call, body } = await teamRequestOf(sent, facts);
  if (call === 'upload') throw new Error('an upload is not a pull command');
  const [name, parse] = platformCalls[call];
  // 平台后续 P-E2 起每种命令的解析都收 meta，原样留着；在那之前有几种不收，解析之后再放回去
  const { meta, ...fields } = body;
  const parsed = raw || parse === null ? fields : parse(fields);
  return {
    name,
    input: structuredClone({ ...parsed, meta }) as unknown as TeamJsonObject,
    pull: call === 'submit' ? null : structuredClone(pull)
  };
}
