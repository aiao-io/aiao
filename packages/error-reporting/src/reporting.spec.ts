import { describe, expect, it } from 'vitest';
import {
  combineReporters,
  consoleReporter,
  consoleTag,
  createErrorReporter,
  deliveryFailedTag,
  errorReport,
  httpReporter,
  redact,
  type ErrorReport
} from './index.js';

/**
 * 同一组用例在 Node（vitest）与打包后的 Deno（Supabase Edge Runtime）、Workers（workerd）里各跑一遍（`test-runtimes` 目标），
 * 因此只用 fetch 与标准库，不用 `vi`、`node:*` 与 Buffer。
 * 脱敏清单以本文件的负例为门禁：新增脱敏字段时同时在 {@link secrets} 里补负例。
 */
const accessToken =
  'eyJhbGciOiJFUzI1NiIsImtpZCI6ImxvY2FsIiwidHlwIjoiSldUIn0.eyJzdWIiOiJ1c2VyIiwicm9sZSI6ImF1dGhlbnRpY2F0ZWQifQ.c2lnbmF0dXJlLXNpZ25hdHVyZQ';
const secrets = {
  accessToken,
  bearer: 'opaque-refresh-like-token',
  refreshToken: 'v1.refresh-token-value',
  basic: 'dXNlcjpwYXNzd29yZA==',
  // 运行时拼出 Supabase 新格式的 secret key：仓库的密钥扫描不会把测试数据当成泄露
  apiKey: ['sb', 'secret', 'N7UND0UgjKTVK-Uodkm0Hg_xSvEMPvz'].join('_'),
  legacyApiKey: 'legacy-apikey-value',
  password: 'pa55-w0rd',
  email: 'invitee.person+team@example.com',
  otp: '493817',
  rawToken: 'raw-invitation-token',
  hash: 'a3f1c2d4e5b6a7980123456789abcdef0123456789abcdef0123456789abcdef',
  query: 'invite_code=4fz9'
};
const leaks = (text: string) => Object.entries(secrets).filter(([, value]) => text.includes(value));

describe('脱敏（AC#1）', () => {
  it('去掉令牌、Authorization 头、API key、连接串口令、邮箱、验证码与长摘要', () => {
    const text = [
      `jwt ${secrets.accessToken}`,
      `Authorization: Bearer ${secrets.bearer}`,
      `Authorization: Basic ${secrets.basic}`,
      `{"refresh_token":"${secrets.refreshToken}"}`,
      `apikey ${secrets.apiKey}`,
      `apikey=${secrets.legacyApiKey}`,
      `postgres://app_role:${secrets.password}@pooler:6432/postgres`,
      `Key (email)=(${secrets.email}) already exists`,
      `otp ${secrets.otp} for user`,
      `{"tokenHash":"${secrets.rawToken}"}`,
      `token_hash=${secrets.hash}`
    ].join('\n');
    const clean = redact(text);
    expect(leaks(clean)).toEqual([]);
    expect(clean).toContain('[jwt]');
    expect(clean).toContain('Bearer [token]');
    expect(clean).toContain('postgres://app_role:[password]@pooler:6432/postgres');
    expect(clean).toContain('Key (email)=([email]) already exists');
    expect(clean).toContain('otp [digits] for user');
  });
  it('请求体整段出现在错误里时，其中的令牌与邮箱同样被脱敏', () => {
    const body = JSON.stringify({ type: 'accept_invite', id: 'invite', tokenHash: secrets.rawToken });
    const clean = redact(`failed to process ${body}`);
    expect(leaks(clean)).toEqual([]);
    expect(clean).toContain('"type":"accept_invite"');
    expect(clean).toContain('"tokenHash":"[redacted]');
    expect(leaks(redact(`{"command":{"tokenHash":"${secrets.rawToken}"},"email":"${secrets.email}"}`))).toEqual([]);
  });
  it('保留排障需要的内容：UUID 标识、SQLSTATE、短数字与压缩产物里的堆栈行列号', () => {
    const text =
      'team 0b4f8a8e-5c6f-4b44-9d43-97e34cbb6c21 failed with 23505 after 3 retries\n' +
      '    at file:///home/deno/functions/app/dist/bundle.js:1:345678';
    expect(redact(text)).toBe(text);
  });
  it('UUID 整个保留，第一段恰好全是数字时也不当成验证码：报告靠它对上请求与记录', () => {
    const text =
      'preview 01901234-0000-7000-8000-000000000001 was not found, operation=98765432-1ABC-4def-9012-345678901234';
    expect(redact(text)).toBe(text);
    // 只认整个 UUID：别的带连字符的号码照样去掉
    for (const tail of ['1234', '2026-1222-x', '2026-1222-7000-800000000001'])
      expect(redact(`code ${secrets.otp}-${tail}`)).toBe(`code [digits]-${tail}`);
  });
  it('边界：未标注的裸串不做猜测替换（调用方不得把秘密写进错误消息、详情与堆栈）', () => {
    expect(redact('lookup failed for opaque-value-without-label')).toBe('lookup failed for opaque-value-without-label');
  });
});

