/**
 * @fileoverview 在本进程里执行命令（ADMIN-US-290 阶段 E2，构建计划 §8、T55）：基准造数、量「服务端耗时（含事务，不含 HTTP）」时用。Admin 自己
 * 的十六种照旧交给仓储，走平台的十三种交给平台的引擎，选项同命令入口装配的那一份。生产环境不用。
 */
import {
  approveAndMergeTeamPull,
  createTeamPull,
  generateTeamCandidate,
  mergeTeamBranch,
  mergeTeamPull,
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamCandidateCommand,
  parseTeamCommitUpload,
  parseTeamMergeCommand,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamPullTransitionCommand,
  parseTeamReviewCommand,
  parseTeamSubmitCommand,
  readTeamPull,
  readTeamWorkbench,
  reviewTeamPull,
  setTeamAutoMerge,
  setTeamMergePolicy,
  submitTeamPull,
  transitionTeamPull,
  uploadTeamCommits,
  type TeamCommitPartition,
  type TeamPullContext,
  type TeamPullDatabase,
  type TeamServerExtension
} from '@aiao/rx-plugin-team/server';
import type { Pool } from 'pg';
import type { Command, Identity } from '../model.js';
import { teamRequestOf, type TeamCommandCall } from '../team-commands/request.js';
import { adminResultOf } from '../team-commands/result.js';
import { factsOf, isTeamCommand, refusing, registered, type TeamStateReads } from './command-driver.js';
import { defaultQuota } from './quota.js';
import { CollaborationRepository } from './repository.js';
import type { AdminAppStore } from './team-app-store.js';
import { adminTeamDatabase } from './team-database.js';
import { adminTeamExtension } from './team-extension.js';

/** 执行 Admin 命令的一方：仓储与 {@link LocalCommands} 都是，造数与计时的代码不必知道是哪一个。 */
export interface CommandExecutor {
  /**
   * 执行一条命令。
   *
   * @param user - 调用者
   * @param teamId - 团队
   * @param appId - 应用
   * @param command - 命令，带幂等键
   * @returns Admin 的结果，被拒时抛出 `CollaborationError`
   */
  operation(user: Identity, teamId: string, appId: string, command: Command): Promise<Record<string, unknown>>;
}

/** {@link LocalCommands} 的装配项。 */
export interface LocalCommandOptions<X> {
  /** 执行 Admin 自己的命令的仓储 */
  readonly repository: CommandExecutor;
  /** 平台引擎的存储 */
  readonly database: TeamPullDatabase<X>;
  /** 平台事务里的 Admin 扩展 */
  readonly extension: TeamServerExtension<X>;
}

/** 平台引擎的一步：先照处理函数读完请求体之后那样解析，交回真正的执行。 */
type EngineStep = <X>(context: TeamPullContext<X>, pullId: string, body: unknown) => () => Promise<object>;

/** 推送；审核中的推送当场重算预览，同命令入口。 */
const upload: EngineStep = (context, _pullId, body) => {
  const { database, userId, extension } = context;
  const command = parseTeamCommitUpload(context.partition, body);
  return () => uploadTeamCommits(database, userId, command, { extension, regenerateOnPush: true });
};

/** 每种平台请求由引擎的哪个函数执行：只分发，不改请求。 */
const engine: Readonly<Record<TeamCommandCall, EngineStep>> = {
  upload,
  create: (context, _pullId, body) => {
    const command = parseTeamPullCreateCommand(body);
    return () => createTeamPull(context, command);
  },
  submit: (context, _pullId, body) => {
    const command = parseTeamSubmitCommand(body);
    return () => submitTeamPull(context, command);
  },
  mergeBranch: (context, _pullId, body) => {
    const command = parseTeamSubmitCommand(body);
    return () => mergeTeamBranch(context, command);
  },
  transition: (context, pullId, body) => {
    const command = parseTeamPullTransitionCommand(body);
    return () => transitionTeamPull(context, pullId, command);
  },
  generateCandidate: (context, pullId, body) => {
    const command = parseTeamCandidateCommand(body);
    return () => generateTeamCandidate(context, pullId, command);
  },
  review: (context, pullId, body) => {
    const command = parseTeamReviewCommand(body);
    return () => reviewTeamPull(context, pullId, command);
  },
  merge: (context, pullId, body) => {
    const command = parseTeamMergeCommand(body);
    return () => mergeTeamPull(context, pullId, command);
  },
  approveAndMerge: (context, pullId, body) => {
    const command = parseTeamApproveMergeCommand(body);
    return () => approveAndMergeTeamPull(context, pullId, command);
  },
  autoMerge: (context, pullId, body) => {
    const command = parseTeamAutoMergeCommand(body);
    return () => setTeamAutoMerge(context, pullId, command);
  },
  setPolicy: (context, _pullId, body) => {
    const command = parseTeamPolicyCommand(body);
    return () => setTeamMergePolicy(context, command);
  }
};

