import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { diffAssets } from '../schema.testing.js';
import type { PlatformFacts } from '../team-commands.js';
import { CollaborationApi, retryPolicy, type PlatformSupport } from './api.js';
const workspace = { teamId: 'team/one', appId: 'assets', name: 'Team' };
const task = { type: 'task' as const, id: 'task', name: 'Task', expectedHead: 'root', operationId: 'op' };
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('command HTTP client', () => {
  it('fetches public config without a token and obtains fresh auth for each command', async () => {
    const token = vi.fn().mockResolvedValue('verified-token');
    const fetcher = vi.fn().mockImplementation(() => Promise.resolve(Response.json({})));
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi('/api', token);
    await api.config();
    expect(token).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledWith('/api/config', expect.objectContaining({ method: 'GET', headers: {} }));
    await api.command(workspace, { type: 'read_notice', id: 'n', operationId: 'op' });
    await api.command(workspace, task);
    expect(token).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith(
      '/api/workspaces/team%2Fone/assets/commands',
      expect.objectContaining({
        method: 'POST',
        cache: 'no-store',
        headers: { Authorization: 'Bearer verified-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(task)
      })
    );
  });
  it('has no read endpoints: reads go to Supabase through the RLS projections', () => {
    const api = new CollaborationApi('/api', async () => 'token');
    for (const name of [
      'workspaces',
      'snapshot',
      'records',
      'commit',
      'candidate',
      'schema',
      'audit',
      'history',
      'receipt'
    ])
      expect(name in api, name).toBe(false);
  });
  it('rejects stale identities before sending a command', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi('/api', async () => {
      throw new Error('session expired');
    });
    await expect(api.command(workspace, task)).rejects.toThrow('session expired');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('distinguishes missing service configuration from structured command failures', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response('<html>SPA</html>', { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(
        Response.json({ error: 'forbidden', message: 'revoked', details: { team: 'team' } }, { status: 403 })
      )
      .mockResolvedValueOnce(Response.json({}, { status: 500 }));
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi('/api', async () => 'token');
    await expect(api.config()).rejects.toMatchObject({ code: 'configuration' });
    await expect(api.command(workspace, task)).rejects.toMatchObject({
      code: 'forbidden',
      message: 'revoked',
      details: { team: 'team' }
    });
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'http', message: '请求失败' });
  });
  it('translates uncertain command results in the English collaboration catalog', async () => {
    const { collaborationEnMessages } = await import('../messages.js');
    expect(collaborationEnMessages['collaboration.请求结果不确定，请确认或重试原请求']).toBe(
      'The request result is uncertain. Confirm or retry the original request.'
    );
  });
  it('marks a non-JSON command response as uncertain so the caller can recover its idempotency key', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } })
        )
    );
    const api = new CollaborationApi('/api', async () => 'token');
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'uncertain' });
  });
  it('cancels an unissued command if the account or workspace changes while obtaining its token', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    let generation = 1;
    let finish: (value: string) => void = () => undefined;
    const api = new CollaborationApi(
      '/api',
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
      () => generation
    );
    const pending = api.command(workspace, task);
    generation++;
    finish('new-account-token');
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('retryable unavailability (ADMIN-US-220 AC#5)', () => {
  const unavailable = (retryAfter?: string) =>
    Response.json(
      {
        error: 'unavailable',
        message: '服务暂时不可用，请稍后按原请求重试',
        details: { reason: 'pool', retryAfter: 1 }
      },
      { status: 503, headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter } }
    );
  const waits = () => {
    const delays: number[] = [];
    return { delays, sleep: async (ms: number) => void delays.push(ms) };
  };

  it('resends the same command with the same idempotency key after the Retry-After the service asked for', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(unavailable('2'))
      .mockResolvedValueOnce(unavailable('1'))
      .mockResolvedValueOnce(Response.json({ head: 'head' }));
    vi.stubGlobal('fetch', fetcher);
    const token = vi.fn().mockResolvedValue('token');
    const { delays, sleep } = waits();
    const api = new CollaborationApi('/api', token, () => undefined, sleep);
    await expect(api.command(workspace, task)).resolves.toEqual({ head: 'head' });
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const call of fetcher.mock.calls) expect(call[1].body).toBe(JSON.stringify(task));
    expect(delays).toEqual([2000, 1000]);
    // 每次重发都重新取会话令牌：等待期间令牌可能已刷新
    expect(token).toHaveBeenCalledTimes(3);
  });
  it('treats platform cold-start, gateway and worker-limit failures as retryable, backing off when no Retry-After is given', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ code: 'BOOT_ERROR', message: 'Worker failed to boot' }, { status: 503 }))
      .mockResolvedValueOnce(new Response('<html>Gateway Timeout</html>', { status: 504 }))
      .mockResolvedValueOnce(Response.json({ code: 'WORKER_LIMIT' }, { status: 546 }))
      .mockResolvedValueOnce(Response.json({ head: 'head' }));
    vi.stubGlobal('fetch', fetcher);
    const { delays, sleep } = waits();
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => undefined,
      sleep
    );
    await expect(api.command(workspace, task)).resolves.toEqual({ head: 'head' });
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(delays).toEqual([500, 1000, 2000]);
  });
  it('gives up after a bounded number of attempts with the stable unavailable code, keeping the request for a later retry', async () => {
    const fetcher = vi.fn().mockImplementation(async () => unavailable('30'));
    vi.stubGlobal('fetch', fetcher);
    const { delays, sleep } = waits();
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => undefined,
      sleep
    );
    await expect(api.command(workspace, task)).rejects.toMatchObject({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: { reason: 'pool' }
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    // 等待时间有上限：服务端给出过长的 Retry-After 也不会让页面一直挂着
    expect(delays).toEqual([10000, 10000, 10000]);
  });
  it('reports a platform failure that never recovers as unavailable, and leaves other gateway errors uncertain', async () => {
    const fetcher = vi
      .fn()
      .mockImplementation(async () => new Response('<html>Gateway Timeout</html>', { status: 504 }));
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => undefined,
      async () => undefined
    );
    await expect(api.command(workspace, task)).rejects.toMatchObject({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试'
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    // 502 不在可重试之列：结果不确定，只发一次，交给调用方按原幂等键确认或重试（见上面的「uncertain」用例）
    fetcher.mockImplementation(async () => new Response('<html>Bad Gateway</html>', { status: 502 }));
    fetcher.mockClear();
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'uncertain' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('shows a platform error that is not in the service format (Edge Runtime WORKER_ERROR) as a plain failure, without retrying', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { code: 'WORKER_ERROR', message: 'Function exited due to an error (please check logs)' },
          { status: 500 }
        )
      );
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => undefined,
      async () => undefined
    );
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'http', message: '请求失败' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('does not retry ordinary failures: business errors, internal errors and unknown non-JSON responses', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: 'forbidden', message: 'no', details: {} }, { status: 403 }))
      .mockResolvedValueOnce(Response.json({ error: 'internal', message: 'x', details: {} }, { status: 500 }))
      .mockResolvedValueOnce(new Response('<html>Teapot</html>', { status: 418 }));
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => undefined,
      async () => undefined
    );
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'internal' });
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'uncertain' });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('stops retrying when the account or workspace changes while waiting', async () => {
    const fetcher = vi.fn().mockImplementation(async () => unavailable('1'));
    vi.stubGlobal('fetch', fetcher);
    let generation = 1;
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => generation,
      async () => {
        generation++;
      }
    );
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('网络层失败与超时（fetch 拒绝、请求挂起、响应体损坏）', () => {
  const noWait = async () => undefined;
  it('fetch 本身被拒绝（断网、连接被重置）时按退避用同一个请求重发，恢复后照常返回', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(Response.json({ head: 'head' }));
    vi.stubGlobal('fetch', fetcher);
    const delays: number[] = [];
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => undefined,
      async ms => void delays.push(ms)
    );
    await expect(api.command(workspace, task)).resolves.toEqual({ head: 'head' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const call of fetcher.mock.calls) expect(call[1].body).toBe(JSON.stringify(task));
    expect(delays).toEqual([500]);
  });
  it('网络一直不通：命令重发用尽后抛稳定的 network（写明网络中断、结果可按原请求核对），读配置仍是 unavailable；都不是原生 TypeError（ADMIN-US-232 AC#8）', async () => {
    const fetcher = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => undefined,
      noWait
    );
    await expect(api.command(workspace, task)).rejects.toMatchObject({
      name: 'CollaborationError',
      code: 'network',
      message: '网络中断：没有收到服务端的回应，可以按原请求重试'
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    await expect(api.config()).rejects.toMatchObject({ code: 'unavailable' });
  });
  it('请求挂起（服务端接受连接后不回包）时按客户端超时中止并重发，不会让命令队列永远等下去', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          })
      );
      vi.stubGlobal('fetch', fetcher);
      const api = new CollaborationApi(
        '/api',
        async () => 'token',
        () => undefined,
        noWait
      );
      const pending = api.command(workspace, task);
      const settled = expect(pending).rejects.toMatchObject({ code: 'network' });
      for (let attempt = 0; attempt < retryPolicy.attempts; attempt++)
        await vi.advanceTimersByTimeAsync(retryPolicy.timeoutMs);
      await settled;
      expect(fetcher).toHaveBeenCalledTimes(retryPolicy.attempts);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it('公开配置很小，超时上限比命令短得多：假在线时尽快报 unavailable', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          })
      );
      vi.stubGlobal('fetch', fetcher);
      const api = new CollaborationApi(
        '/api',
        async () => 'token',
        () => undefined,
        noWait
      );
      const settled = expect(api.config()).rejects.toMatchObject({ code: 'unavailable' });
      expect(retryPolicy.configTimeoutMs).toBeLessThan(retryPolicy.timeoutMs);
      for (let attempt = 0; attempt < retryPolicy.attempts; attempt++)
        await vi.advanceTimersByTimeAsync(retryPolicy.configTimeoutMs);
      await settled;
      expect(fetcher).toHaveBeenCalledTimes(retryPolicy.attempts);
    } finally {
      vi.useRealTimers();
    }
  });
  it('超时之后服务恢复：重发成功即返回结果', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi
        .fn()
        .mockImplementationOnce(
          (_url: string, init: RequestInit) =>
            new Promise<Response>((_, reject) => {
              init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
            })
        )
        .mockResolvedValueOnce(Response.json({ head: 'head' }));
      vi.stubGlobal('fetch', fetcher);
      const api = new CollaborationApi(
        '/api',
        async () => 'token',
        () => undefined,
        noWait
      );
      const pending = api.command(workspace, task);
      await vi.advanceTimersByTimeAsync(retryPolicy.timeoutMs);
      await expect(pending).resolves.toEqual({ head: 'head' });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it('声明为 JSON 但响应体损坏：命令按「结果不确定」、公开配置按「未配置」、可重试响应按 unavailable 报错，不漏出原生 SyntaxError', async () => {
    const broken = (status: number) =>
      new Response('{"head": "trunc', { status, headers: { 'Content-Type': 'application/json' } });
    const fetcher = vi.fn().mockImplementation(async () => broken(200));
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi(
      '/api',
      async () => 'token',
      () => undefined,
      noWait
    );
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'uncertain' });
    await expect(api.config()).rejects.toMatchObject({ code: 'configuration' });
    fetcher.mockImplementation(async () => broken(503));
    await expect(api.command(workspace, task)).rejects.toMatchObject({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试'
    });
    fetcher.mockImplementation(
      async () => new Response('null', { status: 500, headers: { 'Content-Type': 'application/json' } })
    );
    await expect(api.command(workspace, task)).rejects.toMatchObject({ code: 'uncertain' });
  });
});

