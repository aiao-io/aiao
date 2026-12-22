/**
 * @fileoverview 平台命令事件的归一（ADMIN-US-290 阶段 C，构建计划 §4.4、T11）：平台的 `afterCommand` 每条命令只交一次事件，组合命令
 * （一步送审、一键合并、批准并合并、一步转到目标状态）的单步在 `steps` 里，自动合并嵌在批准的 `autoMerge` 里，审核中推送重算的候选挂在上传的
 * `regenerated` 上。Admin 的扩展（`team-extension.ts`）与阶段 C 的命令入口写附表、通知与审计时只认平的列表：合并、候选、审核与
 * 自动合并的失效各一张。只认 `create`、`merge` 的写法会漏掉组合命令里的这些步骤（故事技术笔记「扩展事件」）。
 *
 * 每个函数都对 `command` 做穷尽的 `switch`、以 `never` 收尾：平台加了新的事件种类，这里编译不过，不会悄悄漏掉。
 */
import type { TeamAutoMergeLapse, TeamCandidate } from '@aiao/rx-plugin-team';
import type { TeamCommandEvent, TeamRecordDelta } from '@aiao/rx-plugin-team/server';

/** 组合命令之外的单步事件：组合命令拆开之后剩下的就是它们。 */
export type TeamStepEvent = Exclude<
  TeamCommandEvent,
  { readonly command: 'submit' | 'merge_branch' | 'approve_merge' | 'transition' }
>;
/** 一次合并（直接合并、组合命令里的合并、自动合并）。 */
export type TeamMergeEvent = Extract<TeamCommandEvent, { readonly command: 'merge' }>;
/** 一次审核（批准、要求修改、撤销；批准并合并里的批准）。 */
export type TeamReviewEvent = Extract<TeamCommandEvent, { readonly command: 'review' }>;

/**
 * 一份新候选：直接生成或组合命令里生成的（`candidate`），或审核中推送在上传里重算的（`regenerated`，US-339）。
 */
export interface TeamCandidateMade {
  readonly via: 'candidate' | 'regenerated';
  readonly pullId: string;
  /** 之前的当前候选；第一次生成为 `null` */
  readonly previous: TeamCandidate | null;
  readonly candidate: TeamCandidate;
  /** 新候选的结果相对主干头的增量 */
  readonly delta: TeamRecordDelta;
  /** 共同起点之后到来源头的任务提交 */
  readonly sideCommitIds: readonly string[];
}

/** 一次自动合并的失效（批准到位时复核不过，US-338）。 */
export interface TeamLapseMade {
  readonly pullId: string;
  readonly lapse: TeamAutoMergeLapse;
}

/** 新的事件种类：编译期就报出来，运行期走到这里说明平台交出了这份代码不认识的事件。 */
function unknownEvent(event: never): never {
  throw new Error(`unknown team command event: ${JSON.stringify(event)}`);
}

/**
 * 一条事件拆成的单步，按执行的先后：组合命令展开 `steps`（单步本身不再嵌套组合命令，照样递归展开），批准触发了自动合并时在批准之后
 * 接上那次合并；其余事件就是它自己一步。一步转到目标状态而 PR 已经是那个状态时一步都没有（平台后续 P-E5）。
 *
 * @param event - `afterCommand` 拿到的事件
 * @returns 单步事件
 */
export function stepsOf(event: TeamCommandEvent): TeamStepEvent[] {
  switch (event.command) {
    case 'submit':
    case 'merge_branch':
    case 'approve_merge':
    case 'transition':
      return event.steps.flatMap(stepsOf);
    case 'review':
      return event.autoMerge?.outcome === 'merged' ? [event, event.autoMerge.merge] : [event];
    case 'upload':
    case 'create':
    case 'candidate':
    case 'merge':
    case 'close':
    case 'reopen':
    case 'auto_merge':
    case 'edit':
    case 'draft':
    case 'retarget':
    case 'policy':
    case 'schema':
      return [event];
    default:
      return unknownEvent(event);
  }
}

/** 一个单步里的合并；不是合并为空。 */
function mergeIn(step: TeamStepEvent): TeamMergeEvent[] {
  switch (step.command) {
    case 'merge':
      return [step];
    case 'upload':
    case 'create':
    case 'candidate':
    case 'review':
    case 'close':
    case 'reopen':
    case 'auto_merge':
    case 'edit':
    case 'draft':
    case 'retarget':
    case 'policy':
    case 'schema':
      return [];
    default:
      return unknownEvent(step);
  }
}

/** 一个单步里的新候选；没有为空。 */
function candidateIn(step: TeamStepEvent): TeamCandidateMade[] {
  switch (step.command) {
    case 'candidate': {
      const { previous, delta, sideCommitIds, result } = step;
      return [{ via: 'candidate', pullId: step.before.pullId, previous, candidate: result, delta, sideCommitIds }];
    }
    case 'upload': {
      const regenerated = step.regenerated;
      if (regenerated === undefined) return [];
      const { pull, previous, candidate, delta, sideCommitIds } = regenerated;
      return [{ via: 'regenerated', pullId: pull.pullId, previous, candidate, delta, sideCommitIds }];
    }
    case 'create':
    case 'merge':
    case 'review':
    case 'close':
    case 'reopen':
    case 'auto_merge':
    case 'edit':
    case 'draft':
    case 'retarget':
    case 'policy':
    case 'schema':
      return [];
    default:
      return unknownEvent(step);
  }
}

/** 一个单步里的审核；不是审核为空。 */
function reviewIn(step: TeamStepEvent): TeamReviewEvent[] {
  switch (step.command) {
    case 'review':
      return [step];
    case 'upload':
    case 'create':
    case 'candidate':
    case 'merge':
    case 'close':
    case 'reopen':
    case 'auto_merge':
    case 'edit':
    case 'draft':
    case 'retarget':
    case 'policy':
    case 'schema':
      return [];
    default:
      return unknownEvent(step);
  }
}

/**
 * 一条事件里的全部合并：直接合并、一键合并与批准并合并里的合并、最后一个批准触发的自动合并，按执行的先后。
 *
 * @param event - `afterCommand` 拿到的事件
 * @returns 合并事件（带主干内容的改动与回执）
 */
export function mergesOf(event: TeamCommandEvent): TeamMergeEvent[] {
  return stepsOf(event).flatMap(mergeIn);
}

/**
 * 一条事件里的全部新候选：直接生成、一步送审与一键合并里生成的，以及审核中推送在上传里重算的。
 *
 * @param event - `afterCommand` 拿到的事件
 * @returns 新候选
 */
export function candidatesOf(event: TeamCommandEvent): TeamCandidateMade[] {
  return stepsOf(event).flatMap(candidateIn);
}

/**
 * 一条事件里的全部审核：直接审核与批准并合并里的批准。
 *
 * @param event - `afterCommand` 拿到的事件
 * @returns 审核事件
 */
export function reviewsOf(event: TeamCommandEvent): TeamReviewEvent[] {
  return stepsOf(event).flatMap(reviewIn);
}

/**
 * 一条事件里自动合并的失效：批准到位时复核开启者或来源不过、平台清掉了开启状态（只有批准事件会带）。
 *
 * @param event - `afterCommand` 拿到的事件
 * @returns 失效
 */
export function lapsesOf(event: TeamCommandEvent): TeamLapseMade[] {
  return reviewsOf(event).flatMap(review =>
    review.autoMerge?.outcome === 'lapsed' ? [{ pullId: review.pull.pullId, lapse: review.autoMerge.lapse }] : []
  );
}
