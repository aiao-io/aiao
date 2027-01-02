import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkE2eApp, loadE2eApp, loadFixtures } from '../scripts/e2e-app.mjs';

/** 全栈用例的应用配置（`scripts/e2e-app.mjs`）：写错的一项在起栈之前就报出来，不等到用例打不开页面。 */
const app = {
  directory: '/app',
  schema: '/app/schema.json',
  sites: [
    { port: 0, directory: '/app/dist/admin' },
    { port: 5, directory: '/app/dist/shop', mount: { prefix: '/shop', directory: '/app/dist/shop' } }
  ],
  services: [{ name: 'admin-shop', prefix: '/shop-api', server: () => undefined, functions: '/app/functions' }],
  reportCheck: '/app/check.mjs'
};
const [service] = app.services;
const scratch = await mkdtemp(path.join(tmpdir(), 'collaboration-e2e-app-'));
afterAll(() => rm(scratch, { recursive: true, force: true }));

describe('全栈用例的应用配置', () => {
  it('合格的配置原样返回', () => {
    expect(checkE2eApp(app)).toBe(app);
  });

  it.each([
    ['没有配置', undefined, /directory/],
    ['目录是相对路径', { ...app, directory: 'app' }, /directory/],
    ['没有数据模式清单', { ...app, schema: undefined }, /schema/],
    ['核对脚本是相对路径', { ...app, reportCheck: './check.mjs' }, /reportCheck/],
    ['应用目录是相对路径', { ...app, application: 'shop' }, /application/],
    ['应用的夹具是相对路径', { ...app, fixtures: './fixtures.mjs' }, /fixtures/],
    ['没有产物', { ...app, sites: [] }, /at least one site/],
    ['占用夹具服务的端口', { ...app, sites: [{ port: 3, directory: '/a' }] }, /port 3/],
    ['占用命令入口的端口', { ...app, sites: [{ port: 4, directory: '/a' }] }, /port 4/],
    ['两份产物同一个端口', { ...app, sites: [app.sites[0], app.sites[0]] }, /port 0/],
    ['端口不是整数', { ...app, sites: [{ port: 0.5, directory: '/a' }] }, /port 0\.5/],
    ['产物是相对路径', { ...app, sites: [{ port: 0, directory: 'dist' }] }, /site 0 directory/],
    [
      '子路径不以斜杠开头',
      { ...app, sites: [{ port: 0, directory: '/a', mount: { prefix: 'shop', directory: '/b' } }] },
      /mount prefix/
    ],
    ['服务名不能作函数名', { ...app, services: [{ ...service, name: 'Shop' }] }, /service name Shop/],
    ['服务名与协作服务的函数同名', { ...app, services: [{ ...service, name: 'admin-collaboration' }] }, /service name/],
    ['服务的前缀不以斜杠开头', { ...app, services: [{ ...service, prefix: 'shop-api' }] }, /prefix shop-api/],
    ['服务占用协作服务的前缀', { ...app, services: [{ ...service, prefix: '/collaboration-api' }] }, /prefix/],
    ['服务与子路径的产物同一个前缀', { ...app, services: [{ ...service, prefix: '/shop' }] }, /prefix \/shop is taken/],
    [
      '两个服务同一个前缀',
      { ...app, services: [service, { ...service, name: 'other' }] },
      /prefix \/shop-api is taken/
    ],
    ['服务没有建服务器的函数', { ...app, services: [{ ...service, server: './server.js' }] }, /admin-shop server/],
    ['函数目录是相对路径', { ...app, services: [{ ...service, functions: './functions' }] }, /admin-shop functions/]
  ])('%s：报错并写明是哪一项', (_case, value, message) => {
    expect(() => checkE2eApp(value as never)).toThrow(message);
  });

  it('应用没有自己的服务时可以不写', () => {
    const rest = Object.fromEntries(Object.entries(app).filter(([key]) => key !== 'services'));
    expect(checkE2eApp(rest as never)).toEqual(rest);
  });

  it('没有给出配置模块时直接报错，不猜默认的应用', async () => {
    await expect(loadE2eApp({})).rejects.toThrow(/ADMIN_E2E_APP is not set/);
  });

  it('协作包自己的测试项目的配置合格：没有应用目录，也没有应用的夹具，装出来的就是只有协作包的库', async () => {
    const file = new URL('../../../apps/rx-collaboration-e2e/e2e-app.mjs', import.meta.url).pathname;
    const own = await loadE2eApp({ ADMIN_E2E_APP: file });
    expect(own.sites.map(site => site.port)).toEqual([0]);
    expect(own.application).toBeUndefined();
    expect(await loadFixtures(own)).toBeUndefined();
  });

  it('应用的夹具：载入登记的模块，取它默认导出的函数；导出的不是函数时报错', async () => {
    const fixtures = path.join(scratch, 'fixtures.mjs');
    await writeFile(fixtures, 'export default () => ({ routes: {} });\n');
    expect(await loadFixtures({ ...app, fixtures })).toBeTypeOf('function');
    const other = new URL('../../../apps/rx-collaboration-e2e/e2e-app.mjs', import.meta.url).pathname;
    await expect(loadFixtures({ ...app, fixtures: other })).rejects.toThrow(/default export .* must be a function/);
  });
});
