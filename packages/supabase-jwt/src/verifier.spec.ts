import { describe, expect, it } from 'vitest';
import {
  countingFetch,
  ecKeys,
  encode,
  es256,
  hs256,
  jwk,
  rs256,
  rsaKeys,
  token,
  type Signer
} from './__tests__/jws.js';
import {
  SupabaseJwtError,
  createSupabaseJwtVerifier,
  supabaseJwtRulesFromEnv,
  unverifiedClaims,
  type SupabaseJwtRules
} from './index.js';

/**
 * 同一组用例在 Node（vitest）与打包后的 Deno（Supabase Edge Runtime）、Workers（workerd）里各跑一遍（`test-runtimes` 目标），
 * 因此只用 WebCrypto 与标准库，不用 `vi`、`node:*` 与 Buffer。
 */
const now = 1_800_000_000_000;
const user = '7d9f5c2e-3b1a-4c8d-9e0f-112233445566';
const variables = { jwksUrl: 'JWKS_URL', jwtSecret: 'JWT_SECRET', jwtIssuer: 'JWT_ISSUER' };
const claims = (overrides: Record<string, unknown> = {}) => ({
  sub: user,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'member@example.test',
  exp: now / 1000 + 600,
  iat: now / 1000 - 10,
  ...overrides
});
/** 拒绝时的错误码；没有抛出记为 `none`，抛出的不是本包错误记为 `unexpected`。 */
const codeOf = async (work: () => Promise<unknown>) => {
  try {
    await work();
    return 'none';
  } catch (error) {
    return error instanceof SupabaseJwtError ? error.code : `unexpected: ${String(error)}`;
  }
};
/** 同步抛出的配置错误：`<code>:<reason>`。 */
const syncCodeOf = (work: () => unknown) => {
  try {
    work();
    return 'none';
  } catch (error) {
    return error instanceof SupabaseJwtError ? `${error.code}:${error.reason}` : `unexpected: ${String(error)}`;
  }
};

describe('签名方式由部署环境显式二选一，配置不全时启动即失败（AC#3）', () => {
  it('JWKS 与共享密钥都缺或都给时拒绝启动，不做回退', () => {
    expect(syncCodeOf(() => supabaseJwtRulesFromEnv({}, variables))).toBe('configuration:signing-keys');
    expect(
      syncCodeOf(() =>
        supabaseJwtRulesFromEnv(
          { JWKS_URL: 'https://x.test/auth/v1/.well-known/jwks.json', JWT_SECRET: 's' },
          variables
        )
      )
    ).toBe('configuration:signing-keys');
    expect(syncCodeOf(() => supabaseJwtRulesFromEnv({ JWKS_URL: '', JWT_SECRET: '' }, variables))).toBe(
      'configuration:signing-keys'
    );
  });
  it('配置错误带出出错的变量名，不带变量值', () => {
    try {
      supabaseJwtRulesFromEnv({ JWKS_URL: 'https://x.test/jwks', JWT_SECRET: 'top-secret' }, variables);
      throw new Error('expected a configuration error');
    } catch (error) {
      expect(error).toBeInstanceOf(SupabaseJwtError);
      expect((error as SupabaseJwtError).variables).toEqual(['JWKS_URL', 'JWT_SECRET']);
      expect((error as SupabaseJwtError).reason).toBe('signing-keys');
      expect(String((error as Error).message).includes('top-secret')).toBe(false);
    }
  });
  it('JWKS 必须同时配置签发者；共享密钥模式的签发者可选，未配置即要求令牌不带 iss', () => {
    expect(syncCodeOf(() => supabaseJwtRulesFromEnv({ JWKS_URL: 'https://x.test/jwks' }, variables))).toBe(
      'configuration:issuer'
    );
    expect(
      supabaseJwtRulesFromEnv({ JWKS_URL: 'https://x.test/jwks', JWT_ISSUER: 'https://x.test/auth/v1' }, variables)
    ).toEqual({ keys: { kind: 'jwks', url: 'https://x.test/jwks' }, issuer: 'https://x.test/auth/v1' });
    expect(supabaseJwtRulesFromEnv({ JWT_SECRET: 'local-secret' }, variables)).toEqual({
      keys: { kind: 'secret', secret: 'local-secret' },
      issuer: undefined
    });
    expect(
      supabaseJwtRulesFromEnv({ JWT_SECRET: 'local-secret', JWT_ISSUER: 'http://local/auth/v1' }, variables)
    ).toEqual({ keys: { kind: 'secret', secret: 'local-secret' }, issuer: 'http://local/auth/v1' });
    expect(syncCodeOf(() => supabaseJwtRulesFromEnv({ JWKS_URL: 'not a url', JWT_ISSUER: 'x' }, variables))).toBe(
      'configuration:jwks-url'
    );
  });
  it('工厂同样在创建时校验规则：JWKS 缺签发者、地址不合法或共享密钥为空都启动即失败', () => {
    const create = (rules: SupabaseJwtRules) => () => createSupabaseJwtVerifier({ rules });
    expect(syncCodeOf(create({ keys: { kind: 'jwks', url: 'https://x.test/jwks' }, issuer: undefined }))).toBe(
      'configuration:issuer'
    );
    expect(syncCodeOf(create({ keys: { kind: 'jwks', url: 'nope' }, issuer: 'https://x.test/auth/v1' }))).toBe(
      'configuration:jwks-url'
    );
    expect(syncCodeOf(create({ keys: { kind: 'secret', secret: '' }, issuer: undefined }))).toBe(
      'configuration:secret'
    );
    expect(
      syncCodeOf(
        create({ keys: { kind: 'oops', secret: 's' } as unknown as SupabaseJwtRules['keys'], issuer: undefined })
      )
    ).toBe('configuration:signing-keys');
  });
});

