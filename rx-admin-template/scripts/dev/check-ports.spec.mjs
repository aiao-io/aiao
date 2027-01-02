import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { devPorts } from './check-ports.mjs';
import { api, dashboard, host, shop } from './services.mjs';

describe('nx dev 的端口检查', () => {
  it('检查开发导航、协作命令服务与商城服务的固定端口（三端开发服务器自己在端口被占时失败；检查本身的用例在 @aiao/supabase-dev）', () => {
    assert.deepEqual(devPorts, [
      { name: dashboard.name, port: dashboard.port, host },
      { name: api.name, port: api.port, host },
      { name: shop.name, port: shop.port, host }
    ]);
  });
});
