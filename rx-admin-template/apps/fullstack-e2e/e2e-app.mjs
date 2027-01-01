/**
 * 协作包的栈脚本要跑的应用（`ADMIN_E2E_APP`，形状见协作包 `scripts/e2e-app.mjs` 的 `E2eApp`）：三端、用户端与同源部署的用例构建。
 *
 * 三端都用用例构建（`rx-admin-template-{react,angular,vue}:build-e2e`）：多一份由用例按需打开的夹具（登记进工作台的自定义页面与所需权限的
 * 声明，ADMIN-US-242 AC#6），夹具没打开时与正式产物相同。Angular 的产物是 `@angular/build` 的 `outputPath` 下的 `browser` 子目录。
 */
import { shopServer } from '@aiao/rx-admin-template-shop-server';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { shopFunction, shopRoot } from '../../deploy/scripts/lib/paths.mjs';

const directory = fileURLToPath(new URL('./', import.meta.url));
const build = name => fileURLToPath(new URL(`../../../dist/apps/rx-admin-template-${name}`, import.meta.url));
const angular = build('angular-e2e/browser');

export default {
  directory,
  schema: fileURLToPath(new URL('../../schema/collaboration-schema.json', import.meta.url)),
  // 库里装着商城：安装与核对都带它的应用目录，商品、购物车与订单的夹具由它登记
  application: shopRoot,
  fixtures: path.join(shopRoot, 'fixtures.mjs'),
  sites: [
    { port: 0, directory: build('react-e2e') },
    { port: 1, directory: angular },
    { port: 2, directory: build('vue-e2e') },
    // 用户端（ADMIN-US-283）：自动同步的定时周期缩到 5 秒
    { port: 6, directory: build('storefront-e2e/browser') },
    // 同源部署（ADMIN-US-283 AC#10、AC#13，ADMIN-US-285 AC#12）：站点根是管理端，`/shop/` 是按 `--base-href /shop/` 构建的用户端；
    // 本机存储、IndexedDB、Cache Storage 与 Service Worker 的注册都在这个源下，只按路径分开（deploy/README.md 的子路径部署）
    { port: 7, directory: angular, mount: { prefix: '/shop', directory: build('storefront-e2e-shop/browser') } }
  ],
  // 商城服务（ADMIN-US-293）：用户端经同一个源的 /shop-api 读公开目录
  services: [
    {
      name: path.basename(shopFunction),
      prefix: '/shop-api',
      server: shopServer,
      functions: path.dirname(shopFunction)
    }
  ],
  // 三端执行的用例文件、标题与结果一致（ADMIN-US-225 AC#7）
  reportCheck: fileURLToPath(new URL('../../scripts/framework-parity.mjs', import.meta.url))
};
