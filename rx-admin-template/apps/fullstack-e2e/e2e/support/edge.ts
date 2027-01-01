/**
 * PR 的 CI 也用 Edge 模式跑的用例（Nx 目标 `e2e-edge`，只跑 React 一端）：命令由 Edge Runtime 容器里的函数产物处理，限额同线上。
 * 带这个标签的用例在 Node 模式下照常三端都跑。
 *
 * 只挑覆盖命令主路径的几条，每条都有别的几条没有的部分：
 * - `collaboration.spec.ts` 真实身份、分支保存……：登录、读写、推送、审核、评论、合并与落地一路走完；
 * - `shell/diff-table.spec.ts` 超过 500 条记录：一次上传 600 条新增，请求最大，核对函数的 CPU 与内存限额；
 * - `shell/conflict-merge.spec.ts` 非零冲突合并：带冲突选择的合并预览与合并（ADMIN-US-225 AC#4）；
 * - `shell/bypass-forbidden.spec.ts` 绕过界面被拒：三个角色的越权命令都是 403，数据不变（ADMIN-US-225 AC#5）；
 * - `shell/merge-to-main.spec.ts` 绕过界面、幂等与响应丢失：一键合并、同一幂等键重发与响应丢失后的确认；
 * - `shell/shop-service.spec.ts` 公开目录经站点的 /shop-api 读到：商城服务是另一个函数，用户端的用例不在这一组里。
 *
 * 其余命令的成功与拒绝由协作包的 `contract.integration.spec.ts` 在两种入口上逐条比对，不必在浏览器里再跑。
 */
export const edge = { tag: '@edge' } as const;
