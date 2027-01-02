/** 要 Docker 的几批开跑之前的核对：少了什么在打包、安装之前就停下，不等跑到一半，也不悄悄跳过。 */
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';

const docker = (...args) => execFileSync('docker', args, { stdio: 'pipe' });

/** 用到的每一样：名称 → 真的用一次，用不了就抛错。Chromium 起一次：装着旧版本、缺系统库时文件在也起不来。 */
export const probes = {
  Docker: async () => docker('version'),
  'Docker Compose': async () => docker('compose', 'version'),
  Chromium: async () => {
    const browser = await chromium.launch();
    await browser.close();
  }
};

/**
 * @param {Record<string, () => Promise<unknown>>} used 名称 → 探测
 * @throws 有用不了的，一次说全
 */
export async function assertReady(used) {
  const attempts = Object.entries(used).map(([name, probe]) =>
    probe().then(
      () => [],
      ({ message }) => [`${name}：${message}`]
    )
  );
  const missing = (await Promise.all(attempts)).flat();
  if (missing.length)
    throw new Error(
      `集成用例与全栈冒烟要的没有准备好，没有 Docker 的机器加 --without-docker 只跑其余检查：\n${missing.join('\n')}`
    );
}