describe('错误报告（AC#1、AC#2）', () => {
  const failure = () =>
    Object.assign(new Error(`insert failed for ${secrets.email} with token ${secrets.accessToken}`), {
      code: '23505',
      detail: `Key (email)=(${secrets.email}) already exists`,
      query: `INSERT … '${secrets.rawToken}'`,
      parameters: [secrets.password],
      headers: { authorization: `Bearer ${secrets.bearer}` }
    });
  it('只取错误名、消息、SQLSTATE、详情与堆栈，全部脱敏；请求只带方法与路径，不带查询串', () => {
    const report = errorReport(failure(), {
      entry: 'edge',
      release: 'r-20261118-1',
      source: 'request',
      request: { method: 'POST', path: `/workspaces/team/assets/commands?${secrets.query}&otp=${secrets.otp}` },
      now: new Date('2026-11-18T08:00:00Z')
    });
    expect(report).toMatchObject({
      at: '2026-11-18T08:00:00.000Z',
      entry: 'edge',
      release: 'r-20261118-1',
      source: 'request',
      request: { method: 'POST', path: '/workspaces/team/assets/commands' },
      error: { name: 'Error', code: '23505', detail: 'Key (email)=([email]) already exists' }
    });
    expect(Object.keys(report.error).sort()).toEqual(['code', 'detail', 'message', 'name', 'stack']);
    expect(report.error.message).toBe('insert failed for [email] with token [jwt]');
    // 负例扫描：整份载荷里没有任何一项敏感值；查询文本、绑定参数与请求头从不进入报告
    const payload = JSON.stringify(report);
    expect(leaks(payload)).toEqual([]);
    expect(payload.includes('INSERT')).toBe(false);
    expect(payload.includes('authorization')).toBe(false);
  });
  it('非 Error 的值按文本脱敏；错误名、错误码与请求方法不合规时不原样带出', () => {
    const report = errorReport(`thrown ${secrets.email}`, { entry: 'node', release: null, source: 'pool' });
    expect(report.error).toEqual({
      name: 'NonError',
      message: 'thrown [email]',
      code: null,
      detail: null,
      stack: null
    });
    expect(report.request).toBeNull();
    const odd = Object.assign(new Error('x'), { code: `bad code ${secrets.otp}` });
    odd.name = `Name ${secrets.email}`;
    const oddReport = errorReport(odd, {
      entry: 'node',
      release: null,
      source: 'request',
      request: { method: `GET ${secrets.email}`, path: '/x' }
    });
    expect(oddReport.error).toMatchObject({ name: 'Error', code: null });
    expect(oddReport.request).toEqual({ method: 'Error', path: '/x' });
    expect(
      errorReport(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }), {
        entry: 'n',
        release: null,
        source: 'pool'
      }).error.code
    ).toBe('ECONNREFUSED');
  });
  it('请求带操作 ID 时写进报告；不合规的（可能夹带用户数据）与没有的都不出现这一项', () => {
    const requestOf = (operationId?: string) =>
      errorReport(new Error('x'), {
        entry: 'node',
        release: null,
        source: 'request',
        request: { method: 'POST', path: '/x', operationId }
      }).request;
    const operationId = '0190a0b0-0000-7000-8000-000000000001';
    expect(requestOf(operationId)).toEqual({ method: 'POST', path: '/x', operationId });
    expect(Object.keys(requestOf() ?? {})).toEqual(['method', 'path']);
    for (const bad of ['', `mail ${secrets.email}`, secrets.email, 'x'.repeat(129)])
      expect(Object.keys(requestOf(bad) ?? {})).toEqual(['method', 'path']);
    // 形状合规的操作 ID 照样过一遍脱敏
    expect(requestOf(secrets.otp)?.operationId).toBe('[digits]');
  });
  it('包装过的错误带上原错误的错误名、消息、SQLSTATE 与详情，同样脱敏；cause 不是 Error 时不带（可能是业务数据）', () => {
    const wrapped = new Error('extension failed', { cause: failure() });
    const report = errorReport(wrapped, { entry: 'edge', release: null, source: 'request' });
    expect(report.error.message).toBe('extension failed');
    expect(report.error.cause).toEqual({
      name: 'Error',
      message: 'insert failed for [email] with token [jwt]',
      code: '23505',
      detail: 'Key (email)=([email]) already exists'
    });
    const payload = JSON.stringify(report);
    expect(leaks(payload)).toEqual([]);
    expect(payload.includes('INSERT')).toBe(false);
    const data = new Error('extension answered badly', { cause: { title: 'record content' } });
    const plain = errorReport(data, { entry: 'edge', release: null, source: 'request' });
    expect(Object.keys(plain.error).sort()).toEqual(['code', 'detail', 'message', 'name', 'stack']);
    expect(JSON.stringify(plain).includes('record content')).toBe(false);
  });
  it('超长的消息、详情与堆栈截断', () => {
    const long = Object.assign(new Error('x'.repeat(5000)), { detail: 'y'.repeat(5000) });
    long.stack = 'z'.repeat(9000);
    const report = errorReport(long, { entry: 'node', release: null, source: 'request' });
    expect(report.error.message.length).toBeLessThanOrEqual(1000);
    expect(report.error.message.endsWith('…')).toBe(true);
    expect((report.error.detail ?? '').length).toBeLessThanOrEqual(1000);
    expect((report.error.stack ?? '').length).toBeLessThanOrEqual(4000);
  });
});

