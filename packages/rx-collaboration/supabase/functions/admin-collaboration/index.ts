// Supabase Edge Function：团队协作的服务端（ADMIN-US-220）。平台的团队路由（推送、变更请求与主干保护）与 Admin 的命令入口都由它服务。
// 处理函数、领域引擎、仓储以及所需的 @aiao/rx-plugin-team、@aiao/rx 与 pg 都由协作包装配，与 Node 入口是同一份代码；
// 它们用 esbuild 打成自包含的 ./dist/collaboration.js：协作包的 tgz 里已经打好；它不进仓库，在仓库里部署或本地起函数之前先跑
// `pnpm nx run rx-collaboration:build-edge`。环境变量与部署步骤见协作包的 README。
import './dist/collaboration.js';
