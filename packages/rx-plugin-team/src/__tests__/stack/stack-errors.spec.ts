/**
 * 真栈测试服务回给客户端的内部错误（CodeQL js/stack-trace-exposure）：`stack-extension.ts` 的应用命令与 `stack-schema.ts` 的部署
 * 登记遇到平台错误码以外的错误时，响应只有 `internal` 与空细节，错误原文与堆栈只写进服务端日志。经假连接池在单元测试里跑，不起栈；
 * 平台错误码照常交出的路径由真栈用例（`extension.stack.spec.ts`、`schema.stack.spec.ts`）覆盖。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TeamSqlPool, TeamSqlPoolClient } from '../../server/pg-commit-store.js';
import { prices, priceSchema } from '../pull-fixtures.js';
import { stackHandler } from './stack-extension.js';
import { withSchemaDeploy } from './stack-schema.js';

/** 内部错误的原文：带表名与源码位置，不能出现在响应里。 */
const internalDetail = 'relation "rx_team.secret_table" does not exist at /srv/stack/internal.ts:42';
const env = {
  RX_TEAM_JWT_SECRET: 'stack-errors-secret-with-at-least-32-characters',
  RX_TEAM_ALLOWED_ORIGINS: 'http://localhost'
};

/** 每条语句都抛出带内部细节的普通错误：不是平台的 TeamCommitError，也没有可重试的 SQLSTATE。 */
const failingPool: TeamSqlPool = {
  connect: async (): Promise<TeamSqlPoolClient> => ({
    query: async () => {
      throw new Error(internalDetail);
    },
    release: () => undefined
  })
};

const post = (url: string, body: object) =>
  new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });

/** 读出响应：状态、原文与解析后的正文。 */
async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) as unknown };
}

/** 服务端日志里记下的全部内容（含错误原文与堆栈）。 */
const loggedText = (calls: readonly (readonly unknown[])[]) =>
  calls
    .flat()
    .map((item: unknown) => (item instanceof Error ? `${item.message}\n${item.stack ?? ''}` : String(item)))
    .join('\n');

describe('真栈测试服务的内部错误只回 internal，原文与堆栈只写服务端日志', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('应用命令（/ext/app/<命令>）：500 internal、空细节，响应里没有错误原文', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const handler = stackHandler(env, failingPool, 'node', '/stack');
    const response = await read(
      await handler(post('http://localhost/stack/ext/app/announce', { ...prices, userId: 'u1' }))
    );
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'internal', details: {} });
    expect(response.text).not.toContain('secret_table');
    expect(response.text).not.toContain('internal.ts');
    expect(loggedText(logged.mock.calls)).toContain(internalDetail);
  });

  it('部署预演（/deploy/preview）：500 internal、空细节，响应里没有错误原文', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const next = vi.fn(async () => new Response(null, { status: 404 }));
    const handler = withSchemaDeploy(env, failingPool, 'node', '/stack', next);
    const response = await read(
      await handler(post('http://localhost/stack/deploy/preview', { ...prices, schema: priceSchema }))
    );
    expect(next).not.toHaveBeenCalled();
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'internal', details: {} });
    expect(response.text).not.toContain('secret_table');
    expect(response.text).not.toContain('internal.ts');
    expect(loggedText(logged.mock.calls)).toContain(internalDetail);
  });
});
