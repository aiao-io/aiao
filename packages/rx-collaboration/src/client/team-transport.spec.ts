/**
 * 平台客户端用的传输（ADMIN-US-290 阶段 E2，构建计划 T14、X12、X15、§4.1）：重发的次数、等待与时限与命令入口的客户端（`api.ts`）逐项相同，
 * 每次发的是同一份请求体；平台客户端照常抛错，怎么结束的由 `outcome()` 说明，两者合起来换成 Admin 错误。
 */
import { TeamCommitClient, TeamCommitError, TeamPullClient } from '@aiao/rx-plugin-team';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollaborationError } from '../model.js';
import { adminErrorOf } from '../team-commands/errors.js';
import { CollaborationApi, retryPolicy } from './api.js';
import { adminTeamFetch, type AdminTeamFetchOptions } from './team-transport.js';

const partition = { teamId: 'team/one', appId: 'desk' };
const target = '/collaboration-api/teams/team%2Fone/apps/desk';
const unkeyed = { candidateId: 'c1', expectedSourceHead: 's1', expectedTargetHead: 't1' };
const merge = { operationId: 'op', ...unkeyed };
const receipt = { operationId: 'op', extension: { admin: { head: 'h1' } } };

const fetcher = vi.fn<typeof fetch>();
beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const html = (status: number) =>
  new Response('<html>Gateway</html>', { status, headers: { 'Content-Type': 'text/html' } });
const refusal = (error: string, status: number, headers: Record<string, string> = {}) =>
  Response.json({ error, message: '平台的说明', details: { sqlstate: '53300' } }, { status, headers });
const busy = (retryAfter: string) => refusal('unavailable', 503, { 'Retry-After': retryAfter });
/** Edge Function 平台层的失败：JSON，但不是本服务的格式。 */
const edge = (code: string, status: number) => Response.json({ code, message: 'Worker failed' }, { status });
const truncated = (status: number) =>
  new Response('{"operationId": "op', { status, headers: { 'Content-Type': 'application/json' } });

type Reply = () => Response;
const offline: Reply = () => {
  throw new TypeError('Failed to fetch');
};
/** 依次给出这些回应，最后一个一直重复。 */
const answers = (...replies: Reply[]) => {
  let sent = 0;
  fetcher.mockImplementation(async () => replies[Math.min(sent++, replies.length - 1)]());
};

/** 装好平台客户端，记下每次等待；`token` 每次给一个新的。 */
function transport(overrides: Partial<AdminTeamFetchOptions> = {}) {
  const waits: number[] = [];
  let issued = 0;
  const token = vi.fn(async () => `token-${++issued}`);
  const team = adminTeamFetch({
    context: () => 'same',
    token,
    wait: async ms => void waits.push(ms),
    ...overrides
  });
  const options = { url: '/collaboration-api', accessToken: overrides.token ?? token, fetch: team.fetch };
  const pulls = new TeamPullClient(options);
  const commits = new TeamCommitClient({ ...options, supabase: {} as never });
  return { team, pulls, commits, token, waits };
}
const failureOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => {
      throw new Error('expected a failure');
    },
    (error: unknown) => error
  );
const authorizations = () => fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get('authorization'));
const bodies = () => fetcher.mock.calls.map(([, init]) => init?.body);

