import { execFile } from 'node:child_process';
import { createServer } from 'node:net';
import { promisify } from 'node:util';

const execute = promisify(execFile);

/** 一个固定端口：服务名、端口与监听地址。 */
export interface FixedPort {
  /** 服务名，出现在报错里。 */
  name: string;
  /** 端口号。 */
  port: number;
  /** 监听地址，默认 `127.0.0.1`。 */
  host?: string;
}

async function lsof(args: string[]): Promise<string> {
  const { stdout } = await execute('lsof', args, { timeout: 5000 });
  return stdout;
}

/** 端口占用者的 pid、命令与工作目录（lsof 的字段输出）；lsof 不可用或查不到时抛出。 */
async function portOwner(port: number): Promise<string> {
  const listeners = await lsof(['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc']);
  const pid = /^p(\d+)$/m.exec(listeners)?.[1];
  const command = /^c(.+)$/m.exec(listeners)?.[1];
  if (!pid || !command) throw new Error(`no listener found on ${port}`);
  const cwd = /^n(.+)$/m.exec(await lsof(['-a', '-p', pid, '-d', 'cwd', '-Fn']))?.[1] ?? '';
  return `占用进程 pid ${pid} ${command}，目录 ${cwd}`;
}

/**
 * 试着在固定端口上监听一次再立刻关闭；监听失败即端口不可用，报错里带上占用者（pid、命令与目录）。不换端口，也不停止占用者。
 *
 * @param target - 服务名、端口与监听地址
 * @throws 端口无法使用时
 */
export function assertPortAvailable(target: FixedPort): Promise<void> {
  const { name, port, host = '127.0.0.1' } = target;
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', async cause => {
      // 占用者信息只是补充提示：lsof 不可用时仍报出端口本身
      const owner = await portOwner(port).then(
        detail => `（${detail}）`,
        () => ''
      );
      reject(
        new Error(`${name}的固定端口 ${host}:${port} 无法使用${owner}，请停止占用它的服务后重试；不会切换端口。`, {
          cause
        })
      );
    });
    server.listen(port, host, () => server.close(error => (error ? reject(error) : resolve())));
  });
}

/**
 * 并行检查全部固定端口，返回全部失败原因（一次报全）；都空闲时返回空数组。
 *
 * @param targets - 要检查的固定端口
 * @returns 失败原因
 *
 * @example
 * ```ts
 * const failures = await checkPorts([{ name: '开发导航', port: 4209 }]);
 * if (failures.length) process.exitCode = 1;
 * ```
 */
export async function checkPorts(targets: readonly FixedPort[]): Promise<string[]> {
  const results = await Promise.allSettled(targets.map(target => assertPortAvailable(target)));
  return results.flatMap(result => (result.status === 'rejected' ? [(result.reason as Error).message] : []));
}
