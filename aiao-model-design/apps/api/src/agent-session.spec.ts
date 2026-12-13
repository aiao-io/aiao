import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_TASK, agentConfig, startAgentSession, type AgentEnvironment } from './agent-session';

const upstream = vi.fn<typeof fetch>();
const env: AgentEnvironment = { TRIGGER_SECRET_KEY: 'tr_secret', TRIGGER_API_URL: 'https://trigger.example.com/' };
const user = 'b1946ac9-2b4f-4a47-9c3e-7e6f1a0c5d21';
const chatId = `md-${user}-0b5f2c8a-1d2e-4f3a-9b8c-7d6e5f4a3b2c`;

function sessionRequest(body: unknown, origin = 'https://designer.example'): Request {
  return new Request(`${origin}/api/agent/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

const configRequest = (origin = 'https://designer.example') => new Request(`${origin}/api/agent/config`);

beforeEach(() => {
  vi.stubGlobal('fetch', upstream);
  upstream.mockResolvedValue(
    Response.json({ id: 'session_1', publicAccessToken: 'pat-1', isCached: false }, { status: 201 })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('agentConfig', () => {
  it('大量非末尾斜杠仍可在有界时间内处理，保留路径并移除末尾斜杠', async () => {
    const probe = `
      import assert from 'node:assert/strict';
      const { agentConfig } = await import(process.argv[1]);
      const path = 'https://trigger.example.com/' + '/'.repeat(1_000_000) + 'segment';
      const request = new Request('https://designer.example/api/agent/config');
      const response = agentConfig({ TRIGGER_SECRET_KEY: 'fixture-secret', TRIGGER_API_URL: path + '////' }, request);
      assert.equal((await response.json()).apiUrl, path);
    `;
    await promisify(execFile)(
      process.execPath,
      ['--input-type=module', '--eval', probe, new URL('./agent-session.ts', import.meta.url).href],
      {
        timeout: 5000
      }
    );
  }, 10000);

  it('配置齐全时返回实例地址与任务 ID，不含密钥', async () => {
    const response = agentConfig(env, configRequest());
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ enabled: true, apiUrl: 'https://trigger.example.com', task: AGENT_TASK });
  });

  it.each([
    ['缺少密钥', { TRIGGER_API_URL: 'https://trigger.example.com' }],
    ['缺少实例地址', { TRIGGER_SECRET_KEY: 'tr_secret' }],
    ['值为空白', { TRIGGER_SECRET_KEY: ' ', TRIGGER_API_URL: ' ' }]
  ])('%s时不可用', async (_name, config) => {
    expect(await agentConfig(config, configRequest()).json()).toEqual({ enabled: false });
  });
});

describe('开发环境密钥', () => {
  const developmentKey = 'tr_dev_sk_0123456789abcdefghij';
  const development: AgentEnvironment = { ...env, TRIGGER_SECRET_KEY: developmentKey };

  it('部署在公网的 Worker 拒绝：它创建的 run 没有 worker 执行，只会等到 TTL 过期', async () => {
    const response = agentConfig(development, configRequest());
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({
      type: 'server',
      status: 503,
      message: expect.stringContaining('development environment key')
    });
  });

  it('响应不泄漏密钥', async () => {
    expect(await agentConfig(development, configRequest()).text()).not.toContain(developmentKey);
    const session = await startAgentSession(sessionRequest({ chatId }), development, user);
    expect(await session.text()).not.toContain(developmentKey);
  });

  it.each([
    'http://localhost:8788',
    'http://127.0.0.1:8788',
    'http://127.1.2.3:8788',
    'http://[::1]:8788',
    'http://designer.localhost:4400',
    'http://localhost.:8788',
    'http://designer.localhost.:4400'
  ])('本机 %s 上的 `nx dev` 允许：本地 `trigger dev` 会话会执行 run', async origin => {
    expect(await agentConfig(development, configRequest(origin)).json()).toEqual({
      enabled: true,
      apiUrl: 'https://trigger.example.com',
      task: AGENT_TASK
    });
    expect((await startAgentSession(sessionRequest({ chatId }, origin), development, user)).status).toBe(200);
  });

  it.each([
    'https://designer.example',
    'https://aiao-model-design.aiao.io',
    'https://127.0.0.1.evil.example',
    'https://localhost.evil.example',
    'http://10.0.0.5:8788'
  ])('%s 不是本机回环地址，按公网处理', async origin => {
    expect(agentConfig(development, configRequest(origin)).status).toBe(503);
  });

  it('签发会话同样拒绝，且不调用实例', async () => {
    const response = await startAgentSession(sessionRequest({ chatId }), development, user);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ type: 'server', status: 503 });
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each(['tr_prod_0123456789abcdefghij', 'tr_stg_0123456789abcdefghij', 'tr_preview_0123456789abcdefghij'])(
    '非开发环境密钥 %s 在公网照常签发',
    async key => {
      const production: AgentEnvironment = { ...env, TRIGGER_SECRET_KEY: key };
      expect(agentConfig(production, configRequest()).status).toBe(200);
      expect((await startAgentSession(sessionRequest({ chatId }), production, user)).status).toBe(200);
    }
  );
});

describe('startAgentSession', () => {
  it('以密钥为本人的 chatId 创建会话，只返回会话令牌', async () => {
    const response = await startAgentSession(sessionRequest({ chatId }), env, user);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ publicAccessToken: 'pat-1' });
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe('https://trigger.example.com/api/v1/sessions');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer tr_secret');
    expect(JSON.parse(String(init?.body))).toEqual({
      type: 'chat.agent',
      externalId: chatId,
      taskIdentifier: AGENT_TASK,
      triggerConfig: {
        basePayload: { chatId, trigger: 'preload', messages: [] },
        tags: [`chat:${chatId}`]
      }
    });
  });

  it('实例提示版本待部署时透传标记', async () => {
    upstream.mockResolvedValue(Response.json({ publicAccessToken: 'pat-2', pendingVersion: true }));
    expect(await (await startAgentSession(sessionRequest({ chatId }), env, user)).json()).toEqual({
      publicAccessToken: 'pat-2',
      pendingVersion: true
    });
  });

  it.each([
    ['请求体不是 JSON', 'not-json', 400],
    ['缺少 chatId', {}, 400],
    ['chatId 含非法字符', { chatId: `md-${user}-a/b` }, 400],
    ['chatId 不属于本人', { chatId: 'md-someone-else-0b5f2c8a' }, 403],
    ['chatId 只有本人前缀', { chatId: `md-${user}-` }, 400]
  ])('%s时返回 %s 且不调用实例', async (_name, body, status) => {
    expect((await startAgentSession(sessionRequest(body), env, user)).status).toBe(status);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('未配置时返回 503', async () => {
    expect((await startAgentSession(sessionRequest({ chatId }), {}, user)).status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('会话已关闭时返回 409，让浏览器另开会话', async () => {
    upstream.mockResolvedValue(new Response('closed', { status: 409 }));
    const response = await startAgentSession(sessionRequest({ chatId }), env, user);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ type: 'conflict', status: 409 });
  });

  it.each([
    ['网络失败', () => Promise.reject(new Error('tr_secret leaked'))],
    ['实例返回错误', async () => new Response('tr_secret', { status: 500 })],
    ['响应没有令牌', async () => Response.json({ id: 'session_1' })],
    ['响应不是 JSON', async () => new Response('<html>', { status: 200 })]
  ])('%s时返回 502 且不泄漏密钥', async (_name, reply) => {
    upstream.mockImplementation(reply);
    const response = await startAgentSession(sessionRequest({ chatId }), env, user);
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('tr_secret');
  });
});
