/**
 * 集成用例的平台路线（ADMIN-US-290 阶段 E2）：录制上下文（`command-golden.testing.ts` 的 {@link GoldenContext}）照旧收 Admin 的命令，
 * 13 种上移命令翻成平台的请求、经平台的命令入口（`teamCommitHandler` 装 Admin 的命令扩展 {@link adminCommandExtension}）执行，平台的
 * 回答翻回 Admin 的形状（成功取结果的 `extension`，拒绝取 `ext:<码>` 的 Admin 错误）；Admin 专属命令照旧经 Admin 的命令入口。阶段 C
 * 的金样与场景因此原样核对阶段 E2 的服务端。翻译照客户端的写法（平台 PR 的预期修订号在发之前读平台的）。只给用例用。
 */
import {
  pgTeamDatabase,
  pgTeamStore,
  TeamCommitError,
  teamCommitHandler,
  type TeamCommitPartition
} from '@aiao/rx-plugin-team/server';
import { CollaborationError, type Command } from '../model.js';
import type { GoldenContext } from './command-golden.testing.js';
import { errorResponse } from './handler.js';
import { defaultQuota } from './quota.js';
import { pgAdminCommandApp } from './team-app-store.js';
import { adminCommandExtension } from './team-command-extension.js';
import { adminErrorOf, extensionAdminCodes, liftedCommandTypes } from './team-errors.js';
import { platformResolutionOf, recordIndexOf } from './team-keys.js';
import type { LiftedCommand } from './team-rules.js';

/** 一条平台请求：路径（分区之后的部分）与请求体。 */
interface PlatformRequest {
  readonly path: string;
  readonly body: Record<string, unknown>;
}

const isLifted = (command: Command): command is LiftedCommand =>
  (liftedCommandTypes as readonly string[]).includes(command.type);

/**
 * 平台 PR 的预期修订号：客户端发它读到的平台修订号。用例发的是 Admin 编号的预期修订号（过期的用来核对拒绝），按「落后几个」换到平台的编号：
 * 平台此刻的修订号减去 Admin 此刻与预期之差，过期的命令因此照样过期。
 */
async function pullRevision(
  context: GoldenContext,
  partition: TeamCommitPartition,
  prId: string,
  expected?: number
): Promise<number> {
  const client = await context.db.pool.connect();
  try {
    const pull = await pgTeamStore(client).readPull(partition, prId, false);
    if (pull === null) return 0;
    if (expected === undefined) return pull.revision;
    const { rows } = await client.query<{ revision: number }>(
      'SELECT revision FROM admin_private.pull_meta WHERE team_id = $1 AND app_id = $2 AND pull_id = $3',
      [partition.teamId, partition.appId, prId]
    );
    return pull.revision - ((rows[0]?.revision ?? expected) - expected);
  } finally {
    client.release();
  }
}

/** 平台上这个标识的 PR 是不是打开着的草稿（原地送审草稿经 `ready`）。 */
async function openDraft(context: GoldenContext, partition: TeamCommitPartition, prId: string): Promise<boolean> {
  const client = await context.db.pool.connect();
  try {
    const pull = await pgTeamStore(client).readPull(partition, prId, false);
    return pull !== null && pull.state === 'open' && pull.draft === true;
  } finally {
    client.release();
  }
}

/** Admin 的冲突选择翻成平台的：按任务分支与主干自共同起点以来改到的记录找实体（同阶段 C 的写法）。 */
async function resolutionsOf(
  context: GoldenContext,
  partition: TeamCommitPartition,
  prId: string,
  command: Extract<LiftedCommand, { type: 'candidate' }>
) {
  if (!command.resolutions.length) return [];
  const client = await context.db.pool.connect();
  try {
    const store = pgTeamStore(client);
    const pull = await store.readPull(partition, prId, false);
    const head = pull === null ? null : await store.readHead(partition, pull.sourceRef);
    const chain = head === null ? null : await store.readTaskChain(partition, head, 10_000);
    if (chain === null || chain.kind !== 'mainline')
      return command.resolutions.map(resolution => platformResolutionOf(resolution, recordIndexOf([])));
    const merges = await store.readMainlineAfter(partition, chain.seq);
    const index = recordIndexOf([...chain.commits.flatMap(item => item.units), ...merges.flatMap(item => item.units)]);
    return command.resolutions.map(resolution => platformResolutionOf(resolution, index));
  } finally {
    client.release();
  }
}

