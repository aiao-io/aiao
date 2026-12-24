#!/usr/bin/env node
import { closeServer, listenPort } from './http.js';
import { collaborationService } from './start.js';

// 特殊业务检查（`checks`，见 checks.ts 的 RecordCheck）在这里注入：collaborationService(process.env, { engine: { checks } })；默认没有。
// 请求处理中的未处理错误与连接池错误经脱敏后写标准错误（`AIAO_ERROR <JSON>`），配置了 ADMIN_ERROR_REPORT_URL 时另发给收集器（@aiao/error-reporting）；
// 装配与监听失败（配置错误只带变量名、端口占用只带地址，不含请求数据）照常以原始错误退出，进程不带病启动。
const port = listenPort(process.env);
const { server, pool, rules } = collaborationService(process.env);
const host = process.env['ADMIN_API_HOST'] ?? '127.0.0.1';
server.listen(port, host, () =>
  console.info(
    `Collaboration API ready on ${host}:${port} (token keys: ${rules?.keys.kind ?? 'host verifier'}, issuer: ${rules?.issuer ?? 'none'})`
  )
);
// 停机：等在途请求结束（超过宽限期强制断开），再关闭连接池
const stop = () => void closeServer(server).then(() => pool.end());
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
