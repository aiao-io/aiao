import { TeamCommitError } from '@aiao/rx-plugin-team/server';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { CollaborationError, type Command, type Identity } from '../model.js';
import { CollaborationRepository } from './repository.js';
import type { AdminOnlyCommand } from './team-rules.js';

/**
 * 命令入口的重试与拒绝（ADMIN-US-290 阶段 C 的 S4；真实读写见 `admin-commands.integration.spec.ts`）：连接池按脚本应答，开事务之后的第一条语句
 * 抛出给定的错误。
 */
function scripted(failure: () => unknown) {
  let connects = 0;
  const pool = {
    connect: async () => {
      connects++;
      return {
        on: () => undefined,
        off: () => undefined,
        release: () => undefined,
        query: async (sql: string) => {
          if (sql.startsWith('BEGIN') || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
          throw failure();
        }
      };
    }
  } as unknown as Pool;
  return { pool, connects: () => connects };
}
const user: Identity = { id: 'u', email: 'u@example.test', verified: true };
const rename = {
  type: 'rename_task',
  operationId: 'op',
  taskId: 't',
  name: '改名',
  expectedRevision: 0
} as AdminOnlyCommand;

describe('命令入口（ADMIN-US-290 阶段 C 的 S4、阶段 E2）', () => {
  const draft = {
    type: 'pr',
    operationId: 'op',
    id: 'p',
    taskId: 't',
    title: 't',
    description: '',
    target: 'shared'
  } as Command;

  it('13 种上移命令不经 Admin 的命令入口（阶段 E2）：按「操作不受支持」拒绝，连库都不连', async () => {
    const { pool, connects } = scripted(() => new Error('boom'));
    await expect(
      new CollaborationRepository(pool).operation(user, 'team', 'app', draft as AdminOnlyCommand)
    ).rejects.toMatchObject({ code: 'invalid', message: '操作不受支持' });
    expect(connects()).toBe(0);
  });

  it('事务里的失败原样抛出，不能重试的只试一次', async () => {
    const { pool, connects } = scripted(() => new Error('boom'));
    await expect(new CollaborationRepository(pool).operation(user, 'team', 'app', rename)).rejects.toThrow('boom');
    expect(connects()).toBe(1);
  });

  it('遇到死锁整体重试，用尽时按暂时不可用（conflict）返回', async () => {
    const { pool, connects } = scripted(() =>
      Object.assign(new Error('deadlock detected'), { code: '40P01', severity: 'ERROR' })
    );
    const error = await new CollaborationRepository(pool)
      .operation(user, 'team', 'app', rename)
      .catch((caught: unknown) => caught);
    expect(connects()).toBe(4);
    expect(error).toMatchObject({ code: 'unavailable', details: { reason: 'conflict' } });
  });

  it('平台一步里的死锁（unavailable 带 40P01）整体重试，用尽时按暂时不可用（conflict）返回', async () => {
    const { pool, connects } = scripted(
      () => new TeamCommitError('unavailable', '服务暂时不可用，请稍后按原请求重试', { sqlstate: '40P01' })
    );
    const error = await new CollaborationRepository(pool)
      .operation(user, 'team', 'app', rename)
      .catch((caught: unknown) => caught);
    expect(connects()).toBe(4);
    expect(error).toBeInstanceOf(CollaborationError);
    expect(error).toMatchObject({ code: 'unavailable', details: { reason: 'conflict' } });
  });

  it('平台一步里的锁超时（unavailable 带 55P03）不重试，按暂时不可用（timeout）返回；平台的其余拒绝原样抛出', async () => {
    const timeout = scripted(
      () => new TeamCommitError('unavailable', '服务暂时不可用，请稍后按原请求重试', { sqlstate: '55P03' })
    );
    await expect(
      new CollaborationRepository(timeout.pool).operation(user, 'team', 'app', rename)
    ).rejects.toMatchObject({
      code: 'unavailable',
      details: { reason: 'timeout' }
    });
    expect(timeout.connects()).toBe(1);
    const refused = scripted(() => new TeamCommitError('state', '数据 PR 不是打开状态', { problem: 'not_open' }));
    await expect(
      new CollaborationRepository(refused.pool).operation(user, 'team', 'app', rename)
    ).rejects.toBeInstanceOf(TeamCommitError);
    expect(refused.connects()).toBe(1);
  });
});
