import { execFile } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
const RETRY_DELAYS_MS = [1_000, 4_000, 10_000];

/** 重试也不会变好的错误：命令不存在、没登录、没权限、文件列表被截断。 */
export class FinalError extends Error {}

/**
 * 跑一条命令并收下输出。退出码非零不抛错，由调用方判断；命令不存在时抛错。
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, encoding?: BufferEncoding }} [options]
 * @returns {Promise<{ status: number, stdout: string, stderr: string }>}
 */
export function runCommand(command, args, { cwd, encoding = 'utf8' } = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, encoding, maxBuffer: MAX_OUTPUT_BYTES }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(new FinalError(`无法运行 ${command}：${error.message}`));
      else resolve({ status: error?.code ?? 0, stdout, stderr });
    });
  });
}

/**
 * 失败就隔一会儿再试，用完次数后抛出最后一次的错误。`FinalError` 不重试。
 *
 * @template T
 * @param {() => Promise<T>} task
 * @param {(milliseconds: number) => Promise<unknown>} [sleep]
 * @returns {Promise<T>}
 */
export async function withRetry(task, sleep = delay) {
  for (const milliseconds of RETRY_DELAYS_MS) {
    try {
      return await task();
    } catch (error) {
      if (error instanceof FinalError) throw error;
      await sleep(milliseconds);
    }
  }
  return task();
}