/** 一条上移命令翻成平台的请求（客户端的写法）。 */
async function platformRequestOf(
  context: GoldenContext,
  partition: TeamCommitPartition,
  command: LiftedCommand
): Promise<PlatformRequest> {
  const { operationId } = command;
  const pulls = (prId: string, action: string) => `pulls/${encodeURIComponent(prId)}/${action}`;
  switch (command.type) {
    case 'upload':
      return {
        path: 'commits',
        body: {
          operationId,
          ref: `tasks/${command.taskId}`,
          expectedHead: command.register === null ? command.expectedHead : null,
          commits: command.commits,
          // 登记信息按规范的形状发（不带原起点即 null）：Admin 的请求指纹两种写法相同，平台的按原样算
          ...(command.register === null ?
            {}
          : { meta: { register: { ...command.register, originBase: command.register.originBase ?? null } } })
        }
      };
    case 'pr':
      return {
        path: 'pulls',
        body: {
          operationId,
          pullId: command.id,
          sourceRef: `tasks/${command.taskId}`,
          title: command.title,
          description: command.description,
          draft: true
        }
      };
    case 'submit': {
      if (await openDraft(context, partition, command.id))
        return {
          path: pulls(command.id, 'ready'),
          body: {
            operationId,
            expectedRevision: await pullRevision(context, partition, command.id),
            title: command.title,
            description: command.description,
            expectedSourceHead: command.expectedSource
          }
        };
      return {
        path: 'pulls/submit',
        body: {
          operationId,
          pullId: command.id,
          sourceRef: `tasks/${command.taskId}`,
          title: command.title,
          description: command.description,
          expectedSourceHead: command.expectedSource
        }
      };
    }
    case 'merge_branch':
      return {
        path: 'pulls/merge-branch',
        body: {
          operationId,
          sourceRef: `tasks/${command.taskId}`,
          title: command.title,
          description: command.description,
          expectedSourceHead: command.expectedSource
        }
      };
    case 'pr_state': {
      const expectedRevision = await pullRevision(context, partition, command.prId, command.expectedRevision);
      if (command.status === 'closed')
        return { path: pulls(command.prId, 'close'), body: { operationId, expectedRevision } };
      if (command.status === 'draft')
        return { path: pulls(command.prId, 'draft'), body: { operationId, draft: true, expectedRevision } };
      return { path: pulls(command.prId, 'ready'), body: { operationId, expectedRevision } };
    }
    case 'candidate':
      return {
        path: pulls(command.prId, 'candidates'),
        body: {
          operationId,
          expectedRevision: await pullRevision(context, partition, command.prId, command.expectedRevision),
          resolutions: await resolutionsOf(context, partition, command.prId, command)
        }
      };
    case 'review':
      return {
        path: pulls(command.prId, 'reviews'),
        body: {
          operationId,
          verdict: command.decision,
          candidateId: command.candidateId,
          reason: command.reason,
          expectedRevision: command.expectedRevision
        }
      };
    case 'dismiss':
      return {
        path: pulls(command.prId, 'reviews'),
        body: {
          operationId,
          verdict: 'dismiss',
          reviewerId: command.reviewerId,
          reason: command.reason,
          expectedRevision: command.expectedRevision
        }
      };
    case 'merge':
      return {
        path: pulls(command.prId, 'merge'),
        body: {
          operationId,
          candidateId: command.candidateId,
          expectedSourceHead: command.expectedSource,
          expectedTargetHead: command.expectedTarget
        }
      };
    case 'approve_merge':
      return {
        path: pulls(command.prId, 'approve-merge'),
        body: {
          operationId,
          candidateId: command.candidateId,
          expectedRevision: command.expectedRevision,
          reason: command.reason,
          expectedSourceHead: command.expectedSource,
          expectedTargetHead: command.expectedTarget
        }
      };
    case 'auto_merge':
      return {
        path: pulls(command.prId, 'auto-merge'),
        body: {
          operationId,
          enabled: command.enabled,
          expectedRevision: await pullRevision(context, partition, command.prId, command.expectedRevision)
        }
      };
    case 'policy': {
      const client = await context.db.pool.connect();
      const workbench = await pgTeamStore(client)
        .readWorkbench(partition)
        .finally(() => client.release());
      const previous = workbench?.policy.keepApprovals ?? false;
      return {
        path: 'workbench/policy',
        body: {
          operationId,
          expectedRevision: command.expectedVersion,
          policy: {
            stages: command.stages.map(({ id, name, minimum, reviewers, after }) => ({
              id,
              name,
              minimum,
              reviewers,
              after
            })),
            keepApprovals: command.stages.length > 0 && (command.keepApprovals ?? previous),
            mergeMethod: 'squash'
          }
        }
      };
    }
    case 'schema':
      return { path: 'workbench/schema', body: { operationId, schema: command.schema } };
    default:
      return unknownCommand(command);
  }
}