describe('得到平台的回应（answered）', () => {
  it('成功：回应交给平台客户端，请求照平台客户端写的发出，只多了不缓存与时限', async () => {
    answers(() => Response.json(receipt));
    const { team, pulls, waits } = transport();
    await expect(pulls.merge(partition, 'p1', merge)).resolves.toEqual(receipt);
    expect(team.outcome()).toBe('answered');
    expect(waits).toEqual([]);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${target}/pulls/p1/merge`, {
      method: 'POST',
      headers: { authorization: 'Bearer token-1', 'content-type': 'application/json' },
      body: JSON.stringify(merge),
      cache: 'no-store',
      signal: expect.any(AbortSignal)
    });
  });

  it('没有回执：平台回的是 JSON 的 null，也是平台的回应，不算结果不确定', async () => {
    answers(() => Response.json(null));
    const { team, pulls, commits } = transport();
    await expect(pulls.receipt(partition, 'op')).resolves.toBeNull();
    expect(team.outcome()).toBe('answered');
    await expect(commits.receipt(partition, 'op')).resolves.toBeNull();
    expect(team.outcome()).toBe('answered');
  });

  it('平台拒绝：错误码、说明与详情原样到平台客户端，只发一次', async () => {
    for (const [code, status] of [
      ['blocked', 409],
      ['forbidden', 403],
      ['unauthenticated', 401],
      ['internal', 500]
    ] as const) {
      fetcher.mockClear();
      answers(() => refusal(code, status));
      const { team, pulls } = transport();
      const error = await failureOf(pulls.merge(partition, 'p1', merge));
      expect(error, code).toBeInstanceOf(TeamCommitError);
      expect(error, code).toMatchObject({ code, message: '平台的说明', details: { sqlstate: '53300' } });
      expect(team.outcome(), code).toBe('answered');
      expect(fetcher, code).toHaveBeenCalledTimes(1);
    }
  });

  it('上传被拒为分叉：平台客户端照常交回当前头', async () => {
    answers(() => Response.json({ error: 'diverged', message: 'x', details: { head: 'h9' } }, { status: 409 }));
    const { team, commits } = transport();
    const upload = { operationId: 'op', ref: 'tasks/t1', expectedHead: null, commits: [] };
    await expect(commits.upload(partition, upload)).resolves.toEqual({ ok: false, reason: 'diverged', head: 'h9' });
    expect(team.outcome()).toBe('answered');
  });

  it('请求还没有发出、平台客户端在本机就拒绝：不是传输的失败，按错误本身换', async () => {
    const { team, pulls } = transport({ token: async () => '' });
    const error = await failureOf(pulls.merge(partition, 'p1', merge));
    expect(error).toMatchObject({ code: 'unauthenticated' });
    expect(team.outcome()).toBe('answered');
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('自动重发', () => {
  it('没有收到回应、503、504 与 546 重发，最多发 4 次；每次的地址与请求体逐字节相同', async () => {
    answers(
      offline,
      () => edge('BOOT_ERROR', 503),
      () => edge('WORKER_LIMIT', 546),
      () => Response.json(receipt)
    );
    const { team, pulls, waits } = transport();
    // 不带幂等键：平台客户端在第一次发出之前生成一次，重发不再换
    await expect(pulls.merge(partition, 'p1', unkeyed)).resolves.toEqual(receipt);
    expect(team.outcome()).toBe('answered');
    expect(waits).toEqual([500, 1000, 2000]);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(bodies()[0]).toEqual(expect.stringContaining('"operationId":"'));
    expect(new Set(bodies()).size).toBe(1);
    expect(new Set(fetcher.mock.calls.map(([url]) => url))).toEqual(new Set([`${target}/pulls/p1/merge`]));
    for (const [, init] of fetcher.mock.calls) expect(init).toMatchObject({ method: 'POST', cache: 'no-store' });
  });

  it('按平台给的 Retry-After 等待，单次不超过上限', async () => {
    answers(
      () => busy('2'),
      () => busy('30'),
      () => busy('0'),
      () => Response.json(receipt)
    );
    const { pulls, waits } = transport();
    await pulls.merge(partition, 'p1', merge);
    expect(waits).toEqual([2000, retryPolicy.maxDelayMs, 2000]);
  });

  it('每次重发都换上最新的会话令牌：等待期间令牌可能已刷新', async () => {
    answers(
      () => html(504),
      () => busy('1'),
      () => Response.json(receipt)
    );
    const { pulls } = transport();
    await pulls.merge(partition, 'p1', merge);
    expect(authorizations()).toEqual(['Bearer token-1', 'Bearer token-2', 'Bearer token-3']);
    for (const [, init] of fetcher.mock.calls)
      expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
  });

  it('重发之前取不到令牌：不再重发，按上一次发送的结果结束（那一次可能已经执行）', async () => {
    for (const [reply, outcome] of [
      [offline, 'network'],
      [() => busy('1'), 'unavailable']
    ] as const) {
      fetcher.mockClear();
      answers(reply);
      const token = vi
        .fn<() => Promise<string>>()
        .mockResolvedValueOnce('token')
        .mockRejectedValue(new CollaborationError('unauthenticated', '请重新登录'));
      const { team, pulls } = transport({ token });
      await expect(pulls.merge(partition, 'p1', merge)).rejects.toBeInstanceOf(TeamCommitError);
      expect(team.outcome()).toBe(outcome);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  });

  it('请求挂起时每次满 60 秒中止再重发，用尽为 network；不留下定时器', async () => {
    vi.useFakeTimers();
    try {
      fetcher.mockImplementation(
        (_url, init) =>
          new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
          })
      );
      const { team, pulls } = transport();
      const settled = expect(pulls.merge(partition, 'p1', merge)).rejects.toBeInstanceOf(TeamCommitError);
      await vi.advanceTimersByTimeAsync(59_999);
      expect(fetcher).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetcher).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      await settled;
      expect(team.outcome()).toBe('network');
      expect(fetcher).toHaveBeenCalledTimes(4);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('响应头到了、正文没有读完：也算没有收到回应，重发', async () => {
    const cut = () => {
      const body = new ReadableStream({ start: stream => stream.error(new TypeError('terminated')) });
      return new Response(body, { headers: { 'Content-Type': 'application/json' } });
    };
    answers(cut, () => Response.json(receipt));
    const { team, pulls } = transport();
    await expect(pulls.merge(partition, 'p1', merge)).resolves.toEqual(receipt);
    expect(team.outcome()).toBe('answered');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('不注入等待时按毫秒计时', async () => {
    vi.useFakeTimers();
    try {
      answers(offline, () => Response.json(receipt));
      const { pulls } = transport({ wait: undefined });
      const pending = pulls.merge(partition, 'p1', merge);
      await vi.advanceTimersByTimeAsync(retryPolicy.baseDelayMs - 1);
      expect(fetcher).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toEqual(receipt);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('上下文已切换（cancelled）', () => {
  it('取令牌期间切换：第一次也不发出', async () => {
    let generation = 1;
    const token = async () => {
      generation++;
      return 'token';
    };
    const { team, pulls } = transport({ context: () => generation, token });
    await expect(pulls.merge(partition, 'p1', merge)).rejects.toBeInstanceOf(TeamCommitError);
    expect(team.outcome()).toBe('cancelled');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('等待重发期间切换：不再取令牌，也不再发出', async () => {
    let generation = 1;
    answers(() => busy('1'));
    const { team, pulls, token } = transport({
      context: () => generation,
      wait: async () => {
        generation++;
      }
    });
    await expect(pulls.merge(partition, 'p1', merge)).rejects.toBeInstanceOf(TeamCommitError);
    expect(team.outcome()).toBe('cancelled');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(token).toHaveBeenCalledTimes(1);
  });

  it('重发之前取令牌期间切换：不再发出', async () => {
    let generation = 1;
    answers(() => busy('1'));
    const token = vi.fn(async () => {
      if (token.mock.calls.length > 1) generation++;
      return 'token';
    });
    const { team, pulls } = transport({ context: () => generation, token });
    await expect(pulls.merge(partition, 'p1', merge)).rejects.toBeInstanceOf(TeamCommitError);
    expect(team.outcome()).toBe('cancelled');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

/** 一次命令怎么结束的：发了几次、等了多久、每次的请求体是否同一份，以及界面看到的错误码与说明（成功为 null）。 */
interface Ending {
  readonly sent: number;
  readonly waits: readonly number[];
  readonly distinctBodies: number;
  readonly error: { readonly code: string; readonly message: string } | null;
}
const shown = (error: unknown) => {
  if (!(error instanceof CollaborationError)) throw error;
  return { code: error.code, message: error.message };
};
const measured = () => ({ sent: fetcher.mock.calls.length, distinctBodies: new Set(bodies()).size });
/** 经命令入口的客户端发一条命令。 */
async function throughApi(replies: readonly Reply[]): Promise<Ending> {
  fetcher.mockClear();
  answers(...replies);
  const waits: number[] = [];
  const api = new CollaborationApi(
    '/collaboration-api',
    async () => 'token',
    () => 'same',
    async ms => void waits.push(ms)
  );
  const sent = api.command({ ...partition, name: 'x' }, { type: 'read_notice', id: 'n', operationId: 'op' });
  const error = await sent.then(() => null, shown);
  return { ...measured(), waits, error };
}
/** 经平台客户端与这份传输发一条命令。 */
async function throughTeam(replies: readonly Reply[]): Promise<Ending> {
  fetcher.mockClear();
  answers(...replies);
  const { team, pulls, waits } = transport();
  const error = await pulls.merge(partition, 'p1', merge).then(
    () => null,
    (error: unknown) => {
      expect(error).toBeInstanceOf(TeamCommitError);
      return shown(adminErrorOf(error as TeamCommitError, team.outcome(), { command: 'merge' }));
    }
  );
  return { ...measured(), waits, error };
}

describe('与命令入口的客户端（api.ts）逐项相同：次数、等待、请求体，以及界面看到的错误', () => {
  const unavailable = { code: 'unavailable', message: '服务暂时不可用，请稍后按原请求重试' };
  const uncertain = { code: 'uncertain', message: '请求结果不确定，请确认或重试原请求' };
  const ok: Reply = () => Response.json(receipt);
  const service: Reply = () =>
    Response.json({ error: 'unavailable', message: unavailable.message, details: {} }, { status: 503 });
  const once = { sent: 1, waits: [], distinctBodies: 1 };
  const exhausted = { sent: 4, waits: [500, 1000, 2000], distinctBodies: 1 };
  const cases: readonly (readonly [string, readonly Reply[], Ending])[] = [
    ['成功', [ok], { ...once, error: null }],
    ['断网一次后恢复', [offline, ok], { sent: 2, waits: [500], distinctBodies: 1, error: null }],
    [
      '一直断网',
      [offline],
      { ...exhausted, error: { code: 'network', message: '网络中断：没有收到服务端的回应，可以按原请求重试' } }
    ],
    ['一直是本服务的 503', [service], { ...exhausted, error: unavailable }],
    ['一直是 503 BOOT_ERROR', [() => edge('BOOT_ERROR', 503)], { ...exhausted, error: unavailable }],
    ['一直是 546 WORKER_LIMIT', [() => edge('WORKER_LIMIT', 546)], { ...exhausted, error: unavailable }],
    ['一直是 504 网页', [() => html(504)], { ...exhausted, error: unavailable }],
    ['503 的 JSON 损坏', [() => truncated(503)], { ...exhausted, error: unavailable }],
    [
      '先断网、最后 502 网页',
      [offline, () => html(502)],
      { sent: 2, waits: [500], distinctBodies: 1, error: uncertain }
    ],
    ['502 网页', [() => html(502)], { ...once, error: uncertain }],
    ['不是 JSON 的 418', [() => html(418)], { ...once, error: uncertain }],
    ['2xx 但不是 JSON', [() => html(200)], { ...once, error: uncertain }],
    ['2xx 的 JSON 损坏', [() => truncated(200)], { ...once, error: uncertain }],
    ['2xx 没有正文', [() => new Response(null, { status: 204 })], { ...once, error: uncertain }]
  ];
  it.each(cases)('%s', async (_name, replies, ending) => {
    expect(await throughApi(replies)).toEqual(ending);
    expect(await throughTeam(replies)).toEqual(ending);
  });

  it('不是平台格式的 JSON 错误（Edge 的 500 WORKER_ERROR、网关自己的 error）：不知道有没有执行，按结果不确定，只发一次', async () => {
    const gateway: Reply = () => Response.json({ error: 'requested path is invalid' }, { status: 404 });
    for (const reply of [() => edge('WORKER_ERROR', 500), gateway, () => Response.json(null, { status: 500 })])
      expect(await throughTeam([reply])).toEqual({ ...once, error: uncertain });
  });
});
