import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { createServer, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { exists, healthy } from './edge-fixture.js';

describe('Edge Function 测试夹具', () => {
  it('只有路径不存在才算不存在：缺失的路径与经过文件的路径为 false', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'edge-fixture-'));
    try {
      await writeFile(path.join(root, 'file'), '');
      expect(await exists(root)).toBe(true);
      expect(await exists(path.join(root, 'missing', 'index.ts'))).toBe(false);
      expect(await exists(path.join(root, 'file', 'index.ts'))).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
  // root 不受目录权限约束，读不到 EACCES
  it.skipIf(process.getuid?.() === 0)('权限不足等其他错误照常抛出，不被误当成缺失', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'edge-fixture-'));
    const locked = path.join(root, 'locked');
    await mkdir(locked);
    await chmod(locked, 0o000);
    try {
      await expect(exists(path.join(locked, 'index.ts'))).rejects.toMatchObject({ code: 'EACCES' });
    } finally {
      await chmod(locked, 0o700);
      await rm(root, { recursive: true, force: true });
    }
  });
  it('主服务接受连接却不应答时，等待健康在时限到后失败，不被挂住的请求拖过时限', async () => {
    const sockets = new Set<Socket>();
    const silent = createServer(socket => void sockets.add(socket));
    await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve));
    const started = Date.now();
    try {
      const origin = `http://127.0.0.1:${(silent.address() as AddressInfo).port}`;
      await expect(healthy(origin, 300)).rejects.toThrow(`Edge runtime at ${origin} never became healthy`);
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>(resolve => silent.close(() => resolve()));
    }
  });
});