const sample = (): ErrorReport =>
  errorReport(new Error(`boom ${secrets.email}`), { entry: 'node', release: 'r1', source: 'request' });

describe('上报器（AC#2、AC#3、AC#4）', () => {
  it('控制台上报器写一行可解析的 JSON，标签固定为 AIAO_ERROR，便于日志汇按行收集', async () => {
    const lines: string[] = [];
    await consoleReporter(line => lines.push(line)).report(sample());
    expect(consoleTag).toBe('AIAO_ERROR');
    expect(lines).toHaveLength(1);
    expect(lines[0].startsWith('AIAO_ERROR ')).toBe(true);
    expect(JSON.parse(lines[0].slice('AIAO_ERROR '.length))).toMatchObject({ release: 'r1', error: { name: 'Error' } });
    expect(leaks(lines[0])).toEqual([]);
  });
  it('HTTP 上报器以 JSON POST 给收集器，收集器收到的就是脱敏后的报告', async () => {
    const posted: Request[] = [];
    const ok = httpReporter({
      url: 'https://collector.example/ingest?key=collector-secret',
      fetch: async (input, init) => {
        posted.push(new Request(input, init));
        return new Response(null, { status: 202 });
      }
    });
    const report = sample();
    await ok.report(report);
    expect(posted).toHaveLength(1);
    expect(posted[0].method).toBe('POST');
    expect(posted[0].headers.get('content-type')).toBe('application/json');
    expect(await posted[0].json()).toEqual(report);
  });
  it('投递失败（非 2xx 或不可达）只记一行，不抛回业务，也不带收集器地址', async () => {
    const failures: string[] = [];
    const down = httpReporter({
      url: 'https://collector.example/ingest?key=collector-secret',
      fetch: async () => new Response('nope', { status: 500 }),
      onFailure: line => failures.push(line)
    });
    await expect(down.report(sample())).resolves.toBeUndefined();
    const unreachable = httpReporter({
      url: 'https://collector.example/ingest?key=collector-secret',
      fetch: async () => {
        throw new TypeError('fetch failed: https://collector.example/ingest?key=collector-secret');
      },
      onFailure: line => failures.push(line)
    });
    await expect(unreachable.report(sample())).resolves.toBeUndefined();
    expect(deliveryFailedTag).toBe('AIAO_ERROR_DELIVERY_FAILED');
    expect(failures).toEqual(['AIAO_ERROR_DELIVERY_FAILED status 500', 'AIAO_ERROR_DELIVERY_FAILED TypeError']);
    expect(failures.join('\n').includes('collector')).toBe(false);
  });
  it('HTTP 上报器有超时：收集器不应答时按时放弃，只记一行', async () => {
    const failures: string[] = [];
    let signal: AbortSignal | null | undefined;
    const hanging = httpReporter({
      url: 'https://collector.example/ingest',
      timeoutMs: 20,
      fetch: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          signal = init?.signal;
          signal?.addEventListener('abort', () => reject(signal?.reason));
        }),
      onFailure: line => failures.push(line)
    });
    await hanging.report(sample());
    expect(signal?.aborted).toBe(true);
    expect(failures).toEqual(['AIAO_ERROR_DELIVERY_FAILED TimeoutError']);
  });
  it('两种上报器互换时交出的报告一致：控制台行的 JSON 与收集器收到的 JSON 相同', async () => {
    const report = errorReport(new Error(`boom ${secrets.email} ${secrets.accessToken}`), {
      entry: 'edge',
      release: null,
      source: 'request',
      request: { method: 'GET', path: `/x?${secrets.query}` }
    });
    const lines: string[] = [];
    const bodies: unknown[] = [];
    const reporters = [
      consoleReporter(line => lines.push(line)),
      httpReporter({
        url: 'https://collector.example/ingest',
        fetch: async (_input, init) => {
          bodies.push(JSON.parse(String(init?.body)));
          return new Response(null, { status: 204 });
        }
      })
    ];
    for (const reporter of reporters) await reporter.report(report);
    expect(JSON.parse(lines[0].slice(`${consoleTag} `.length))).toEqual(bodies[0]);
    expect(leaks(lines[0] + JSON.stringify(bodies))).toEqual([]);
  });
  it('组合上报器依次交给每一个', async () => {
    const seen: string[] = [];
    await combineReporters([
      { report: async () => void seen.push('a') },
      { report: async () => void seen.push('b') }
    ]).report(sample());
    expect(seen).toEqual(['a', 'b']);
  });
  it('createErrorReporter 总是写控制台，给了收集器地址时另发 HTTP；空地址等同未配置', async () => {
    const lines: string[] = [];
    const bodies: unknown[] = [];
    const fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(init?.body);
      return new Response(null, { status: 204 });
    };
    await createErrorReporter({
      collectorUrl: 'https://collector.example/ingest',
      fetch,
      write: line => lines.push(line)
    }).report(sample());
    await createErrorReporter({ collectorUrl: '', fetch, write: line => lines.push(line) }).report(sample());
    await createErrorReporter({ fetch, write: line => lines.push(line) }).report(sample());
    expect(lines).toHaveLength(3);
    expect(bodies).toHaveLength(1);
  });
});