function unknownCommand(command: never): never {
  throw new Error(`unknown lifted command ${JSON.stringify(command)}`);
}

const isExtensionCode = (code: string) => (extensionAdminCodes as readonly string[]).includes(code);

/** 平台的拒绝翻回 Admin 的错误：`ext:<码>` 的直接取，别的经封闭表（只有命令名可用作详情）。 */
function adminFailureOf(status: number, body: Record<string, unknown>, command: LiftedCommand): CollaborationError {
  const code = String(body['error']);
  const message = String(body['message'] ?? '');
  const details = (body['details'] ?? {}) as Record<string, unknown>;
  const problem = details['problem'];
  if (typeof problem === 'string' && problem.startsWith('ext:') && isExtensionCode(problem.slice(4))) {
    const rest = Object.fromEntries(Object.entries(details).filter(([key]) => key !== 'problem'));
    return new CollaborationError(problem.slice(4), message, rest);
  }
  // 平台在扩展之前就拒绝的（会话登记数据模式）：客户端照 Admin 的说明交出
  if (problem === 'schema_deploy_only') return new CollaborationError('forbidden', '数据模式只由部署登记');
  try {
    return adminErrorOf(new TeamCommitError(code as never, message, details), { command: command.type });
  } catch {
    return new CollaborationError(status >= 500 ? 'internal' : code, message, details);
  }
}

/**
 * 平台路线的录制上下文：在 `base` 的 Admin 命令入口前面接一层，上移命令改经平台的命令入口。
 *
 * @param base - Admin 命令入口的录制上下文（`goldenContext()`）
 * @returns 收 Admin 命令、上移命令经平台执行的录制上下文
 */
export function teamRouteContext(base: GoldenContext): GoldenContext {
  const platform = teamCommitHandler({
    database: pgTeamDatabase(base.db.pool, {}, sql => pgAdminCommandApp(sql)),
    extension: adminCommandExtension({ quota: defaultQuota }),
    verifier: {
      verify: async token => {
        const found = base.tokens.get(token);
        if (!found) throw new TeamCommitError('unauthenticated', '请登录');
        return { sub: found.id };
      }
    },
    origins: [],
    regenerateOnPush: true,
    deployOnlySchema: true,
    onError: error => {
      console.error(error);
    }
  });
  return {
    ...base,
    handler: async request => {
      const url = new URL(request.url);
      const [, teamId, appId] = url.pathname.split('/').filter(Boolean);
      const command = (await request.clone().json()) as Command;
      if (!isLifted(command)) return base.handler(request);
      const partition = { teamId, appId };
      let sent: PlatformRequest;
      try {
        sent = await platformRequestOf(base, partition, command);
      } catch (error) {
        // 客户端翻译时就认出的错误（冲突选择对不上冲突位置）：不发请求，同客户端
        if (error instanceof CollaborationError) return errorResponse(error);
        throw error;
      }
      const authorization = request.headers.get('authorization');
      const response = await platform(
        new Request(`http://golden.test/teams/${teamId}/apps/${appId}/${sent.path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) },
          body: JSON.stringify(sent.body)
        })
      );
      const body = (await response.json()) as Record<string, unknown>;
      if (response.ok) return Response.json(body['extension'] ?? {}, { status: 200 });
      return errorResponse(adminFailureOf(response.status, body, command));
    }
  };
}
