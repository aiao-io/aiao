/**
 * 阶段 C 命令入口对常设扩展的包装（ADMIN-US-290 阶段 C，构建计划 C3、C6、C15、§5）：记下这次请求的事件、最后一次重试时把跨工作台的商品
 * 标识冲突换成可读的拒绝；一条 Admin 命令经平台的几步执行时，`pull_meta` 的修订号只加一次（Admin 的编号）。包装在阶段 E2 删掉。
 */
import type { TeamPull, TeamSubmitResult } from '@aiao/rx-plugin-team';
import { TeamCommitError, type TeamCommandEvent, type TeamHookReads } from '@aiao/rx-plugin-team/server';
import { MemoryTeamDatabase } from '@aiao/rx-plugin-team/testing';
import { describe, expect, it } from 'vitest';
import { assetSchema } from '../schema.testing.js';
import { liftedExtension, oncePerCommand } from './lifted-commands.js';
import {
  adminKey,
  emptyAdminState,
  memoryAdminExtension,
  type AdminAppState,
  type AdminAppStore
} from './team-app-store.js';
import { adminTeamExtension } from './team-extension.js';
import { teamSchemaOf } from './team-schema.js';
import { deskMembers, deskPartition, TeamDesk, trunkRef } from './team-server.testing.js';

const quota = { versions: 1000, storage: 10_000_000, share: 50, historyHint: 1000 };
const permanent = adminTeamExtension({ quota });

describe('包装：记事件，委托给常设扩展', () => {
  it('每条命令的事件都记下，常设扩展照常写附表', async () => {
    const events: TeamCommandEvent[] = [];
    const database = new MemoryTeamDatabase<AdminAppStore, AdminAppState>({
      extension: memoryAdminExtension(emptyAdminState())
    });
    const desk = new TeamDesk<AdminAppStore, AdminAppState>({
      database,
      extension: liftedExtension(permanent, { events, lastAttempt: false }),
      regenerateOnPush: true,
      onlyActiveReviewersBlock: true,
      schema: teamSchemaOf(assetSchema)
    });
    const root = await desk.open();
    const state = desk.database.state.extension;
    state.workbenches[adminKey(desk.partition)] = {
      root,
      quota: { versions: null, storage: null },
      usage: { versions: 0, storage: 0 }
    };
    state.schemas[adminKey(desk.partition, 1)] = assetSchema;
    events.length = 0;
    const commit = desk.draft(deskMembers.owner, 'a', root, [
      {
        unitId: 'u1',
        transactionId: null,
        namespace: 'assets',
        entity: 'AssetCategory',
        entityId: 'c-a',
        operation: 'insert',
        patch: { name: 'a' },
        inversePatch: null,
        origin: 'local'
      }
    ]);
    await desk.push(deskMembers.owner, 'tasks/a', null, [commit], {
      register: { name: 'a', base: root, originBase: null }
    });
    await desk.post<TeamSubmitResult>(deskMembers.owner, 'pulls/submit', {
      pullId: 'pr-a',
      sourceRef: 'tasks/a',
      title: 'a',
      expectedSourceHead: commit.commitId
    });
    expect(events.map(event => event.command)).toEqual(['upload', 'submit']);
    expect(desk.database.state.extension.pullMeta[adminKey(desk.partition, 'pr-a')]?.revision).toBe(0);
    expect(desk.head(trunkRef)).toBe(root);
  });
});

describe('包装：最后一次重试的商品标识冲突（C15）', () => {
  const clash = Object.assign(new Error('duplicate'), {
    code: '23505',
    schema: 'admin_private',
    table: 'catalog_item_ids'
  });

  it('还有重试：交给重试（transient）；最后一次：invalid「商品的记录标识已被别的工作台占用」，同现行', () => {
    expect(liftedExtension(permanent, { events: [], lastAttempt: false }).mapError?.(clash)).toBe('transient');
    const last = liftedExtension(permanent, { events: [], lastAttempt: true }).mapError?.(clash);
    expect(last).toBeInstanceOf(TeamCommitError);
    expect((last as TeamCommitError).message).toBe('商品的记录标识已被别的工作台占用');
    expect((last as TeamCommitError).details).toEqual({ reason: 'id-taken', problem: 'ext:invalid' });
  });

  it('别的错误原样交给常设扩展', () => {
    const extension = liftedExtension(permanent, { events: [], lastAttempt: true });
    const rejected = extension.mapError?.(Object.assign(new Error('x'), { code: 'ZA282', detail: 'price-range' }));
    expect((rejected as TeamCommitError).details['reason']).toBe('price-range');
    expect(extension.mapError?.(new Error('boom'))).toBeNull();
    expect(extension.mergeMessage?.({ title: 't' } as TeamPull)).toBe('Merge t');
  });
});

describe('一条 Admin 命令的修订号只加一次（C6）', () => {
  const reads = {} as TeamHookReads;
  const storeOf = (state: AdminAppState) => memoryAdminExtension(state).attach(state, reads, 'write');

  it('经平台几步执行（如草稿送审：改标题、转待审核、生成预览）：修订号只加一，当前预览取最后一步的', async () => {
    const state = emptyAdminState();
    const plain = storeOf(state);
    await plain.putPullMeta(deskPartition, 'p1', { revision: 3, candidateId: 'c0', subscribers: ['u'] });
    const once = oncePerCommand(storeOf(state));
    for (const [revision, candidateId] of [
      [4, 'c0'],
      [5, null],
      [6, 'c1']
    ] as const)
      await once.putPullMeta(deskPartition, 'p1', { revision, candidateId, subscribers: ['u'] });
    expect(state.pullMeta[adminKey(deskPartition, 'p1')]).toEqual({
      revision: 4,
      candidateId: 'c1',
      subscribers: ['u']
    });
    // 下一条 Admin 命令再加一
    const next = oncePerCommand(storeOf(state));
    await next.putPullMeta(deskPartition, 'p1', { revision: 5, candidateId: 'c1', subscribers: ['u'] });
    expect(state.pullMeta[adminKey(deskPartition, 'p1')]?.revision).toBe(5);
  });

  it('这条命令里新建的 PR 从 0 起，之后至多加一（一键合并：建、合并）', async () => {
    const state = emptyAdminState();
    const once = oncePerCommand(storeOf(state));
    await once.putPullMeta(deskPartition, 'p2', { revision: 0, candidateId: null, subscribers: ['u'] });
    await once.putPullMeta(deskPartition, 'p2', { revision: 1, candidateId: 'c', subscribers: ['u'] });
    await once.putPullMeta(deskPartition, 'p2', { revision: 2, candidateId: 'c', subscribers: ['u'] });
    expect(state.pullMeta[adminKey(deskPartition, 'p2')]).toEqual({
      revision: 1,
      candidateId: 'c',
      subscribers: ['u']
    });
  });

  it('别的读写原样委托', async () => {
    const state = emptyAdminState();
    const once = oncePerCommand(storeOf(state));
    await once.putReviewMeta(deskPartition, 'p1', 1, { id: 'r', source: null, revision: 1, stageId: '' });
    expect(await once.reviewMeta(deskPartition, 'p1')).toEqual({
      1: { id: 'r', source: null, revision: 1, stageId: '' }
    });
    expect(typeof once.newId()).toBe('string');
  });
});
