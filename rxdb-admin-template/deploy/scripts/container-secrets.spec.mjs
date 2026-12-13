import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  auditContainerSecrets,
  containersToCheck,
  optionalContainers,
  publicNames,
  requiredContainers,
  secretValues
} from './lib/container-secrets.mjs';
import { generateSecrets, secretNames } from './lib/env.mjs';
import { localRoot } from './lib/paths.mjs';

/**
 * 容器环境的密钥核对（ADMIN-US-217 AC#3，`env-check.mjs`）：每个容器只该拿到它需要的密钥；
 * 由 compose profile 门控的 meta、studio 没带 `--studio` 起栈时不存在（跳过），存在时同样核对。
 */
const required = Object.keys(requiredContainers);

describe('要核对的容器', () => {
  it('没带 --studio 起栈：只核对必选容器，meta 与 studio 跳过', () => {
    const checked = containersToCheck(new Set(required));
    assert.deepEqual(
      checked.map(([service]) => service),
      required
    );
  });
  it('带 --studio 起栈：meta 与 studio 同样核对，允许的密钥取自它们在 compose 里的配置', () => {
    const checked = new Map(containersToCheck(new Set([...required, 'meta', 'studio'])));
    assert.deepEqual([...checked.keys()], [...required, 'meta', 'studio']);
    assert.deepEqual(checked.get('meta'), ['POSTGRES_PASSWORD', 'PG_META_CRYPTO_KEY']);
    assert.deepEqual(checked.get('studio'), [
      'POSTGRES_PASSWORD',
      'PG_META_CRYPTO_KEY',
      'SERVICE_ROLE_KEY',
      'JWT_SECRET'
    ]);
  });
  it('meta 与 studio 各自按容器是否存在判断，栈里别的服务不拉进来', () => {
    const only = services => containersToCheck(new Set([...required, ...services])).map(([service]) => service);
    assert.deepEqual(only(['studio']), [...required, 'studio']);
    assert.deepEqual(only(['meta']), [...required, 'meta']);
    assert.deepEqual(only(['unrelated']), required);
  });
  it('必选容器不看栈里有没有：缺失由 docker inspect 报错，不会被悄悄跳过', () => {
    assert.deepEqual(
      containersToCheck(new Set()).map(([service]) => service),
      required
    );
  });
});

