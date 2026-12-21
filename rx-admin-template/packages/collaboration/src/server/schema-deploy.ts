/**
 * @fileoverview 部署登记新版本的数据模式（ADMIN-US-246 AC#4、AC#5，ADMIN-US-290 构建计划 C12、§4.6）：只由部署命令行经
 * `repository.ts` 的 `registerSchema()` 调用，执行者是部署身份；成员的会话里没有这条命令（命令入口与平台命令入口都不收，数据模式只由部署登记）。
 */
import { deployTeamSchema, pgTeamBoundDatabase, TeamCommitError } from '@aiao/rx-plugin-team/server';
import type { PoolClient } from 'pg';
import { uuidv7 } from '../commit.js';
import { demand, type Command, type Environment, type Identity } from '../model.js';
import { replayReceipt, settle, type EngineOptions } from './engine.js';
import { PgCommitStore } from './pg-store.js';
import { PgWorkspaceLoader, PgWorkspaceWriter } from './pg-workspace.js';
import { noEffects } from './plan.js';
import { defaultQuota } from './quota.js';
import { adminTrunk } from './repository.js';
import { reportedViolations, schemaViolations } from './schemas.js';
import { signalOf, stateChanges } from './state-changes.js';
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
