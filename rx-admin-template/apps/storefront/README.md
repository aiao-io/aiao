# AiaoRX Admin 用户端

`rx-admin-template-storefront` 是 Admin 产品的用户端（ADMIN-US-283、ADMIN-US-285、ADMIN-US-286）：Angular 一个页面，有商品、购物车与我的订单三个区，用来配合管理端把上架、下单、处理的全过程跑通。它不是管理端的第四个实现，三端对称不适用（契约 C14「用户端」）；管理端三端不为它改动，仍然全站先登录。

- **商品**：访客不用登录，看到主干上公开商品的名称、分类与售价，可以按名称筛选；内容自动更新。完成过一次打开之后离线也能看，页面写明离线与内容的时间；从没打开过又连不上时写明首次打开需要联网，连上之后自动载入，不用刷新页面。
- **购物车**：普通用户用邮箱验证码登录之后才有。加入、改数量、移除都立即生效，随后自动发到服务端；换一台设备登录看到的是同一个购物车。撤下的商品标为已下架、不计入合计；被服务端拒绝的改动回到云端的状态，页面给一句写明原因的提示。
- **我的订单**：结算生成订单，商家在管理端处理之后状态与处理备注自动回到这里；待处理的订单可以取消。离线时结算与取消先记在本机、标为 `待提交`，联网之后自动发出，被拒时写明原因、购物车恢复原样。还没发出的订单里的商品，发出之前不能再加入、改数量或移除；发出时连接断了、订单其实已经生成的，拉回订单之后即告完成，不会重复下单。
- 页面没有推送、拉取、刷新入口，也没有未推送的计数；在线且正常时不显示任何状态，离线或连不上时才写明。

