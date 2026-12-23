import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
import { composeFixtures } from '../scripts/compose-fixtures.mjs';

/**
 * 全栈用例的测试服务（`scripts/browser-server.mjs`）从隔离栈的 compose 文件读夹具取值（CodeQL js/file-access-to-http）：
 * 只认白名单里的四个变量名，按行首锚定读出（`GOTRUE_JWT_SECRET:` 不算 `JWT_SECRET:`），再按各自的形状校验——经 PostgREST 发出去的
 * 公开 key 必须是角色为 anon 的 JWT（不会把 service key 当成 apikey 发出去），service key 必须是 service_role 的 JWT，共享密钥只含
 * 字母数字与 `-`、`_` 且至少 32 个字符，迁移所有者口令只含字母数字与 `-`、`_`。
 */
interface ComposeFixtures {
  anonKey: string;
  serviceKey: string;
  jwtSecret: string;
  postgresPassword: string;
}
const read = composeFixtures as (compose: string) => ComposeFixtures;

const jwt = (claims: object) =>
  [
    Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
    Buffer.from(JSON.stringify(claims)).toString('base64url'),
    'c2lnbmF0dXJl'
  ].join('.');
const anon = jwt({ role: 'anon', iss: 'supabase-demo' });
const service = jwt({ role: 'service_role', iss: 'supabase-demo' });
const secret = 'your-super-secret-jwt-token-with-at-least-32-characters-long';

/** 一份最小的 compose 文本：取值可以逐项替换。 */
const compose = (values: Partial<Record<string, string>> = {}) =>
  [
    'services:',
    '  auth:',
    '    environment:',
    `      GOTRUE_JWT_SECRET: ${values['GOTRUE_JWT_SECRET'] ?? 'gotrue-only-secret-that-is-not-the-shared-one'}`,
    '  db:',
    '    environment:',
    `      POSTGRES_PASSWORD: ${values['POSTGRES_PASSWORD'] ?? 'postgres'}`,
    `      JWT_SECRET: ${values['JWT_SECRET'] ?? secret}`,
    '  kong:',
    '    environment:',
    `      SUPABASE_ANON_KEY: ${values['SUPABASE_ANON_KEY'] ?? anon}`,
    `      SUPABASE_SERVICE_KEY: ${values['SUPABASE_SERVICE_KEY'] ?? service}`
  ].join('\n');

describe('compose 文件里的夹具取值：白名单、行首锚定、按形状校验', () => {
  it('读出四个取值；同名后缀的变量（GOTRUE_JWT_SECRET）不算，两端的引号去掉', () => {
    expect(read(compose())).toEqual({
      anonKey: anon,
      serviceKey: service,
      jwtSecret: secret,
      postgresPassword: 'postgres'
    });
    expect(read(compose({ SUPABASE_ANON_KEY: `'${anon}'`, POSTGRES_PASSWORD: '"postgres"' }))).toMatchObject({
      anonKey: anon,
      postgresPassword: 'postgres'
    });
  });

  it('公开 key 的位置放了 service key、或者不是 JWT：拒绝，不会当成 apikey 发出去', () => {
    expect(() => read(compose({ SUPABASE_ANON_KEY: service }))).toThrow(/SUPABASE_ANON_KEY.*anon/);
    expect(() => read(compose({ SUPABASE_ANON_KEY: 'not a jwt' }))).toThrow(/SUPABASE_ANON_KEY/);
    expect(() => read(compose({ SUPABASE_ANON_KEY: 'a.b.c' }))).toThrow(/SUPABASE_ANON_KEY/);
    expect(() => read(compose({ SUPABASE_SERVICE_KEY: anon }))).toThrow(/SUPABASE_SERVICE_KEY.*service_role/);
  });

  it('共享密钥太短或带别的字符、口令带空白、缺变量：拒绝并写明变量名', () => {
    expect(() => read(compose({ JWT_SECRET: 'too-short' }))).toThrow(/JWT_SECRET/);
    expect(() => read(compose({ JWT_SECRET: `${secret} # comment` }))).toThrow(/JWT_SECRET/);
    expect(() => read(compose({ POSTGRES_PASSWORD: 'two words' }))).toThrow(/POSTGRES_PASSWORD/);
    expect(() => read(compose().replace(/^ {6}SUPABASE_SERVICE_KEY:.*$/m, ''))).toThrow(/SUPABASE_SERVICE_KEY/);
  });

  it('仓库里的 docker/docker-compose.ci.yml 通过校验', () => {
    const real = readFileSync(new URL('../../../../docker/docker-compose.ci.yml', import.meta.url), 'utf8');
    const fixtures = read(real);
    const role = (token: string) =>
      (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { role: string }).role;
    expect(role(fixtures.anonKey)).toBe('anon');
    expect(role(fixtures.serviceKey)).toBe('service_role');
    expect(fixtures.jwtSecret.length).toBeGreaterThanOrEqual(32);
  });
});
