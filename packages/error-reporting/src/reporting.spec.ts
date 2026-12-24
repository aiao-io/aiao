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
  it('键名按词认：驼峰、带前后缀、全大写与带连字符的写法都算，值整个替换', () => {
    const keys = [
      ...['refreshToken', 'accessToken', 'apiKey', 'clientSecret', 'newPassword', 'inviteTokenHash', 'APIKey'],
      ...['DB_PASSWORD', 'PGPASSWORD', 'stripe_secret_key', 'SECRET_ACCESS_KEY', 'password_hash', 'PASSWORD_2'],
      ...['x-api-key', 'X-Auth-Token', 'refreshtoken', 'smsOtp', 'smsotp', 'OTP_CODE', 'secret_id']
    ];
    for (const key of keys) {
      expect(redact(`${key}=s3cr3t`)).toBe(`${key}=[redacted]`);
      expect(redact(`/callback?${key}=s3cr3t&page=2`)).toBe(`/callback?${key}=[redacted]&page=2`);
      expect(redact(`${key}: s3cr3t, retry`)).toBe(`${key}: [redacted], retry`);
      expect(redact(JSON.stringify({ [key]: 's3cr3t', type: 'x' }))).toBe(`{"${key}":"[redacted]","type":"x"}`);
      expect(redact(`{ ${key}: 's3cr3t', type: 'x' }`)).toBe(`{ ${key}: '[redacted]', type: 'x' }`);
    }
  });
  it('引号里的值连同空格、逗号与转义的引号一起替换；JSON 里再套一层 JSON 时同样认得出键名', () => {
    expect(redact(JSON.stringify({ password: 'a b, c"d;e', id: 7 }))).toBe('{"password":"[redacted]","id":7}');
    const nested = redact(JSON.stringify({ body: JSON.stringify({ refreshToken: 'raw one', type: 'x' }) }));
    expect(nested).toContain('refreshToken');
    expect(nested.includes('raw')).toBe(false);
    expect(nested.includes('one')).toBe(false);
  });
  it('只是含有这些字母的键，与说明令牌、口令的数量、类型、标识、时间的键都保留', () => {
    const kept = [
      ...['tokenCount', 'token_type', 'tokenId', 'api_key_id', 'secretName', 'password_updated_at', 'tokenExpiresIn'],
      ...['otpLength', 'passwordMinLength', 'max_tokens', 'tokens', 'tokenizer', 'passwordless', 'passwordlessLogin'],
      ...['isTokenValid', 'tokenExpired', 'passwordChanged', 'JsonWebTokenError', 'InvalidTokenException'],
      ...['monkey', 'keyboard', 'author', 'secretary', 'key', 'primaryKey', 'laptop', 'compass']
    ];
    for (const key of kept) {
      for (const text of [`${key}=value`, `${key}: value`, `{"${key}":"value"}`]) expect(redact(text)).toBe(text);
      const detail = `Key (${key})=(value) already exists.`;
      expect(redact(detail)).toBe(detail);
    }
  });
  it('不敏感的键不挡住它的值里敏感的键', () => {
    expect(redact('error: token=s3cr3t')).toBe('error: token=[redacted]');
    expect(redact('{"message":"bad apiKey=s3cr3t"}')).toBe('{"message":"bad apiKey=[redacted]"}');
    expect(redact('reset_link=https://app.example/reset?token=s3cr3t')).toBe(
      'reset_link=https://app.example/reset?token=[redacted]'
    );
  });
  it('敏感键的值本身又是一个键时，后一个键的值也替换', () => {
    expect(redact('invalid refreshToken: password: s3cr3t')).toBe('invalid refreshToken: [redacted] [redacted]');
    expect(redact('invalid refreshToken: password="s3 cr3t"')).toBe('invalid refreshToken: [redacted]"[redacted]"');
  });
  it('数据库报错里的 (列)=(值)：有一列敏感就整段替换，列名与后面的说明保留', () => {
    const cases = [
      ['Key (token)=(s3cr3t) already exists.', 'Key (token)=([redacted]) already exists.'],
      ['Key ("refreshToken")=(s3cr3t) already exists.', 'Key ("refreshToken")=([redacted]) already exists.'],
      ['Key (lower(token::text))=(s3cr3t) already exists.', 'Key (lower(token::text))=([redacted]) already exists.'],
      [
        "Key (encode(digest(token, 'sha256'::text), 'hex'::text))=(s3cr3t) is duplicated.",
        "Key (encode(digest(token, 'sha256'::text), 'hex'::text))=([redacted]) is duplicated."
      ],
      [
        'Key (team_id, token_hash)=(t1, s3cr3t) is not present in table "invites".',
        'Key (team_id, token_hash)=([redacted]) is not present in table "invites".'
      ],
      // 列表达式嵌套多少层、字符串字面量里有没有括号都认得出
      [
        "Key (team, COALESCE(NULLIF(lower(token::text), ''::text), '-'::text))=(7, s3cr3t) already exists.",
        "Key (team, COALESCE(NULLIF(lower(token::text), ''::text), '-'::text))=([redacted]) already exists."
      ],
      [
        "Key (split_part(token::text, ')'::text, 1))=(s3cr3t) already exists.",
        "Key (split_part(token::text, ')'::text, 1))=([redacted]) already exists."
      ],
      // 值里带「右括号 + 换行」时不提前收尾
      [
        'Key (name, api_key)=(Acme)\nLtd, s3cr3t) already exists.\nnext line',
        'Key (name, api_key)=([redacted]) already exists.\nnext line'
      ],
      // 值里的括号不转义：替换到报错自己的那个右括号为止
      [
        'Key (name, api_key)=(Acme (Shanghai) Ltd, s3)cr3t) is still referenced from table "keys".',
        'Key (name, api_key)=([redacted]) is still referenced from table "keys".'
      ],
      [
        'Key (room, token)=(r1, s3cr3t) conflicts with existing key (room, token)=(r1, s3cr3t2).',
        'Key (room, token)=([redacted]) conflicts with existing key (room, token)=([redacted]).'
      ],
      [
        'Partition key of the failing row contains (region, secret) = (cn, s3cr3t).\nnext line',
        'Partition key of the failing row contains (region, secret) = ([redacted]).\nnext line'
      ],
      // 认不出右括号后面的说明时宁可多替换：后面的内容一并去掉
      ['键值"(token)=(s3cr3t)" 已经存在', '键值"(token)=([redacted]']
    ];
    for (const [text, expected] of cases) expect(redact(text)).toBe(expected);
    const harmless = 'Key (team_id, number)=(0b4f8a8e-5c6f-4b44-9d43-97e34cbb6c21, 7) already exists.';
    expect(redact(harmless)).toBe(harmless);
    // 括号外面提到令牌，不影响列名都不敏感的片段
    const mentioned = `invalid token (see docs): ${harmless}`;
    expect(redact(mentioned)).toBe(mentioned);
  });
  it('连接串没有用户名时口令同样替换', () => {
    expect(redact('redis://:s3cr3t@cache:6379/0')).toBe('redis://:[password]@cache:6379/0');
  });
  it('相邻的邮箱逐个替换', () => {
    expect(redact('to=a@b.example%2Cc@d.example,e@f.example')).toBe('to=[email][email],[email]');
  });
  it.each([
    ['一个长词', 'a'],
    ['点号分隔的长串', 'a.'],
    ['连字符', '-'],
    ['驼峰长词', 'aB'],
    ['下划线分隔的长键名', 'a_'],
    ['令牌头反复出现', 'eyJ-'],
    ['敏感键反复出现', 'token '],
    ['没有闭合的列名', '(a'],
    ['嵌套的括号', '((a)'],
    ['没有结尾的键值片段', '(id)=('],
    ['右括号反复出现', '(token)=(a) '],
    ['有固定说明的片段反复出现', '(token)=(a) already exists '],
    ['嵌套很深的列名', '(id)=(((']
  ])('长输入按长度线性处理：%s', (_label, unit) => {
    const text = `${unit.repeat(50_000 / unit.length)}=x`;
    const started = performance.now();
    redact(text);
    expect(performance.now() - started).toBeLessThanOrEqual(1_000);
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