describe('HS256 共享密钥（本机隔离栈）的本地验签（AC#2）', () => {
  const secret = 'local-hs256-secret-with-at-least-32-characters';
  const rules: SupabaseJwtRules = { keys: { kind: 'secret', secret }, issuer: undefined };
  const fetch = countingFetch(() => {
    throw new Error('HS256 must never fetch');
  });
  const verifier = createSupabaseJwtVerifier({ rules, now: () => now, fetch });
  const signed = (overrides: Record<string, unknown> = {}, header: Record<string, unknown> = { alg: 'HS256' }) =>
    token({ typ: 'JWT', ...header }, claims(overrides), hs256(secret));

  it('接受签名、受众、角色与有效期都正确的令牌，会话取自 sub 与 email，并带回全部声明', async () => {
    const session = await verifier.verify(await signed());
    expect(session).toMatchObject({ sub: user, email: 'member@example.test', claims: { role: 'authenticated' } });
    expect(fetch.calls).toBe(0);
  });
  it('没有 email 声明时 email 为 undefined', async () => {
    const session = await verifier.verify(await signed({ email: undefined }));
    expect(session.email).toBeUndefined();
  });
  it.each([
    ['已过期', { exp: now / 1000 - 1 }],
    ['恰好到期', { exp: now / 1000 }],
    ['尚未生效', { nbf: now / 1000 + 60 }],
    ['有效期不是数字', { exp: 'tomorrow' }],
    ['缺少有效期', { exp: undefined }],
    ['带了未配置的签发者', { iss: 'https://elsewhere.test/auth/v1' }],
    ['受众不对', { aud: 'anon' }],
    ['匿名角色', { role: 'anon' }],
    ['服务端角色', { role: 'service_role' }],
    ['缺少 sub', { sub: '' }]
  ])('拒绝%s的令牌', async (_label, overrides) => {
    expect(await codeOf(async () => verifier.verify(await signed(overrides)))).toBe('invalid');
  });
  it('受众是数组时只要含 authenticated 即可', async () => {
    await expect(verifier.verify(await signed({ aud: ['other', 'authenticated'] }))).resolves.toMatchObject({
      sub: user
    });
  });
  it('拒绝被篡改的载荷、伪造的签名、换成 none 或非对称算法的头部与格式不对的令牌', async () => {
    const [header, , signature] = (await signed()).split('.');
    const forged = `${header}.${encode(claims({ sub: 'someone-else' }))}.${signature}`;
    expect(await codeOf(() => verifier.verify(forged))).toBe('invalid');
    expect(
      await codeOf(async () =>
        verifier.verify(await token({ alg: 'HS256' }, claims(), hs256('another-secret-entirely')))
      )
    ).toBe('invalid');
    expect(await codeOf(() => verifier.verify(`${encode({ alg: 'none' })}.${encode(claims())}.`))).toBe('invalid');
    expect(await codeOf(async () => verifier.verify(await signed({}, { alg: 'RS256' })))).toBe('invalid');
    expect(await codeOf(() => verifier.verify('not-a-token'))).toBe('invalid');
    expect(await codeOf(() => verifier.verify(`${encode([1])}.${encode(claims())}.AA`))).toBe('invalid');
    expect(await codeOf(() => verifier.verify(`${encode({ alg: 'HS256' })}.%%%.AA`))).toBe('invalid');
  });
  it('配置了签发者时只接受该签发者签发的令牌', async () => {
    const strict = createSupabaseJwtVerifier({
      rules: { keys: { kind: 'secret', secret }, issuer: 'http://local/auth/v1' },
      now: () => now
    });
    await expect(strict.verify(await signed({ iss: 'http://local/auth/v1' }))).resolves.toMatchObject({ sub: user });
    expect(await codeOf(async () => strict.verify(await signed()))).toBe('invalid');
    expect(await codeOf(async () => strict.verify(await signed({ iss: 'http://local/auth/v2' })))).toBe('invalid');
  });
  it('残留窗口（AC#6）：账号在 Auth 里被删除后，未过期的令牌仍通过本地验签——本地验签只证明这是一个有效会话', async () => {
    // 本包从不访问 Auth：账号是否还在无从得知，删除账号不影响已签发令牌的本地验签，窗口等于令牌有效期
    const deletedAccountToken = await signed();
    await expect(verifier.verify(deletedAccountToken)).resolves.toMatchObject({ sub: user });
    expect(fetch.calls).toBe(0);
  });
});

