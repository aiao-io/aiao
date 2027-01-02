import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertReady } from './prerequisites.mjs';

const ready = () => Promise.resolve();
const missing = message => async () => {
  throw new Error(message);
};

describe('开跑之前核对 Docker 与 Chromium', () => {
  it('都准备好时什么都不说', () => assertReady({ Docker: ready, Chromium: ready }));

  it('缺的一次说全，连同原因与只跑检查的开关，不悄悄跳过', async () => {
    const probes = { Docker: missing('connect ENOENT'), 'Docker Compose': ready, Chromium: missing('not installed') };
    await assert.rejects(assertReady(probes), ({ message }) => {
      for (const part of ['Docker：connect ENOENT', 'Chromium：not installed', '--without-docker'])
        assert.ok(message.includes(part), part);
      assert.ok(!message.includes('Docker Compose：'));
      return true;
    });
  });
});