describe('上移命令经平台客户端发出（ADMIN-US-290 阶段 E2，AC#15）', () => {
  const noWait = async () => undefined;
  const facts: PlatformFacts = { locate: () => undefined, pull: () => undefined, keepApprovals: undefined };
  const platform: PlatformSupport = { supabase: () => ({}) as SupabaseClient, facts: () => facts };
  const commit = taskCommit({
    id: 'c1',
    parent: 'root',
    authorId: 'alice',
    message: 'm',
    changes: diffAssets({}, { a1: { entity: 'Asset', fields: { name: 'a' } } })
  });
  const upload = {
    type: 'upload' as const,
    operationId: 'op-up',
    taskId: 'task',
    expectedHead: 'root',
    commits: [commit],
    register: { name: '调价', base: 'root', originBase: null }
  };
  const close = {
    type: 'pr_state' as const,
    operationId: 'op-close',
    prId: 'pr1',
    status: 'closed' as const,
    expectedRevision: 3
  };
  const make = (
    options: { token?: () => Promise<string>; context?: () => unknown; wait?: (ms: number) => Promise<void> } = {}
  ) =>
    new CollaborationApi(
      '/api',
      options.token ?? (async () => 'token'),
      options.context,
      options.wait ?? noWait,
      platform
    );
  const refusal = (status: number, error: string, details: Record<string, unknown>, message = '平台的说明') =>
    Response.json({ error, message, details }, { status });

  it('上传发往同一个地址的 teams/:团队/apps/:应用/commits：令牌、操作 ID、引用、登记与结果（响应里的 extension）', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      Response.json({
        ref: 'tasks/task',
        head: 'c1',
        revision: 1,
        created: 1,
        extension: { taskId: 'task', head: 'c1' }
      })
    );
    vi.stubGlobal('fetch', fetcher);
    const token = vi.fn().mockResolvedValue('verified-token');
    const api = make({ token });
    await expect(api.command(workspace, upload)).resolves.toEqual({ taskId: 'task', head: 'c1' });
    expect(token).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('/api/teams/team%2Fone/apps/assets/commits');
    expect(init).toMatchObject({ method: 'POST', cache: 'no-store' });
    expect(init.headers).toMatchObject({ authorization: 'Bearer verified-token', 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toMatchObject({
      operationId: 'op-up',
      ref: 'tasks/task',
      expectedHead: null,
      meta: { register: upload.register },
      commits: [{ commitId: 'c1', createdAt: commit.createdAt }]
    });
  });
  it('数据 PR 命令发往 teams/:团队/apps/:应用/...：关闭、送审；Admin 自己的命令仍发往 workspaces/:团队/:应用/commands', async () => {
    const fetcher = vi.fn().mockImplementation(async () => Response.json({ extension: { prId: 'pr1' }, revision: 4 }));
    vi.stubGlobal('fetch', fetcher);
    const api = make();
    await expect(api.command(workspace, close)).resolves.toEqual({ prId: 'pr1' });
    expect(fetcher.mock.calls[0][0]).toBe('/api/teams/team%2Fone/apps/assets/pulls/pr1/close');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      operationId: 'op-close',
      expectedRevision: 3
    });
    await api.command(workspace, {
      type: 'submit',
      operationId: 'op-submit',
      id: 'pr2',
      taskId: 'task',
      title: '标题',
      description: '',
      expectedSource: 'h'
    });
    expect(fetcher.mock.calls[1][0]).toBe('/api/teams/team%2Fone/apps/assets/pulls/submit');
    await api.command(workspace, task);
    expect(fetcher.mock.calls[2][0]).toBe('/api/workspaces/team%2Fone/assets/commands');
  });
  it('没有给平台客户端所需时，上移命令按未配置拒绝，不发请求', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const api = new CollaborationApi('/api', async () => 'token');
    await expect(api.command(workspace, close)).rejects.toMatchObject({ code: 'configuration' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('可重试的暂时不可用：按 Retry-After 用同一个请求（同一个操作 ID）重发，每次重发都重新取令牌', async () => {
    const unavailable = (retryAfter: string) =>
      Response.json(
        { error: 'unavailable', message: '服务暂时不可用，请稍后按原请求重试', details: { sqlstate: '57P01' } },
        { status: 503, headers: { 'Retry-After': retryAfter } }
      );
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(unavailable('2'))
      .mockResolvedValueOnce(new Response('<html>Gateway Timeout</html>', { status: 504 }))
      .mockResolvedValueOnce(Response.json({ extension: { prId: 'pr1' } }));
    vi.stubGlobal('fetch', fetcher);
    const token = vi.fn().mockResolvedValue('token');
    const delays: number[] = [];
    const api = make({ token, wait: async ms => void delays.push(ms) });
    await expect(api.command(workspace, close)).resolves.toEqual({ prId: 'pr1' });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([2000, 1000]);
    expect(token).toHaveBeenCalledTimes(3);
    for (const call of fetcher.mock.calls) expect(JSON.parse(call[1].body).operationId).toBe('op-close');
  });
  it('重发用尽：本服务的 unavailable 原样抛出（带详情），平台层的失败统一为 unavailable，一次回应都没收到是 network', async () => {
    const fetcher = vi
      .fn()
      .mockImplementation(async () =>
        refusal(503, 'unavailable', { sqlstate: '57P01' }, '服务暂时不可用，请稍后按原请求重试')
      );
    vi.stubGlobal('fetch', fetcher);
    const api = make();
    await expect(api.command(workspace, close)).rejects.toMatchObject({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试',
      details: { sqlstate: '57P01' }
    });
    expect(fetcher).toHaveBeenCalledTimes(retryPolicy.attempts);
    fetcher.mockClear();
    fetcher.mockImplementation(async () => new Response('<html>Gateway Timeout</html>', { status: 504 }));
    await expect(api.command(workspace, close)).rejects.toMatchObject({
      code: 'unavailable',
      message: '服务暂时不可用，请稍后按原请求重试'
    });
    fetcher.mockClear();
    fetcher.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api.command(workspace, upload)).rejects.toMatchObject({
      name: 'CollaborationError',
      code: 'network',
      message: '网络中断：没有收到服务端的回应，可以按原请求重试'
    });
    expect(fetcher).toHaveBeenCalledTimes(retryPolicy.attempts);
  });
  it('请求挂起按客户端超时中止并重发', async () => {
    vi.useFakeTimers();
    try {
      const fetcher = vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          })
      );
      vi.stubGlobal('fetch', fetcher);
      const settled = expect(make().command(workspace, close)).rejects.toMatchObject({ code: 'network' });
      for (let attempt = 0; attempt < retryPolicy.attempts; attempt++)
        await vi.advanceTimersByTimeAsync(retryPolicy.timeoutMs);
      await settled;
      expect(fetcher).toHaveBeenCalledTimes(retryPolicy.attempts);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
  it('响应读不出结果（不是 JSON、正文损坏、失败的响应不是对象）是 uncertain，只发一次；平台层的 JSON 错误是 http「请求失败」', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', { status: 502 }))
      .mockResolvedValueOnce(new Response('{"head": "trunc', { headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(Response.json(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ code: 'WORKER_ERROR', message: 'boom' }, { status: 500 }));
    vi.stubGlobal('fetch', fetcher);
    const api = make();
    for (let index = 0; index < 3; index++)
      await expect(api.command(workspace, close)).rejects.toMatchObject({ code: 'uncertain' });
    await expect(api.command(workspace, close)).rejects.toMatchObject({ code: 'http', message: '请求失败' });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('Admin 的拒绝（problem 为 ext:加 Admin 错误码）换回 Admin 错误，其余平台拒绝错误码原样带过来；都不重发', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        refusal(409, 'conflict', { problem: 'ext:diverged', remoteHead: 'h9' }, '此分支已分叉，请另存为新分支')
      )
      .mockResolvedValueOnce(refusal(409, 'conflict', { problem: 'ext:stale', current: 5 }, '版本已变化，请刷新后重试'))
      .mockResolvedValueOnce(refusal(401, 'unauthenticated', {}, '请登录'))
      .mockResolvedValueOnce(refusal(500, 'internal', {}, 'x'));
    vi.stubGlobal('fetch', fetcher);
    const api = make();
    await expect(api.command(workspace, upload)).rejects.toMatchObject({
      name: 'CollaborationError',
      code: 'diverged',
      message: '此分支已分叉，请另存为新分支',
      details: { remoteHead: 'h9' }
    });
    await expect(api.command(workspace, close)).rejects.toMatchObject({
      code: 'stale',
      details: { current: 5 }
    });
    await expect(api.command(workspace, close)).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(api.command(workspace, close)).rejects.toMatchObject({ code: 'internal' });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
  it('取令牌失败原样抛出、不发请求；取令牌期间账号或团队已切换则取消；等待重发期间切换也取消', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    await expect(
      make({
        token: async () => {
          throw new Error('session expired');
        }
      }).command(workspace, close)
    ).rejects.toThrow('session expired');
    let generation = 1;
    let finish: (value: string) => void = () => undefined;
    const pending = make({
      token: () =>
        new Promise(resolve => {
          finish = resolve;
        }),
      context: () => generation
    }).command(workspace, close);
    generation++;
    finish('new-account-token');
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher).not.toHaveBeenCalled();
    generation = 1;
    fetcher.mockImplementation(async () => refusal(503, 'unavailable', {}));
    await expect(
      make({
        context: () => generation,
        wait: async () => {
          generation++;
        }
      }).command(workspace, close)
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('回执：上传查 receipts/commits，其余查 receipts/pulls，GET、带令牌、不带请求体；没有回执是 unknown，有则是响应里的 extension', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ ref: 'tasks/task', head: 'c1', revision: 1, created: 1, extension: { head: 'c1' } })
      )
      .mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(Response.json({ extension: { prId: 'pr1' } }));
    vi.stubGlobal('fetch', fetcher);
    const api = make();
    await expect(api.platformReceipt(workspace, 'upload', 'op/1')).resolves.toEqual({
      status: 'accepted',
      value: { head: 'c1' }
    });
    expect(fetcher.mock.calls[0][0]).toBe('/api/teams/team%2Fone/apps/assets/receipts/commits/op%2F1');
    await expect(api.platformReceipt(workspace, 'merge', 'op-2')).resolves.toEqual({ status: 'unknown' });
    expect(fetcher.mock.calls[1][0]).toBe('/api/teams/team%2Fone/apps/assets/receipts/pulls/op-2');
    await expect(api.platformReceipt(workspace, 'pr_state', 'op-3')).resolves.toEqual({
      status: 'accepted',
      value: { prId: 'pr1' }
    });
    for (const call of fetcher.mock.calls) {
      expect(call[1]).toMatchObject({ method: 'GET', headers: { authorization: 'Bearer token' } });
      expect(call[1].body).toBeUndefined();
    }
  });
  it('回执查询失败：网络不通按 network（有重试），平台的拒绝换成 Admin 错误', async () => {
    const fetcher = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetcher);
    const api = make();
    await expect(api.platformReceipt(workspace, 'merge', 'op')).rejects.toMatchObject({ code: 'network' });
    fetcher.mockReset();
    fetcher.mockResolvedValue(refusal(403, 'forbidden', {}, '不是这个团队的可读成员'));
    await expect(api.platformReceipt(workspace, 'merge', 'op')).rejects.toMatchObject({ code: 'forbidden' });
  });
});
