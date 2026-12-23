/**
 * @fileoverview 部署登记数据模式，与平台执行一步之后广播用的差异（ADMIN-US-290，构建计划 C12、C19、X23）。部署命令行（`bootstrap.ts`）与
 * 端到端夹具经 `repository.registerSchema()` 登记；成员的会话不能登记数据模式。
 */
import { deployTeamSchema, pgTeamBoundDatabase, TeamCommitError } from '@aiao/rx-plugin-team/server';
import type { PoolClient } from 'pg';
import { uuidv7 } from '../commit.js';
import { demand, type Command, type Environment, type Identity, type PullRequest, type Workspace } from '../model.js';
import { replayReceipt, settle, type EngineOptions } from './engine.js';
import { PgCommitStore } from './pg-store.js';
import { PgWorkspaceLoader, PgWorkspaceWriter } from './pg-workspace.js';
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { adminTrunk } from './repository.js';
import { reportedViolations, schemaViolations } from './schemas.js';
import { stateChanges, type WorkspaceChanges } from './state-changes.js';
import { adminErrorOf } from './team-errors.js';
import { schemaGuards } from './team-rules.js';
import { teamSchemaOf } from './team-schema.js';

/** {@link deploySchema} 的上下文：事务里的连接、部署身份与工作台。 */
export interface SchemaDeployRun {
  readonly client: PoolClient;
  /** 部署身份 `deploy:<发布标识>`（`deploy` 字段是发布标识） */
  readonly user: Identity;
  readonly teamId: string;
  readonly appId: string;
  readonly options: EngineOptions;
}

/**
 * 部署登记新版本的数据模式（ADMIN-US-246 AC#4、AC#5，ADMIN-US-290 构建计划 C12、§4.6），在调用方开好的事务里：
 * 1. 平台的团队行锁（与平台的部署登记、变更请求命令同一把），读 Admin 的回执（同一发布重跑按回执交回）；
 * 2. Admin 的守卫（只放行部署身份、预期版本、清单格式、版本递增）与 Admin 对主干全部记录的检查（不满足以 `checks` 拒绝，前 100 条与总数）；
 * 3. 经平台的 `deployTeamSchema()`（绑在这个事务上，部署身份，主干 `shared`）升到新版本，再写 `schema_meta`；
 * 4. 收尾同命令入口：审计、回执、修订号加一，广播 `schema` 与 `audit`。
 *
 * @param run - 上下文
 * @param command - 数据模式命令（操作 ID 由发布标识与编号派生）
 * @returns `{ schemaVersion }`
 */
export async function deploySchema(
  run: SchemaDeployRun,
  command: Extract<Command, { type: 'schema' }>
): Promise<Record<string, unknown>> {
  const { client, user } = run;
  const env: Environment = { now: Date.now(), id: uuidv7 };
  const partition = { teamId: run.teamId, appId: run.appId };
  const loader = new PgWorkspaceLoader(client, run.teamId, run.appId);
  demand(await loader.workbench(), 'not_found', '工作台不存在', { workspace: `${run.teamId}/${run.appId}` });
  await loader.lockTeam();
  if (await loader.receipt(command.operationId, env.now))
    return replayReceipt(loader.state, user, command, loader.state.receipts[command.operationId]);
  const before = structuredClone(loader.state);
  const schema = schemaGuards(before, user, command);
  const found = schemaViolations(schema, await new PgCommitStore(client, run.teamId, run.appId).shared());
  demand(!found.length, 'checks', '主干数据不符合新的数据模式', {
    checks: found.slice(0, reportedViolations),
    total: found.length
  });
  try {
    await deployTeamSchema({
      database: pgTeamBoundDatabase(client, () => undefined),
      partition,
      deployId: user.id,
      schema: teamSchemaOf(schema),
      trunk: adminTrunk
    });
  } catch (error) {
    if (!(error instanceof TeamCommitError) || error.code === 'unavailable') throw error;
    throw adminErrorOf(error, { command: 'schema', current: before.schemaVersion });
  }
  await client.query(
    'INSERT INTO admin_private.schema_meta(team_id, app_id, version, manifest) VALUES ($1, $2, $3, $4)',
    [run.teamId, run.appId, schema.schemaVersion, JSON.stringify(schema)]
  );
  const after = new PgWorkspaceLoader(client, run.teamId, run.appId);
  if (!(await after.workbench())) throw new Error(`workbench ${run.teamId}/${run.appId} vanished during the deploy`);
  const next = structuredClone(after.state);
  const result = { schemaVersion: schema.schemaVersion };
  const quota = run.options.quota ?? defaultQuota;
  settle({ next, written: 0, usage: before.usage, user, command, result, env, quota });
  const changes = stateChanges(after.state, next);
  const writer = new PgWorkspaceWriter(client, run.teamId, run.appId, {
    actorId: user.id,
    operationId: command.operationId,
    quota
  });
  await writer.save(changes, noEffects(), env.now, signalOf(before, after.state, changes));
  return result;
}

/** Admin 变更请求里平台持有的与附表里的字段：两边任一变了就算这条变更请求改了（广播的 `prs` 类别）。 */
const prPrint = (pr: PullRequest) =>
  JSON.stringify([
    pr.taskId,
    pr.title,
    pr.description,
    pr.status,
    pr.revision,
    pr.candidateId,
    pr.subscribers,
    pr.autoMerge
  ]);

/**
 * 广播按哪份差异算（构建计划 C19，与现行的广播相同）：Admin 自己写的行（通知、审计、订阅者、讨论），加上平台那一步改到的行——新建与改了的
 * 变更请求、新的候选与审核、分支头与新登记的分支、主干头、策略与数据模式。
 *
 * @param before - 平台那一步执行之前的状态
 * @param after - 执行之后重读的状态
 * @param admin - Admin 自己写的行
 * @returns 广播用的差异
 */
export function signalOf(before: Workspace, after: Workspace, admin: WorkspaceChanges): WorkspaceChanges {
  const prs = Object.values(after.prs);
  const created = prs.filter(item => !Object.hasOwn(before.prs, item.id));
  const updated = prs.filter(
    item => Object.hasOwn(before.prs, item.id) && prPrint(before.prs[item.id]) !== prPrint(item)
  );
  const known = new Set(before.reviews.map(item => item.id));
  const tasks = Object.values(after.tasks);
  return {
    ...admin,
    policy: JSON.stringify(before.policy) === JSON.stringify(after.policy) ? null : after.policy,
    schema: before.schemaVersion === after.schemaVersion ? null : after.schema,
    tasks: tasks.filter(item => !Object.hasOwn(before.tasks, item.id)),
    heads: Object.fromEntries(
      tasks
        .filter(item => Object.hasOwn(before.tasks, item.id) && before.tasks[item.id].head !== item.head)
        .map(item => [item.id, { from: before.tasks[item.id].head, to: item.head }])
    ),
    shared: before.head === after.head ? null : { from: before.head, to: after.head },
    prs: {
      created,
      updated: [...updated, ...admin.prs.updated.filter(item => !updated.some(pr => pr.id === item.id))]
    },
    candidates: Object.values(after.candidates).filter(item => !Object.hasOwn(before.candidates, item.id)),
    reviews: after.reviews.filter(item => !known.has(item.id))
  };
}
