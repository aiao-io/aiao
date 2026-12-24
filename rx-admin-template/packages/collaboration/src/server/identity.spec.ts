import { createHmac, generateKeyPairSync, randomUUID, sign as signBytes, type KeyObject } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CollaborationError } from '../model.js';
import {
  createIdentities,
  edgeTokenVariables,
  hostIdentities,
  hostTeamVerifier,
  TokenRejection,
  tokenRulesFromEnv,
  type HostVerifier,
  type TokenRules
} from './identity.js';

/** 测试令牌：按 JWS 紧凑格式自己签，不依赖任何 JWT 库。 */
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
type Signer = (input: string) => Buffer;
const hs256 =
  (secret: string): Signer =>
  input =>
    createHmac('sha256', secret).update(input).digest();
/**
 * JWS 的 ES256 签名是 r‖s 各 32 字节。Supabase Edge Runtime 1.74（Deno 2.1.4）的 node:crypto 不认 `dsaEncoding`，仍给出 DER，
 * 在那里跑同一组用例时把 DER 解开换成 r‖s；Node 与新版 Deno 给出的已是 64 字节，原样使用。
 */
function joseSignature(signature: Buffer): Buffer {
  if (signature.length === 64) return signature;
  const integer = (offset: number) => signature.subarray(offset + 2, offset + 2 + signature[offset + 1]);
  const r = integer(2);
  const s = integer(4 + r.length);
  const fixed = (value: Buffer) => Buffer.concat([Buffer.alloc(32), value]).subarray(-32);
  return Buffer.concat([fixed(r), fixed(s)]);
}
const es256 =
  (key: KeyObject): Signer =>
  input =>
    joseSignature(signBytes('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }));
const rs256 =
  (key: KeyObject): Signer =>
  input =>
    signBytes('sha256', Buffer.from(input), key);
function token(header: Record<string, unknown>, claims: Record<string, unknown>, signer: Signer) {
  const input = `${encode(header)}.${encode(claims)}`;
  return `${input}.${signer(input).toString('base64url')}`;
}
const now = 1_800_000_000_000;
const user = randomUUID();
const claims = (overrides: Record<string, unknown> = {}) => ({
  sub: user,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'member@example.test',
  exp: now / 1000 + 600,
  iat: now / 1000 - 10,
  ...overrides
});
const codeOf = async (work: () => Promise<unknown>) => {
  try {
    await work();
    return 'none';
  } catch (error) {
    return error instanceof CollaborationError ? error.code : `unexpected: ${String(error)}`;
  }
};

describe('部署环境必须显式二选一签名密钥，配置不全时启动即失败', () => {
  it('JWKS 与共享密钥都缺或都给时拒绝启动，不做回退', () => {
    expect(() => tokenRulesFromEnv({})).toThrow(CollaborationError);
    expect(() =>
      tokenRulesFromEnv({ SUPABASE_JWKS_URL: 'https://x.test/auth/v1/.well-known/jwks.json', SUPABASE_JWT_SECRET: 's' })
    ).toThrow(CollaborationError);
    expect(() => tokenRulesFromEnv({ SUPABASE_JWKS_URL: '', SUPABASE_JWT_SECRET: '' })).toThrow(CollaborationError);
  });
  it('配置错误带出出错的变量名（协作错误码 configuration）', () => {
    const thrown = (work: () => unknown) => {
      try {
        work();
      } catch (error) {
        const { code, message, details } = error as CollaborationError;
        return { code, message, details };
      }
      return undefined;
    };
    expect(thrown(() => tokenRulesFromEnv({}))).toEqual({
      code: 'configuration',
      message: '身份校验必须且只能配置一种签名密钥',
      details: { variables: ['SUPABASE_JWKS_URL', 'SUPABASE_JWT_SECRET'] }
    });
    expect(thrown(() => tokenRulesFromEnv({ ADMIN_JWKS_URL: 'https://x.test/jwks' }, edgeTokenVariables))).toEqual({
      code: 'configuration',
      message: '使用 JWKS 校验令牌时必须配置签发者',
      details: { variables: ['ADMIN_JWT_ISSUER'] }
    });
    expect(
      thrown(() => createIdentities({ rules: { keys: { kind: 'secret', secret: '' }, issuer: undefined } }))
    ).toMatchObject({ code: 'configuration' });
  });
  it('JWKS 必须同时配置签发者；共享密钥模式的签发者可选，未配置即要求令牌不带 iss', () => {
    expect(() => tokenRulesFromEnv({ SUPABASE_JWKS_URL: 'https://x.test/jwks' })).toThrow(CollaborationError);
    expect(
      tokenRulesFromEnv({ SUPABASE_JWKS_URL: 'https://x.test/jwks', SUPABASE_JWT_ISSUER: 'https://x.test/auth/v1' })
    ).toEqual({ keys: { kind: 'jwks', url: 'https://x.test/jwks' }, issuer: 'https://x.test/auth/v1' });
    expect(tokenRulesFromEnv({ SUPABASE_JWT_SECRET: 'local-secret' })).toEqual({
      keys: { kind: 'secret', secret: 'local-secret' },
      issuer: undefined
    });
    expect(
      tokenRulesFromEnv({ SUPABASE_JWT_SECRET: 'local-secret', SUPABASE_JWT_ISSUER: 'http://local/auth/v1' })
    ).toEqual({ keys: { kind: 'secret', secret: 'local-secret' }, issuer: 'http://local/auth/v1' });
    expect(() => tokenRulesFromEnv({ SUPABASE_JWKS_URL: 'not a url', SUPABASE_JWT_ISSUER: 'x' })).toThrow(
      CollaborationError
    );
  });
});

/**
 * 验签本身的完整用例在 `@aiao/supabase-jwt`（packages/supabase-jwt/src/verifier.spec.ts，Node / Deno / workerd 各跑一遍）；
 * 这里只钉协作入口的接缝：环境变量名、错误换成协作错误码（验签不通过 → unauthenticated、验签不可用 → unavailable、
 * 配置错误 → configuration）与会话换成协作身份。命令入口不访问 Auth（ADMIN-US-290 阶段 M 起成员与邀请动作不经命令入口）：身份校验只有
 * 本地验签一步。
 */
describe('HS256 共享密钥（本机隔离栈）的本地验签', () => {
  const secret = 'local-hs256-secret-with-at-least-32-characters';
  const rules: TokenRules = { keys: { kind: 'secret', secret }, issuer: undefined };
  const identities = createIdentities({ rules, now: () => now });
  const signed = (overrides: Record<string, unknown> = {}, header: Record<string, unknown> = { alg: 'HS256' }) =>
    token({ typ: 'JWT', ...header }, claims(overrides), hs256(secret));

  it('接受签名、受众、角色与有效期都正确的令牌，身份取自 sub 与 email', async () => {
    await expect(identities.verify(signed())).resolves.toEqual({
      id: user,
      email: 'member@example.test',
      verified: true
    });
  });
  it('身份校验只有本地验签一步，没有向 Auth 确认邮箱的入口（ADMIN-US-290 阶段 M）', () => {
    expect(Object.keys(identities)).toEqual(['verify']);
  });
  it.each([
    ['已过期', { exp: now / 1000 - 1 }],
    ['尚未生效', { nbf: now / 1000 + 60 }],
    ['缺少有效期', { exp: undefined }],
    ['带了未配置的签发者', { iss: 'https://elsewhere.test/auth/v1' }],
    ['受众不对', { aud: 'anon' }],
    ['匿名角色', { role: 'anon' }],
    ['服务端角色', { role: 'service_role' }],
    ['缺少 sub', { sub: '' }]
  ])('拒绝%s的令牌', async (_label, overrides) => {
    expect(await codeOf(() => identities.verify(signed(overrides)))).toBe('unauthenticated');
  });
});

describe('非对称签名密钥（JWKS）的本地验签', () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const issuer = 'https://project.supabase.test/auth/v1';
  const jwk = (key: KeyObject, kid: string, alg: string) => ({
    ...key.export({ format: 'jwk' }),
    kid,
    alg,
    use: 'sig'
  });
  function jwks(keys: unknown[]) {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ keys }), { headers: { 'content-type': 'application/json' } })
    );
    return fetch;
  }
  const rules: TokenRules = { keys: { kind: 'jwks', url: 'https://project.supabase.test/jwks' }, issuer };
  const signedBy = (signer: Signer, header: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
    token({ typ: 'JWT', ...header }, claims({ iss: issuer, ...overrides }), signer);

  it('用 JWKS 里按 kid 找到的 ES256 与 RS256 公钥验签，公钥只取一次并缓存', async () => {
    const fetch = jwks([jwk(ec.publicKey, 'ec-1', 'ES256'), jwk(rsa.publicKey, 'rsa-1', 'RS256')]);
    const identities = createIdentities({ rules, now: () => now, fetch });
    await expect(identities.verify(signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }))).resolves.toEqual({
      id: user,
      email: 'member@example.test',
      verified: true
    });
    await expect(
      identities.verify(signedBy(rs256(rsa.privateKey), { alg: 'RS256', kid: 'rsa-1' }))
    ).resolves.toMatchObject({ id: user });
    for (let i = 0; i < 5; i++) await identities.verify(signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }));
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('取 JWKS 失败按服务暂不可用处理，不放行也不改用别的校验方式', async () => {
    const fetch = vi.fn(async () => new Response('unavailable', { status: 503 }));
    const identities = createIdentities({ rules, now: () => now, fetch });
    expect(await codeOf(() => identities.verify(signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' })))).toBe(
      'unavailable'
    );
  });
});