describe('非对称签名密钥（JWKS）的本地验签（AC#1、AC#4）', () => {
  const issuer = 'https://project.supabase.test/auth/v1';
  const rules: SupabaseJwtRules = { keys: { kind: 'jwks', url: 'https://project.supabase.test/jwks' }, issuer };
  const signedBy = (signer: Signer, header: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
    token({ typ: 'JWT', ...header }, claims({ iss: issuer, ...overrides }), signer);
  const published = (keys: unknown[]) => countingFetch(() => new Response(JSON.stringify({ keys })));

  it('用 JWKS 里按 kid 找到的 ES256 与 RS256 公钥验签；公钥只取一次，缓存命中时零网络调用', async () => {
    const [ec, rsa] = await Promise.all([ecKeys(), rsaKeys()]);
    const fetch = published([await jwk(ec.publicKey, 'ec-1', 'ES256'), await jwk(rsa.publicKey, 'rsa-1', 'RS256')]);
    const verifier = createSupabaseJwtVerifier({ rules, now: () => now, fetch });
    await expect(
      verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }))
    ).resolves.toMatchObject({ sub: user, email: 'member@example.test' });
    await expect(
      verifier.verify(await signedBy(rs256(rsa.privateKey), { alg: 'RS256', kid: 'rsa-1' }))
    ).resolves.toMatchObject({ sub: user });
    for (let i = 0; i < 5; i++)
      await verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }));
    expect(fetch.calls).toBe(1);
  });
  it('JWK 不声明 alg 时按密钥类型认定算法；use 不是 sig、kid 缺失或曲线不支持的公钥不导入', async () => {
    const ec = await ecKeys();
    const bare: Record<string, unknown> = await jwk(ec.publicKey, 'bare', 'ES256');
    delete bare['alg'];
    const fetch = published([
      bare,
      { ...(await jwk(ec.publicKey, 'enc', 'ES256')), use: 'enc' },
      { ...(await jwk(ec.publicKey, 'x', 'ES256')), kid: undefined },
      { ...(await jwk(ec.publicKey, 'p384', 'ES256')), crv: 'P-384' }
    ]);
    const verifier = createSupabaseJwtVerifier({ rules, now: () => now, fetch });
    await expect(
      verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'bare' }))
    ).resolves.toMatchObject({ sub: user });
    // 没导入的公钥等同于 JWKS 里没有这个 kid：刷新后仍未知，按验签不可用拒绝
    for (const kid of ['enc', 'p384'])
      expect(
        await codeOf(async () => verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid })))
      ).toBe('unavailable');
  });
  it.each([
    ['已过期', { exp: now / 1000 - 1 }],
    ['签发者不对', { iss: 'https://other.supabase.test/auth/v1' }],
    ['缺少签发者', { iss: undefined }],
    ['受众不对', { aud: ['anon'] }],
    ['角色不对', { role: 'service_role' }]
  ])('拒绝%s的令牌', async (_label, overrides) => {
    const ec = await ecKeys();
    const verifier = createSupabaseJwtVerifier({
      rules,
      now: () => now,
      fetch: published([await jwk(ec.publicKey, 'ec-1', 'ES256')])
    });
    expect(
      await codeOf(async () =>
        verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }, overrides))
      )
    ).toBe('invalid');
  });
  it('拒绝篡改、换算法（含拿公钥当 HS256 密钥）、缺 kid 与密钥不匹配的令牌', async () => {
    const [ec, rsa, other] = await Promise.all([ecKeys(), rsaKeys(), ecKeys()]);
    const ecJwk = await jwk(ec.publicKey, 'ec-1', 'ES256');
    const verifier = createSupabaseJwtVerifier({
      rules,
      now: () => now,
      fetch: published([ecJwk, await jwk(rsa.publicKey, 'rsa-1', 'RS256')])
    });
    const good = await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' });
    const [header, , signature] = good.split('.');
    const forged = `${header}.${encode(claims({ iss: issuer, sub: 'someone-else' }))}.${signature}`;
    expect(await codeOf(() => verifier.verify(forged))).toBe('invalid');
    expect(
      await codeOf(async () =>
        verifier.verify(await signedBy(hs256(JSON.stringify(ecJwk)), { alg: 'HS256', kid: 'ec-1' }))
      )
    ).toBe('invalid');
    expect(
      await codeOf(async () => verifier.verify(await signedBy(rs256(rsa.privateKey), { alg: 'RS256', kid: 'ec-1' })))
    ).toBe('invalid');
    expect(await codeOf(async () => verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256' })))).toBe(
      'invalid'
    );
    expect(
      await codeOf(async () => verifier.verify(await signedBy(es256(other.privateKey), { alg: 'ES256', kid: 'ec-1' })))
    ).toBe('invalid');
    expect(await codeOf(() => verifier.verify(`${header}.${good.split('.')[1]}.AAAA`))).toBe('invalid');
  });
  it('公钥轮换：kid 未命中时刷新一次 JWKS 后重验；刚取过时按退避间隔不反复重取，退避期内未知 kid 按「验签不可用」拒绝', async () => {
    const [ec, rotated] = await Promise.all([ecKeys(), ecKeys()]);
    let keys = [await jwk(ec.publicKey, 'ec-1', 'ES256')];
    const fetch = countingFetch(() => new Response(JSON.stringify({ keys })));
    let clock = now;
    const verifier = createSupabaseJwtVerifier({ rules, now: () => clock, fetch });
    await verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }));
    keys = [...keys, await jwk(rotated.publicKey, 'ec-2', 'ES256')];
    const rotatedToken = () => signedBy(es256(rotated.privateKey), { alg: 'ES256', kid: 'ec-2' });
    // 刚取过 JWKS：伪造的 kid 不能让每个请求都去取一次；这期间无法确认 kid 是否已轮换，按验签不可用拒绝
    expect(await codeOf(async () => verifier.verify(await rotatedToken()))).toBe('unavailable');
    expect(fetch.calls).toBe(1);
    clock += 31_000;
    await expect(verifier.verify(await rotatedToken())).resolves.toMatchObject({ sub: user });
    expect(fetch.calls).toBe(2);
    // 缓存里已有的 kid 不再触发网络调用
    await verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }));
    expect(fetch.calls).toBe(2);
  });
  it('刷新后仍未知的 kid 按「验签不可用」拒绝，退避期内不再刷新', async () => {
    const ec = await ecKeys();
    const fetch = published([await jwk(ec.publicKey, 'ec-1', 'ES256')]);
    let clock = now;
    const verifier = createSupabaseJwtVerifier({ rules, now: () => clock, fetch });
    const unknown = () => signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'unknown' });
    expect(await codeOf(async () => verifier.verify(await unknown()))).toBe('unavailable');
    expect(fetch.calls).toBe(1);
    for (let i = 0; i < 3; i++) expect(await codeOf(async () => verifier.verify(await unknown()))).toBe('unavailable');
    expect(fetch.calls).toBe(1);
    clock += 31_000;
    expect(await codeOf(async () => verifier.verify(await unknown()))).toBe('unavailable');
    expect(fetch.calls).toBe(2);
  });
  it('并发的未命中只取一次 JWKS', async () => {
    const ec = await ecKeys();
    const fetch = published([await jwk(ec.publicKey, 'ec-1', 'ES256')]);
    const verifier = createSupabaseJwtVerifier({ rules, now: () => now, fetch });
    const access = await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' });
    await Promise.all([verifier.verify(access), verifier.verify(access), verifier.verify(access)]);
    expect(fetch.calls).toBe(1);
  });
  describe('公钥缓存的有效期', () => {
    const minute = 60_000;
    /** 发布一把公钥的 JWKS 端点：可换掉公布的内容、可让它回 503、可拨动时钟。 */
    const endpoint = async (options: { jwksMaxAgeMs?: number } = {}) => {
      const ec = await ecKeys();
      const state = { clock: now, keys: [await jwk(ec.publicKey, 'ec-1', 'ES256')], down: false };
      const fetch = countingFetch(() =>
        state.down ? new Response('unavailable', { status: 503 }) : new Response(JSON.stringify({ keys: state.keys }))
      );
      const verifier = createSupabaseJwtVerifier({ rules, now: () => state.clock, fetch, ...options });
      const access = await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }, { exp: now / 1000 + 86_400 });
      return { state, fetch, access, verify: () => codeOf(() => verifier.verify(access)) };
    };

    it('默认 10 分钟：期内零网络调用，到期后重新取一次并重新计时', async () => {
      const { state, fetch, verify } = await endpoint();
      expect(await verify()).toBe('none');
      state.clock += 10 * minute - 1;
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(1);
      state.clock += 1;
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(2);
      state.clock += 10 * minute - 1;
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(2);
    });
    it('公钥从公布列表里撤下后，缓存到期即不再用它验签', async () => {
      const { state, verify } = await endpoint();
      expect(await verify()).toBe('none');
      state.keys = [await jwk((await ecKeys()).publicKey, 'ec-2', 'ES256')];
      state.clock += 10 * minute;
      expect(await verify()).toBe('unavailable');
    });
    it('到期时取不到 JWKS：再沿用一个有效期，期间按 5 秒冷却重试，端点恢复后换上新取的公钥', async () => {
      const { state, fetch, verify } = await endpoint();
      expect(await verify()).toBe('none');
      state.down = true;
      state.clock += 10 * minute;
      for (let i = 0; i < 3; i++) expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(2);
      state.clock += 5_000;
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(3);
      state.down = false;
      state.keys = [];
      state.clock += 5_000;
      expect(await verify()).toBe('unavailable');
      expect(fetch.calls).toBe(4);
    });
    it('一直取不到时最多沿用到两个有效期，之后按验签不可用拒绝，端点恢复后照常通过', async () => {
      const { state, verify } = await endpoint();
      expect(await verify()).toBe('none');
      state.down = true;
      state.clock += 20 * minute - 1;
      expect(await verify()).toBe('none');
      state.clock += 1;
      expect(await verify()).toBe('unavailable');
      state.down = false;
      state.clock += 5_000;
      expect(await verify()).toBe('none');
    });
    it('到期后的并发校验只取一次 JWKS，取成功与取失败都一样', async () => {
      const { state, fetch, verify } = await endpoint();
      expect(await verify()).toBe('none');
      state.clock += 10 * minute;
      expect(await Promise.all([verify(), verify(), verify()])).toEqual(['none', 'none', 'none']);
      expect(fetch.calls).toBe(2);
      state.down = true;
      state.clock += 10 * minute;
      expect(await Promise.all([verify(), verify(), verify()])).toEqual(['none', 'none', 'none']);
      expect(fetch.calls).toBe(3);
    });
    it('时钟往回拨时按到期处理：重新取一次，撤下的公钥不会因此一直可用', async () => {
      const { state, fetch, verify } = await endpoint();
      expect(await verify()).toBe('none');
      state.clock -= 60 * minute;
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(2);
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(2);
    });
    it('取失败后时钟往回拨，不会一直停在冷却里', async () => {
      const { state, fetch, verify } = await endpoint();
      state.down = true;
      expect(await verify()).toBe('unavailable');
      state.down = false;
      state.clock -= 60 * minute;
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(2);
    });
    it('公布的公钥里有一把导入不了时跳过它，其余照常使用', async () => {
      const { state, fetch, verify } = await endpoint();
      expect(await verify()).toBe('none');
      state.keys = [{ ...state.keys[0], kid: 'broken', x: 'AA' }, ...state.keys];
      state.clock += 10 * minute;
      expect(await verify()).toBe('none');
      state.clock += 10 * minute;
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(3);
    });
    it('有效期可配置，沿用的上限随它变化', async () => {
      const { state, fetch, verify } = await endpoint({ jwksMaxAgeMs: minute });
      expect(await verify()).toBe('none');
      state.clock += minute;
      expect(await verify()).toBe('none');
      expect(fetch.calls).toBe(2);
      state.down = true;
      state.clock += 2 * minute;
      expect(await verify()).toBe('unavailable');
    });
    it('有效期不是正的有限数时创建即失败', () => {
      for (const jwksMaxAgeMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY])
        expect(syncCodeOf(() => createSupabaseJwtVerifier({ rules, jwksMaxAgeMs }))).toBe('configuration:undefined');
    });
  });
  it('取 JWKS 失败（非 2xx）按验签不可用处理，不放行也不改用别的签名方式', async () => {
    const ec = await ecKeys();
    const verifier = createSupabaseJwtVerifier({
      rules,
      now: () => now,
      fetch: countingFetch(() => new Response('unavailable', { status: 503 }))
    });
    expect(
      await codeOf(async () => verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' })))
    ).toBe('unavailable');
  });
  it('JWKS 端点接受连接却不应答时按时限中止，按验签不可用处理', async () => {
    const ec = await ecKeys();
    let signal: AbortSignal | null | undefined;
    const hanging = countingFetch(
      init =>
        new Promise<Response>((_resolve, reject) => {
          signal = init?.signal;
          signal?.addEventListener('abort', () => reject(signal?.reason));
        })
    );
    const verifier = createSupabaseJwtVerifier({ rules, now: () => now, fetch: hanging, timeoutMs: 20 });
    expect(
      await codeOf(async () => verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' })))
    ).toBe('unavailable');
    expect(signal?.aborted).toBe(true);
  });
  it('JWKS 返回 2xx 但不是 JSON 时按验签不可用处理；失败后冷却期内不反复重取，冷却后恢复', async () => {
    const ec = await ecKeys();
    const good = JSON.stringify({ keys: [await jwk(ec.publicKey, 'ec-1', 'ES256')] });
    let clock = now;
    let body = '<html>bad gateway</html>';
    const fetch = countingFetch(() => new Response(body, { status: 200 }));
    const verifier = createSupabaseJwtVerifier({ rules, now: () => clock, fetch });
    const verify = async () => verifier.verify(await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' }));
    expect(await codeOf(verify)).toBe('unavailable');
    for (let i = 0; i < 3; i++) expect(await codeOf(verify)).toBe('unavailable');
    expect(fetch.calls).toBe(1);
    body = good;
    clock += 5_000;
    await expect(verify()).resolves.toMatchObject({ sub: user });
    expect(fetch.calls).toBe(2);
  });
  it('JWKS 里有不可导入的公钥、或 keys 不是数组时按验签不可用处理', async () => {
    const ec = await ecKeys();
    // 缺 y 坐标：各运行时的 WebCrypto 都拒绝导入（只给坐标错误的点时，有的实现导入时不校验）
    const broken = { kty: 'EC', crv: 'P-256', kid: 'ec-1', alg: 'ES256', use: 'sig', x: 'not-a-point' };
    const access = await signedBy(es256(ec.privateKey), { alg: 'ES256', kid: 'ec-1' });
    const brokenKey = createSupabaseJwtVerifier({ rules, now: () => now, fetch: published([broken]) });
    expect(await codeOf(() => brokenKey.verify(access))).toBe('unavailable');
    const notArray = createSupabaseJwtVerifier({
      rules,
      now: () => now,
      fetch: countingFetch(() => new Response(JSON.stringify({ keys: 'nope' })))
    });
    expect(await codeOf(() => notArray.verify(access))).toBe('unavailable');
  });
});

describe('只解码不验签的声明读取（检查 API key 角色这类非身份用途）', () => {
  it('返回载荷声明，不校验签名', async () => {
    const anonKey = await token({ alg: 'HS256' }, { role: 'anon', iss: 'supabase' }, hs256('whatever'));
    expect(unverifiedClaims(anonKey)).toEqual({ role: 'anon', iss: 'supabase' });
    // 签名段不解码：只看形状的 API key（签名不是合法 base64url）也能读出声明
    expect(unverifiedClaims(`${anonKey.split('.').slice(0, 2).join('.')}.signature`)).toEqual({
      role: 'anon',
      iss: 'supabase'
    });
  });
  it.each([['not-a-token'], ['a.%%%.c'], [`${encode({ alg: 'HS256' })}.${encode('text')}.x`]])(
    '格式不对的令牌（%s）按 invalid 拒绝',
    async text => {
      expect(await codeOf(async () => unverifiedClaims(text))).toBe('invalid');
    }
  );
});
