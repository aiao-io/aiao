/**
 * nx dev 的第一步：开发导航、协作命令服务与商城服务的固定端口必须空闲。被占用就报错退出，不换端口，也不停止占用者；
 * 提示里带上占用者的 pid、命令与目录，便于认出是不是上一轮遗留的进程。
 * 三端开发服务器不在这里查：它们与本检查并行启动，端口被占时自己失败（vite 开了 strictPort，Angular 开发服务器本来就不换号）。
 */
import { checkPorts } from '@aiao/supabase-dev';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { api, dashboard, host, shop } from './services.mjs';

/** 要检查的固定端口（检查本身见 `@aiao/supabase-dev` 的 `checkPorts`：并行检查、一次报全、被占用时报错不换号）。 */
export const devPorts = [
  { name: dashboard.name, port: dashboard.port, host },
  { name: api.name, port: api.port, host },
  { name: shop.name, port: shop.port, host }
];

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const failures = await checkPorts(devPorts);
  for (const message of failures) console.error(message);
  if (failures.length > 0) process.exitCode = 1;
}
