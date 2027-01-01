import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { devOrigins } from './services.mjs';
import { shopEnvironment } from './shop.mjs';

const secrets = {
  ANON_KEY: 'anon-key-value',
  ADMIN_SERVICE_PASSWORD: 'service-password-value',
  POSTGRES_PASSWORD: 'superuser-password-value',
  SERVICE_ROLE_KEY: 'service-role-key-value',
  JWT_SECRET: 'jwt-secret-value',
  ADMIN_BOOTSTRAP_KEY: 'bootstrap-key-value'
};

describe('本地开发的商城服务', () => {
  it('经本地栈的网关以 anon key 读目录，放行各开发服务器的来源，错误报告发给本地收集器，发布标识为 dev', () => {
    assert.deepEqual(shopEnvironment(secrets), {
      SUPABASE_URL: 'http://127.0.0.1:4500',
      SUPABASE_ANON_KEY: secrets.ANON_KEY,
      ADMIN_ALLOWED_ORIGINS: devOrigins.join(','),
      ADMIN_ERROR_REPORT_URL: 'http://127.0.0.1:4505/ingest',
      ADMIN_RELEASE: 'dev'
    });
  });

  it('拿不到数据库口令、service role key、JWT 共享密钥与初始化密钥', () => {
    const values = Object.values(shopEnvironment(secrets)).join('\n');
    for (const [name, secret] of Object.entries(secrets).filter(([name]) => name !== 'ANON_KEY'))
      assert.ok(!values.includes(secret), name);
  });
});
