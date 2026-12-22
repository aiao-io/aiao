/**
 * @fileoverview 平台扩展的几个钩子共用的读法与翻译（ADMIN-US-290 阶段 C、E2）：分支引用与分支标识、工作台与分支的 Admin 行、当前的数据模式
 * 清单，以及平台的上传翻成 Admin 的上传命令。都只读；按设计必在的行缺了按内部错误抛出，不补默认值。
 */
import type {
  TeamCommitPartition,
  TeamCommitUploadCommand,
  TeamHookReads,
  TeamJsonObject
} from '@aiao/rx-plugin-team/server';
import { commitJsonOf } from '../commit.js';
import { CollaborationError, type CommitMeta, type SchemaManifest } from '../model.js';
import { taskRef } from '../team-commands/request.js';
import type { AdminAppStore, TeamTaskRow } from './team-app-store.js';
import { adminMessages, refusalOf } from './team-errors.js';

/** 上传的规则读得到的平台内容：钩子的读法去掉重算候选的那一种（上传用不到）。 */
export type UploadRuleReads = Omit<TeamHookReads, 'readCandidateDelta'>;

/**
 * 平台存下的提交翻成 Admin 的元数据（版本链核对读它）。
 *
 * @param record - 平台交回的提交记录
 * @returns 元数据，不含变更单元
 */
export const commitMetaOf = (record: Awaited<ReturnType<TeamHookReads['readCommitRecords']>>[number]): CommitMeta => ({
  id: record.commitId,
  parentIds: [...record.parentIds],
  kind: record.kind,
  authorId: record.authorId,
  message: record.message,
  createdAt: record.createdAt.toISOString(),
  contentFingerprint: record.contentFingerprint
});

/**
 * 引用对应的分支标识；不是 Admin 的分支即「请求字段不合法」。
 *
 * @param ref - 平台的引用
 * @returns 分支标识
 * @throws TeamCommitError `ext:invalid`
 */
export function branchOf(ref: string): string {
  const prefix = taskRef('');
  if (!ref.startsWith(prefix)) refusalOf(new CollaborationError('invalid', adminMessages.invalidRequest));
  return ref.slice(prefix.length);
}

/** 上传里的登记信息（`meta.register`）：分支名、起点与原起点；不带为 `null`，形状不对即「请求字段不合法」。 */
function registrationOf(meta: TeamJsonObject | undefined) {
  const register = meta?.['register'];
  if (register === undefined || register === null) return null;
  const record = register as Record<string, unknown>;
  const valid =
    typeof register === 'object' &&
    !Array.isArray(register) &&
    typeof record['name'] === 'string' &&
    record['name'].trim().length > 0 &&
    typeof record['base'] === 'string' &&
    (record['originBase'] === undefined || record['originBase'] === null || typeof record['originBase'] === 'string');
  if (!valid) refusalOf(new CollaborationError('invalid', adminMessages.invalidRequest));
  return {
    name: record['name'] as string,
    base: record['base'] as string,
    originBase: (record['originBase'] ?? null) as string | null
  };
}

/** 登记分支时命令自己的预期头（`meta.admin.expectedHead`，形状由 `uploadFingerprintOf()` 核对）；没写就是声明的起点。 */
function declaredHeadOf(meta: TeamJsonObject | undefined): string | undefined {
  const admin = meta?.['admin'] as { readonly expectedHead?: string } | undefined;
  return admin?.expectedHead;
}

/**
 * 平台的上传推送到哪条分支、登记信息与预期头，见 {@link adminUploadOf}；不翻版本链，只要这几项的（写附表）不必把每条变更再抄一遍。
 *
 * @param command - 平台解析过的上传
 * @returns Admin 的上传命令，不含版本链
 * @throws TeamCommitError `ext:invalid`（不是推送到分支，或登记信息的形状不对）
 */
export function uploadTargetOf(command: TeamCommitUploadCommand) {
  const register = registrationOf(command.meta);
  return {
    type: 'upload' as const,
    operationId: command.operationId,
    taskId: branchOf(command.ref),
    expectedHead: command.expectedHead ?? declaredHeadOf(command.meta) ?? register?.base ?? '',
    register
  };
}
/**
 * 平台的上传翻成 Admin 的上传命令（守卫与收尾都读它）。请求体的预期头是 null 时照命令写明的那一个，没写明的是登记的起点；没有预期头
 * 也没有登记信息时，空的预期头不等于任何分支头，守卫按预期头不对回答。
 *
 * @param command - 平台解析过的上传
 * @returns Admin 的上传命令
 * @throws TeamCommitError `ext:invalid`（不是推送到分支，或登记信息的形状不对）
 */
export function adminUploadOf(command: TeamCommitUploadCommand) {
  return { ...uploadTargetOf(command), commits: command.commits.map(commitJsonOf) };
}
/** Admin 的上传命令，见 {@link adminUploadOf}。 */
export type AdminUpload = ReturnType<typeof adminUploadOf>;

/**
 * 工作台的 Admin 行。
 *
 * @param app - Admin 存储
 * @param partition - 分区
 * @returns 主干的根、配额覆盖值与用量
 * @throws Error 工作台没有初始化（内部错误）
 */
export async function workbenchOf(app: AdminAppStore, partition: TeamCommitPartition) {
  const row = await app.workbench(partition);
  if (row === null) throw new Error(`workbench ${partition.teamId}/${partition.appId} has no Admin row`);
  return row;
}

/**
 * 工作台当前版本的 Admin 清单。
 *
 * @param app - Admin 存储
 * @param reads - 平台的读取
 * @param partition - 分区
 * @returns 清单
 * @throws Error 工作台没有部署清单，或 `schema_meta` 缺了这一版（内部错误）
 */
export async function schemaOf(
  app: AdminAppStore,
  reads: Pick<TeamHookReads, 'readWorkbench'>,
  partition: TeamCommitPartition
): Promise<SchemaManifest> {
  const workbench = await reads.readWorkbench(partition);
  if (workbench === null) throw new Error(`partition ${partition.teamId}/${partition.appId} has no workbench`);
  const schema = await app.schema(partition, workbench.schema.version);
  if (schema === null) throw new Error(`schema_meta v${workbench.schema.version} is missing`);
  return schema;
}

/**
 * 分支登记行。
 *
 * @param app - Admin 存储
 * @param partition - 分区
 * @param taskId - 分支标识
 * @returns 登记与状态行
 * @throws Error 没有登记（内部错误：变更请求的来源都已登记）
 */
export async function taskOf(app: AdminAppStore, partition: TeamCommitPartition, taskId: string): Promise<TeamTaskRow> {
  const [task] = await app.tasks(partition, [taskId]);
  if (task === undefined) throw new Error(`branch ${taskId} is not registered`);
  return task;
}