/** 路径 `pulls/<标识>/<动作>` 里的标识；路径里没有标识的几种用不到。 */
const pullIdOf = (path: string) => decodeURIComponent(path.split('/').at(1) ?? '');

/**
 * 在本进程里执行命令：Admin 自己的命令交给仓储，走平台的翻成平台请求交给平台的引擎，结果与错误都是 Admin 的写法。
 *
 * 分两步：{@link LocalCommands.prepare} 读平台的状态、翻译并解析请求，交回的函数只执行引擎的那一笔事务。命令入口的解析与浏览器的翻译本来就
 * 不在「服务端耗时（含事务，不含 HTTP）」里，要计时的调用方只计第二步。
 *
 * @example
 * ```ts
 * const local = localCommands(pool);
 * const execute = await local.prepare(admin, teamId, appId, command); // 不计时
 * const started = performance.now();
 * const { head } = await execute();
 * ```
 */
export class LocalCommands<X> implements CommandExecutor {
  /** @param options - 见 {@link LocalCommandOptions} */
  constructor(private readonly options: LocalCommandOptions<X>) {}

  /**
   * 以某个用户从平台的存储读翻译要用的状态（不经扩展：只用到修订号、预览与主干保护）。
   *
   * @param user - 调用者
   * @param workspace - 工作台
   */
  reads(user: Identity, { teamId, appId }: TeamCommitPartition): TeamStateReads {
    const context = { database: this.options.database, userId: user.id, partition: { teamId, appId } };
    return {
      pull: pullId => readTeamPull(context, pullId),
      workbench: async () => registered(context.partition, await readTeamWorkbench(context))
    };
  }

  /**
   * 准备一条命令：翻译与解析都做完，什么都还没写。
   *
   * @param user - 调用者
   * @param teamId - 团队
   * @param appId - 应用
   * @param command - 命令，带幂等键
   * @returns 执行它：交回 Admin 的结果，被拒时抛出 `CollaborationError`
   * @throws CollaborationError 没有请求可发，见 `entryRequestOf()`
   */
  async prepare(
    user: Identity,
    teamId: string,
    appId: string,
    command: Command
  ): Promise<() => Promise<Record<string, unknown>>> {
    const { repository, database, extension } = this.options;
    if (!isTeamCommand(command)) return () => repository.operation(user, teamId, appId, command);
    const partition = { teamId, appId };
    const refused = refusing(command);
    const facts = await factsOf(command, this.reads(user, partition), {}).catch(refused);
    const { call, path, body } = await teamRequestOf(command, facts);
    const context: TeamPullContext<X> = { database, extension, userId: user.id, partition };
    // 引擎解析的是命令入口读到的 JSON：没有取值的键不在里面
    const execute = engine[call](context, pullIdOf(path), JSON.parse(JSON.stringify(body)));
    return async () => adminResultOf(command.type, await execute().catch(refused));
  }

  /** {@inheritDoc CommandExecutor.operation} */
  async operation(user: Identity, teamId: string, appId: string, command: Command): Promise<Record<string, unknown>> {
    const execute = await this.prepare(user, teamId, appId, command);
    return execute();
  }
}

/**
 * 一个库上的 {@link LocalCommands}：仓储、平台的事务与 Admin 的扩展同命令入口装配的那一份，配额取部署级的默认值。
 *
 * @param pool - 连接池；基准以迁移所有者连接
 * @returns 在本进程里执行命令
 */
export function localCommands(pool: Pool): LocalCommands<AdminAppStore> {
  return new LocalCommands({
    repository: new CollaborationRepository(pool, { quota: defaultQuota }),
    database: adminTeamDatabase(pool),
    extension: adminTeamExtension({ quota: defaultQuota })
  });
}
