import { afterEach, describe, expect, it, vi } from 'vitest';
import { authProbe, databaseProbe, healthCheck, type HealthProbe } from './health.js';

/**
 * 健康检查（ADMIN-US-217 AC#7）：Node 与 Edge 两个入口的 `GET /health` 都由它给出——数据库与 Auth 各探一次，
 * 全部可用为 ok（200），任一不可用为 unavailable（503）；只报状态、耗时与可公开的原因，不带任何连接串、密钥或错误原文。
 */
const ok: HealthProbe = async () => undefined;
/** 耗时取 `now()` 的差：两个探针并行，各自的起止时刻交错，这里只断言它是数字。 */
const latency = expect.any(Number) as number;
afterEach(() => {
  vi.useRealTimers();
});
/** 记录数据库探针发出的查询（pg 的查询配置：文本与客户端等应答的上限）。 */
const probeQuery = () =>
  vi.fn<(config: { text: string; query_timeout: number }) => Promise<{ rows: unknown[] }>>(async () => ({ rows: [] }));

describe('健康检查', () => {
  it('数据库与 Auth 都可用时为 ok，带入口与发布标识', async () => {
    let now = 1000;
    const check = healthCheck({
      entry: 'edge',
      release: 'r-1',
      probes: { database: ok, auth: ok },
      now: () => (now += 5)
    });
    const report = await check();
    expect(report).toEqual({
      status: 'ok',
      entry: 'edge',
      release: 'r-1',
      checks: { database: { status: 'ok', latencyMs: latency }, auth: { status: 'ok', latencyMs: latency } }
    });
    expect(report.checks.database.latencyMs).toBeGreaterThan(0);
  });
  it('任一组件失败即 unavailable；只给出可公开的原因（SQLSTATE、HTTP 状态），不带错误原文', async () => {
    // 错误原文里带着连接串与口令（运行时拼出，仓库的密钥扫描不会把测试数据当成泄露）
    const password = 'secret';
    const leaking = Object.assign(new Error(`password authentication failed: postgres://u:${password}@db/postgres`), {
      code: '28P01'
    });
    const check = healthCheck({
      entry: 'node',
      release: null,
      probes: {
        database: async () => {
          throw leaking;
        },
        auth: authProbe({
          url: 'http://kong:8000',
          key: 'anon-key',
          fetch: async () => new Response('{"msg":"down"}', { status: 503 })
        })
      }
    });
    const report = await check();
    expect(report).toEqual({
      status: 'unavailable',
      entry: 'node',
      release: null,
      checks: {
        database: { status: 'unavailable', latencyMs: latency, reason: 'error', code: '28P01' },
        auth: { status: 'unavailable', latencyMs: latency, reason: 'status', code: '503' }
      }
    });
    expect(JSON.stringify(report)).not.toContain('secret');
  });
  it('探针超时按不可用处理，不等它返回', async () => {
    vi.useFakeTimers();
    const hanging: HealthProbe = signal =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    const pending = healthCheck({
      entry: 'edge',
      release: null,
      probes: { database: hanging, auth: ok },
      timeoutMs: 100
    })();
    await vi.advanceTimersByTimeAsync(150);
    const report = await pending;
    expect(report.status).toBe('unavailable');
    expect(report.checks.database).toMatchObject({ status: 'unavailable', reason: 'timeout' });
    expect(report.checks.auth.status).toBe('ok');
  });
  it('数据库探针以专用角色读一行治理表：连接、认证与授权都在其中', async () => {
    const query = probeQuery();
    await databaseProbe({ query })(new AbortController().signal);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0].text).toMatch(/; SELECT team_id FROM admin_private\.workspaces LIMIT 1$/);
  });
  it('数据库探针的工作本身有界：超时后不长期占用连接池（pg 的查询不接受 signal）', async () => {
    const query = probeQuery();
    await databaseProbe({ query })(new AbortController().signal);
    const [{ text, query_timeout: readTimeout }] = query.mock.calls[0];
    // 服务端：语句时限只作用于这次探测（同一条多语句查询的隐式事务，结束即失效），数据库挂起或等锁时由数据库取消语句
    const statementTimeout = Number(/^SET LOCAL statement_timeout = (\d+);/.exec(text)?.[1]);
    expect(statementTimeout).toBeGreaterThan(0);
    expect(statementTimeout).toBeLessThanOrEqual(3000);
    // 客户端：连接黑洞时等应答的上限，到时 pg 以错误结束查询，连接池销毁这条连接、归还槽位
    expect(readTimeout).toBeGreaterThanOrEqual(statementTimeout);
    expect(readTimeout).toBeLessThanOrEqual(5000);
  });
  it('并发与短时间内的重复请求共用同一次探测：未鉴权的 /health 放大不到数据库与 Auth', async () => {
    let clock = 0;
    const calls = { database: 0, auth: 0 };
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => (release = resolve));
    const check = healthCheck({
      entry: 'edge',
      release: null,
      probes: {
        database: async () => {
          calls.database++;
          await gate;
        },
        auth: async () => {
          calls.auth++;
        }
      },
      now: () => clock
    });
    const concurrent = [check(), check(), check()];
    release();
    const reports = await Promise.all(concurrent);
    expect(reports.every(report => report.status === 'ok')).toBe(true);
    expect(calls).toEqual({ database: 1, auth: 1 });
    clock += 500;
    await check();
    expect(calls).toEqual({ database: 1, auth: 1 });
    clock += 1000;
    await check();
    expect(calls).toEqual({ database: 2, auth: 2 });
  });
  it('Auth 探针带公开 key 访问 GoTrue 的健康接口，2xx 即可用', async () => {
    const requests: Request[] = [];
    const probe = authProbe({
      url: 'http://kong:8000//',
      key: 'anon-key',
      fetch: async (input, init) => {
        requests.push(new Request(input, init));
        return new Response('{}', { status: 200 });
      }
    });
    await probe(new AbortController().signal);
    expect(requests.map(request => [request.url, request.headers.get('apikey')])).toEqual([
      ['http://kong:8000/auth/v1/health', 'anon-key']
    ]);
    const unreachable = authProbe({
      url: 'http://kong:8000',
      key: 'anon-key',
      fetch: async () => {
        throw new TypeError('fetch failed');
      }
    });
    const report = await healthCheck({ entry: 'edge', release: null, probes: { database: ok, auth: unreachable } })();
    expect(report.checks.auth).toMatchObject({ status: 'unavailable', reason: 'error' });
    expect(report.checks.auth).not.toHaveProperty('code');
  });
});