describe('容器环境里的密钥', () => {
  const env = generateSecrets();
  const values = secretValues(env);

  it('密钥原值：公开的 anon key 不算，另加 ES256 私钥分量与 JWK 编码的共享密钥两种派生形态', () => {
    assert.deepEqual(
      [...values.keys()].sort(),
      [...secretNames.filter(name => !publicNames.includes(name)), 'JWT_KEYS#d', 'JWT_SECRET#jwk'].sort()
    );
    assert.equal(values.get('JWT_SECRET#jwk'), Buffer.from(env.JWT_SECRET, 'utf8').toString('base64url'));
    assert.equal(values.get('JWT_KEYS#d'), JSON.parse(env.JWT_KEYS).find(key => key.d).d);
  });
  it('按值判断：密钥拼进连接串也算出现；返回的名字按字母排序', () => {
    const audit = auditContainerSecrets(
      {
        ADMIN_DATABASE_URL: `postgres://admin_collaboration:${env.ADMIN_SERVICE_PASSWORD}@pooler:6432/postgres`,
        SUPABASE_SERVICE_ROLE_KEY: env.SERVICE_ROLE_KEY,
        SUPABASE_ANON_KEY: env.ANON_KEY,
        PATH: '/usr/bin'
      },
      values,
      requiredContainers.functions
    );
    assert.deepEqual(audit.present, ['ADMIN_SERVICE_PASSWORD', 'SERVICE_ROLE_KEY']);
    assert.deepEqual(audit.unexpected, []);
  });
  it('studio 只带它在 compose 里配置的密钥；多带任何一个（如专用角色口令、签名私钥）都算不该有', () => {
    const studio = {
      POSTGRES_PASSWORD: env.POSTGRES_PASSWORD,
      PG_META_CRYPTO_KEY: env.PG_META_CRYPTO_KEY,
      SUPABASE_ANON_KEY: env.ANON_KEY,
      SUPABASE_SERVICE_KEY: env.SERVICE_ROLE_KEY,
      AUTH_JWT_SECRET: env.JWT_SECRET
    };
    const clean = auditContainerSecrets(studio, values, optionalContainers.studio);
    assert.deepEqual(clean.present, ['JWT_SECRET', 'PG_META_CRYPTO_KEY', 'POSTGRES_PASSWORD', 'SERVICE_ROLE_KEY']);
    assert.deepEqual(clean.unexpected, []);
    const leaky = auditContainerSecrets(
      { ...studio, EXTRA: `postgres://admin_collaboration:${env.ADMIN_SERVICE_PASSWORD}@x`, KEYS: env.JWT_KEYS },
      values,
      optionalContainers.studio
    );
    // 整份 JWT_KEYS 里带着私钥分量，也带着 HS256 共享密钥的 JWK 编码
    assert.deepEqual(leaky.unexpected, ['ADMIN_SERVICE_PASSWORD', 'JWT_KEYS', 'JWT_KEYS#d', 'JWT_SECRET#jwk']);
  });
  it('meta 只该有数据库口令与加密密钥：带上 service role key 就是问题', () => {
    const audit = auditContainerSecrets(
      { PG_META_DB_PASSWORD: env.POSTGRES_PASSWORD, CRYPTO_KEY: env.PG_META_CRYPTO_KEY, LEAK: env.SERVICE_ROLE_KEY },
      values,
      optionalContainers.meta
    );
    assert.deepEqual(audit.unexpected, ['SERVICE_ROLE_KEY']);
  });
  it('不该有任何密钥的容器（如静态站点）：任何一个都算不该有', () => {
    const audit = auditContainerSecrets({ LEAK: env.POSTGRES_PASSWORD }, values, requiredContainers.web);
    assert.deepEqual(audit.unexpected, ['POSTGRES_PASSWORD']);
  });
});

describe('核对矩阵与 docker-compose.yml 一致', () => {
  /** 把 compose 文件切成服务块：服务名 → 块内文本（带上 `*function-env` 引用的锚点内容）。 */
  async function composeServices() {
    const text = await readFile(path.join(localRoot, 'docker-compose.yml'), 'utf8');
    const anchors = text.slice(0, text.indexOf('\nservices:'));
    const body = text.slice(text.indexOf('\nservices:') + '\nservices:'.length, text.indexOf('\nvolumes:'));
    const blocks = new Map();
    let name = null;
    for (const line of body.split('\n')) {
      const header = /^ {2}([a-z][\w-]*):\s*$/.exec(line);
      if (header) {
        name = header[1];
        blocks.set(name, '');
      } else if (name) blocks.set(name, `${blocks.get(name)}${line}\n`);
    }
    for (const [service, block] of blocks) if (block.includes('*function-env')) blocks.set(service, block + anchors);
    return blocks;
  }

  it('compose 里的每个服务都登记在矩阵里；带 profiles 的恰好是可选容器', async () => {
    const services = await composeServices();
    assert.deepEqual([...services.keys()].sort(), [...required, ...Object.keys(optionalContainers)].sort());
    const gated = [...services].filter(([, block]) => /^ {4}profiles:/m.test(block)).map(([service]) => service);
    assert.deepEqual(gated.sort(), Object.keys(optionalContainers).sort());
  });
  it('compose 里每个容器引用的密钥变量，都在矩阵里登记为它可以携带的', async () => {
    const matrix = { ...requiredContainers, ...optionalContainers };
    const secrets = secretNames.filter(name => !publicNames.includes(name));
    for (const [service, block] of await composeServices()) {
      const referenced = [...block.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map(match => match[1]);
      for (const name of referenced.filter(name => secrets.includes(name)))
        assert.ok(matrix[service].includes(name), `${service} 的 compose 配置引用了 ${name}，矩阵里没有登记`);
    }
  });
});
