/**
 * 前端用例的服务端（ADMIN-US-290 阶段 E2）：浏览器的请求真的经过组合入口，走平台的到挂着常设扩展的平台命令入口，别的到 Admin 的命令入口，两边
 * 写的是同一份状态。命令本身的规则由服务端的用例核对，这里只核对替身自己的约定。
 */
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { type Command, type Identity } from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from '../server/admin-stack.testing.js';
import { teamRequestOf } from '../team-commands/request.js';
import { browserServer, stackReads } from './team-server.testing.js';

const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
const workspace = { teamId: 'team', appId: 'assets', name: 'Team' };

function scene() {
  const stack = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    { now: 1, id: () => 'id' }
  );
  const server = browserServer(stack, '/api');
  const request = (path: string, body: object, userId = admin.id) =>
    server.fetch(`/api${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${stack.server.tokenOf(userId)}`, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
  /** 新建一条分支：Admin 自己的命令。 */
  const task = (id: string, userId?: string) =>
    request(
      '/workspaces/team/assets/commands',
      { type: 'task', id, name: id, expectedHead: stack.state.root, operationId: `task-${id}` },
      userId
    );
  /** 推送一个版本：走平台的命令。 */
  const push = async (taskId: string) => {
    const commit = taskCommit({
      id: `${taskId}-1`,
      parent: stack.state.root,
      authorId: admin.id,
      message: taskId,
      changes: diffAssets({}, { [taskId]: { entity: 'AssetCategory', fields: { name: taskId } } })
    });
    const command: Extract<Command, { type: 'upload' }> = {
      type: 'upload',
      register: null,
      taskId,
      expectedHead: stack.state.root,
      commits: [commit],
      operationId: `push-${taskId}`
    };
    const { path, body } = await teamRequestOf(command, {});
    return request(`/teams/team/apps/assets/${path}`, body);
  };
  return { stack, state: stack.state, server, request, task, push };
}

describe('浏览器看到的服务端（browserServer）', () => {
  it('两种命令各到各的入口、写同一份状态：每次请求之后状态都是最新的，直接改过的成员与分支由下一次请求接手', async () => {
    const { state, server, task, push } = scene();
    expect((await task('a')).status).toBe(200);
    expect(state.tasks['a']).toMatchObject({ ownerId: 'admin' });
    // 直接写进一条分支，平台马上认得它
    state.tasks['b'] = { ...state.tasks['a'], id: 'b', name: 'b' };
    expect((await push('b')).status).toBe(200);
    expect(state.tasks['b'].head).toBe('b-1');
    state.members['admin'].permissions = ['read'];
    expect(await (await push('a')).json()).toMatchObject({ error: 'forbidden' });
    expect(server.sent.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'POST /workspaces/team/assets/commands',
      'POST /teams/team/apps/assets/commits',
      'POST /teams/team/apps/assets/commits'
    ]);
  });

  it('Admin 的拒绝带着原来的错误码与状态；不是成员的人两边都拒绝', async () => {
    const { task, request } = scene();
    await task('a');
    const again = await request('/workspaces/team/assets/commands', {
      type: 'task',
      id: 'a',
      name: 'other',
      expectedHead: 'id',
      operationId: 'again'
    });
    expect([again.status, await again.json()]).toEqual([409, expect.objectContaining({ error: 'exists' })]);
    expect((await task('b', 'nobody')).status).toBe(401);
    const { path, body } = await teamRequestOf(
      { type: 'policy', stages: [], expectedVersion: 1, operationId: 'policy' },
      {}
    );
    expect((await request(`/teams/team/apps/assets/${path}`, body, 'nobody')).status).toBe(403);
  });

  it('回答可以换掉：没有回应的一次不影响之后的；读取取自此刻的状态', async () => {
    const { stack, server, task, push } = scene();
    server.answer(async deliver => {
      await deliver();
      throw new TypeError('lost');
    });
    await expect(task('a')).rejects.toThrow('lost');
    server.answer();
    await push('a');
    const reads = stackReads(stack);
    expect(await reads.receipt(workspace, 'task-a')).toEqual({
      status: 'accepted',
      value: stack.state.receipts['task-a'].value
    });
    expect(stack.state.receipts['task-a'].value).toMatchObject({ taskId: 'a' });
    expect(await reads.receipt(workspace, 'missing')).toEqual({ status: 'unknown' });
    expect(await reads.refHead(workspace, 'tasks/a')).toBe('a-1');
    expect(await reads.refHead(workspace, 'tasks/missing')).toBeNull();
    expect(await reads.reviewBranch(workspace, 'a')).toMatchObject({ ownerId: 'admin' });
    expect(await reads.issueRecords(workspace, 'a-1', ['a'])).toMatchObject({
      schema: assetSchema,
      records: { a: { fields: { name: 'a' } } }
    });
    expect(await reads.pullRequest(workspace, 'missing')).toBeNull();
    await expect(reads.candidateSummary(workspace, 'missing')).rejects.toMatchObject({ code: 'not_found' });
  });
});
