import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { removeOtpAccounts } from './lib/otp-accounts.mjs';

/**
 * AC#4（验证码登录）预演结束后清理它在 Auth 里建的账号（ADMIN-US-217，`e2e-deployed.mjs`）：
 * 列表要翻页取完，每次 DELETE 都要检查响应，失败如实报告而不是静默。
 */
const supabaseUrl = 'http://127.0.0.1:4500';
const serviceKey = 'service-role-key-for-the-test';
const otp = index => ({ id: `otp-id-${index}`, email: `otp-${(index + 4096).toString(16)}-a1b@admin-template.test` });
const other = index => ({ id: `other-${index}`, email: `member-${index}@admin-template.local` });

/** 用户列表按 id 排好：`otpAt` 里的位置放 OTP 账号，其余是别的账号。 */
function users(total, otpAt) {
  return Array.from({ length: total }, (_, index) => (otpAt.includes(index) ? otp(index) : other(index)));
}

/**
 * GoTrue 管理接口的替身：`GET /auth/v1/admin/users?page=&per_page=`（页码从 1 开始，`per_page` 可被服务端压低）与
 * `DELETE /auth/v1/admin/users/:id`。`deleteResult(id)` 返回状态码，或抛错模拟网络故障。
 */
function authServer({
  all,
  cap = Infinity,
  listStatus = 200,
  ignorePage = false,
  deleteResult = () => 200,
  body
} = {}) {
  const calls = [];
  const fetcher = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    calls.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: init.headers });
    if (method === 'GET' && url.pathname === '/auth/v1/admin/users') {
      if (listStatus !== 200) return Response.json({ message: 'denied' }, { status: listStatus });
      if (body !== undefined) return Response.json(body);
      const page = ignorePage ? 1 : Number(url.searchParams.get('page') ?? 1);
      const size = Math.min(Number(url.searchParams.get('per_page') ?? 50), cap);
      return Response.json({ users: all.slice((page - 1) * size, page * size), aud: 'authenticated' });
    }
    const target = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(url.pathname);
    if (method === 'DELETE' && target) {
      const status = deleteResult(target[1]);
      return status < 300 ? Response.json({}, { status }) : Response.json({ message: 'nope' }, { status });
    }
    throw new Error(`未预期的请求：${method} ${url.pathname}`);
  };
  return {
    fetcher,
    pages: () => calls.filter(call => call.method === 'GET').map(call => Number(call.query.page)),
    deleted: () => calls.filter(call => call.method === 'DELETE').map(call => call.path.split('/').at(-1)),
    calls
  };
}
const run = server => removeOtpAccounts(server.fetcher, { supabaseUrl, serviceKey });

describe('清理 AC#4 用例建的账号', () => {
  it('账号多于一页（per_page=1000）也翻页取完：分布在第 1、2、3 页的 OTP 账号都删', async () => {
    const all = users(2600, [3, 1500, 2599]);
    const server = authServer({ all });
    const result = await run(server);
    assert.deepEqual(result, { removed: 3, failures: [] });
    assert.deepEqual(server.deleted(), ['otp-id-3', 'otp-id-1500', 'otp-id-2599']);
    // 翻到取完为止：第 4 页是空页
    assert.deepEqual(server.pages(), [1, 2, 3, 4]);
    assert.ok(server.calls.filter(call => call.method === 'GET').every(call => call.query.per_page === '1000'));
  });
  it('服务端把每页压到比请求的小也照样取全：不假设一页有多少个', async () => {
    const server = authServer({ all: users(120, [0, 60, 119]), cap: 50 });
    assert.deepEqual(await run(server), { removed: 3, failures: [] });
    assert.deepEqual(server.pages(), [1, 2, 3, 4]);
  });
  it('只删 otp-*@admin-template.test：初始管理员、长得像的邮箱、没有邮箱的账号都不碰', async () => {
    const all = [
      otp(0),
      { id: 'owner', email: 'owner@admin-template.local' },
      { id: 'other-domain', email: 'otp-abc@example.com' },
      { id: 'upper', email: 'otp-ABC@admin-template.test' },
      { id: 'prefix', email: 'xotp-abc@admin-template.test' },
      { id: 'suffix', email: 'otp-abc@admin-template.test.evil.com' },
      { id: 'no-email', email: null },
      { id: 'phone-only' }
    ];
    const server = authServer({ all });
    assert.deepEqual(await run(server), { removed: 1, failures: [] });
    assert.deepEqual(server.deleted(), ['otp-id-0']);
  });
  it('DELETE 带着 service key 的头发出', async () => {
    const server = authServer({ all: users(3, [1]) });
    await run(server);
    for (const call of server.calls) {
      assert.equal(call.headers.apikey, serviceKey);
      assert.equal(call.headers.authorization, `Bearer ${serviceKey}`);
    }
  });
  it('DELETE 返回非 2xx 或网络出错：记入失败、不算已删除，其余账号照常删除', async () => {
    const server = authServer({
      all: users(10, [1, 2, 3, 4]),
      deleteResult: id => {
        if (id === 'otp-id-1') return 401;
        if (id === 'otp-id-2') return 404;
        if (id === 'otp-id-3') throw new Error('socket hang up');
        return 200;
      }
    });
    const result = await run(server);
    assert.equal(result.removed, 1);
    assert.deepEqual(server.deleted(), ['otp-id-1', 'otp-id-2', 'otp-id-3', 'otp-id-4']);
    assert.equal(result.failures.length, 3);
    assert.match(result.failures[0], /otp-id-1.*HTTP 401/);
    assert.match(result.failures[1], /otp-id-2.*HTTP 404/);
    assert.match(result.failures[2], /otp-id-3.*socket hang up/);
    // 报告里不带密钥
    assert.ok(!JSON.stringify(result).includes(serviceKey));
  });
  it('列账号失败（401、5xx、网络错误）：报告原因、不发任何 DELETE，也不抛错打断后面的记录', async () => {
    for (const listStatus of [401, 500]) {
      const server = authServer({ all: users(5, [1]), listStatus });
      const result = await run(server);
      assert.equal(result.removed, 0);
      assert.equal(result.failures.length, 1);
      assert.match(result.failures[0], new RegExp(`读取 Auth 账号列表失败.*HTTP ${listStatus}`));
      assert.deepEqual(server.deleted(), []);
    }
    const broken = await removeOtpAccounts(
      async () => {
        throw new Error('connect ECONNREFUSED');
      },
      { supabaseUrl, serviceKey }
    );
    assert.equal(broken.removed, 0);
    assert.match(broken.failures[0], /读取 Auth 账号列表失败.*ECONNREFUSED/);
  });
  it('响应不是 { users: [...] }，或服务端忽略页码（总返回同一页）：当作失败，不空转也不死循环', async () => {
    for (const body of [{ message: 'oops' }, { users: 'none' }, [], null]) {
      const result = await run(authServer({ all: [], body }));
      assert.equal(result.removed, 0);
      assert.match(result.failures[0], /读取 Auth 账号列表失败.*users/);
    }
    const stuck = authServer({ all: users(30, [1]), ignorePage: true });
    const result = await run(stuck);
    assert.equal(result.removed, 0);
    assert.match(result.failures[0], /分页没有前进/);
    assert.equal(stuck.pages().length, 2);
    assert.deepEqual(stuck.deleted(), []);
  });
  it('没有 OTP 账号时什么都不删', async () => {
    const server = authServer({ all: users(5, []) });
    assert.deepEqual(await run(server), { removed: 0, failures: [] });
    assert.deepEqual(server.deleted(), []);
  });
});