产品根目录见 [rx-admin-template](../../README.md)，规则见 [共享契约 C14](../../requirements/collaboration-contract.md#c14写入模式直写实体与公开投影)。

在仓库根目录执行：

```bash
pnpm nx dev rx-admin-template                       # 整套开发环境，用户端在 http://127.0.0.1:4210
pnpm nx serve rx-admin-template-storefront          # 只起用户端（公开配置经 /collaboration-api 代理到 8088，公开目录经 /shop-api 代理到 8089）
pnpm nx run rx-admin-template-storefront:lint
pnpm nx run rx-admin-template-storefront:typecheck
pnpm nx run rx-admin-template-storefront:test
pnpm nx run rx-admin-template-storefront:build
pnpm nx run rx-admin-template-fullstack-e2e:e2e -- --project=storefront --project=storefront-en
```

开发端口是 4210：4206～4208 是管理端三端，4209 是开发导航。

`test` 先跑 `admin-isolation-check`（ADMIN-US-283 AC#11）：在 Nx 的项目依赖图上查管理端三端沿依赖都走不到用户端，并查它们的目标配置与根目录下的配置文件里没有指向用户端的路径或包名。`test` 的输入含管理端三端与协作包，改动它们时 Nx 的 affected 也会选中这一步。脚本见 [scripts/check-admin-isolation.mjs](scripts/check-admin-isolation.mjs)。

## 本机库

| 本机库 | 库名                                           | 实体                                                                               | 怎么进出                                                                         |
| ------ | ---------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| 访客库 | `storefront-visitor` 加项目摘要，匿名访客共用  | 公开商品（只读）                                                                   | 经 `public` 分区自动拉取，用没有会话的客户端；先看公开目录的版本清单             |
| 用户库 | `storefront-user` 加账号身份的摘要（每人一个） | 购物车（可写）、我的订单（只读副本）、还没发出的下单与取消、购物车密钥（只在本机） | 购物车直写在本人的个人分区；下单与取消经服务端的两个函数；订单副本经个人分区拉取 |

自动更新的时机：打开页面、回到前台、联网恢复、改了购物车之后（稍等片刻合成一次）、登录用户收到实时通知，以及页面可见时每 60 秒一次（[app.config.json](app.config.json) 的 `syncIntervalSeconds`）。连不上时保留已有内容，写明暂时连不上、会自动重试。

退出账号时删除此设备上这个账号的用户库；还有未同步的购物车修改、还没发出的下单或取消时先确认，写明各有几项、退出将丢失。用户库删不掉（例如另一个标签页还开着它）时不退出，页面照旧可用，写明退出没有完成、请稍后重试。

## 配置与部署

| 定制内容                                                     | 入口                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------ |
| 品牌与中英文标题、库名、本机存储前缀、定时周期、公开目录地址 | [app.config.json](app.config.json)                     |
| 中英文词条                                                   | [src/app/i18n/messages.ts](src/app/i18n/messages.ts)   |
| 实体（公开商品、购物车、我的订单、还没发出的操作）           | [src/app/model/entities.ts](src/app/model/entities.ts) |
| 访客库与用户库                                               | [src/app/data/databases.ts](src/app/data/databases.ts) |
| 自动更新的时机                                               | [src/app/sync/auto-sync.ts](src/app/sync/auto-sync.ts) |
| 离线外壳                                                     | [public/storefront-sw.js](public/storefront-sw.js)     |

- **公开配置**从 `/collaboration-api/config` 读取 Supabase 地址与公开密钥，与管理端同源。完成过一次自动更新后，回访时用缓存配置打开本机访客库，查询返回就展示商品或空列表。在线时并行刷新配置，恢复会话后才开放加购。离线时沿用本机配置。
- 配置刷新确认项目地址变更后，商城切到新项目的访客库和登录会话。升级前的固定库及会话继续归原项目。
- **公开目录的版本清单与共享快照**（根 US-248）：访客库从 `catalogPath`（默认 `/shop-api/catalog`，商城服务 `packages/shop-server`）读 `manifest` 与 `snapshot?backend=&version=&limit=`。本机已读到清单的版本就不发请求，第一次打开取这个版本的快照，落后于清单时照常从 Supabase 拉增量。清单让共享缓存（CDN、反向代理）存 30 秒、浏览器每次重新取；同一个版本的快照浏览器长期缓存、共享缓存存 1 小时。两个地址由商城服务以公开密钥读出，与访客自己读到的行与列相同；读不到时这一轮按暂时连不上处理，已有的商品照常显示。离线外壳不接管这两个地址。
- **购物车推送**是条件推送（根 US-247）：远端在本机进度之后没有别的设备的改动时一个请求写完，并带回对账要读的那一段（根 US-044）；有的话先拉下来按编辑时刻取舍再推。
- **登录会话**：建在平台会话层之上，存储键以 `aiao.storefront.` 开头，与管理端的不同；同一个浏览器里管理端登录管理员、用户端登录普通用户，两边互不顶替。
- **离线外壳**：自己的 Service Worker（`storefront-sw.js`），注册在用户端所在的目录，缓存前缀 `storefront-shell-v1`。可以单独一个源，也可以与管理端同源、放在子路径下（`--base-href /shop/`）：管理端外壳的 scope 是站点根、导航回退只认工作台的路由、静态资源只认管理端产物的位置，用户端外壳只管自己的目录，两边互不顶替。子路径不能与工作台的路由或管理端产物的目录（`assets`、`sqlite-wasm`、`media`）同名。
- **发布**：发布流水线第 5、6 步随三端一起构建与发布（`releases/<发布 ID>/web/storefront/`），见 [deploy/README.md](../../deploy/README.md)。

## 浏览器用例

用例在全栈基座 [apps/fullstack-e2e/e2e/storefront/](../fullstack-e2e/e2e/storefront/)，由 Playwright 项目 `storefront`（中文）与 `storefront-en`（英文，只跑带 `@bilingual` 的用例）运行，不参与三端比对。用例用 `build-e2e` 的产物：只把定时周期缩到 5 秒，其余与正式产物相同。

管理端配用户端的全流程（ADMIN-US-286 AC#18）在 [apps/fullstack-e2e/e2e/fullflow/](../fullstack-e2e/e2e/fullflow/)，由 Playwright 项目 `fullflow-react`、`fullflow-angular`、`fullflow-vue` 运行：管理端每一端配这同一个用户端，各跑一遍上架、加购、结算、处理、改价、撤下、取消、删除、隔离。每一步是一条用例，按顺序串行，前一步不通后面的步骤记为跳过；三端逐步的结果另成一组比对（`rx-admin-template/scripts/framework-parity.mjs`），某一端少一步、跳过一步或结果不同都算失败。CI 里一端一片。只跑这三个项目：

```bash
pnpm nx run rx-admin-template-fullstack-e2e:e2e -- --project=fullflow-react --project=fullflow-angular --project=fullflow-vue
```