describe('宿主自己的令牌校验（HostVerifier）：verify 不是 async、同步抛出时与异步拒绝同样换算', () => {
  const throwing = (error: Error): HostVerifier => ({
    verify: () => {
      throw error;
    }
  });
  const rejecting = (error: Error): HostVerifier => ({ verify: () => Promise.reject(error) });
  const caught = async (work: () => Promise<unknown>): Promise<unknown> => {
    try {
      return await work();
    } catch (error) {
      return error;
    }
  };
  const sides = [
    ['Admin 的命令入口', hostIdentities, 'CollaborationError'],
    ['平台的命令入口', hostTeamVerifier, 'TeamCommitError']
  ] as const;
  // 三个错误码各回什么状态由两侧的处理函数定（runtime.spec.ts 经处理函数核对）
  const reasons = [
    ['invalid', 'unauthenticated', 401],
    ['forbidden', 'forbidden', 403],
    ['unavailable', 'unavailable', 503]
  ] as const;

  for (const [side, adapt, name] of sides) {
    it.each(reasons)(`${side}：TokenRejection('%s') 换成 %s（%d）`, async (reason, code) => {
      for (const verifier of [throwing(new TokenRejection(reason)), rejecting(new TokenRejection(reason))])
        expect(await caught(() => adapt(verifier).verify('token'))).toMatchObject({ name, code });
    });
    it(`${side}：抛出别的错误是校验自己出了问题，原样上抛`, async () => {
      const bug = new TypeError('bug in the host verifier');
      for (const verifier of [throwing(bug), rejecting(bug)])
        expect(await caught(() => adapt(verifier).verify('token'))).toBe(bug);
    });
  }
});
