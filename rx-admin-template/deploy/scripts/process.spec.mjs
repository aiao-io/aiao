import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { run } from './lib/process.mjs';

describe('部署脚本子进程', () => {
  it('命令无响应时报告命令和超时时间', async () => {
    await assert.rejects(
      run(process.execPath, ['-e', 'setTimeout(() => {}, 1000)'], { timeoutMs: 100 }),
      error => error.message.startsWith(`${process.execPath} -e `) && error.message.endsWith('超时（100 ms）')
    );
  });

  it('命令在时限内完成时仍返回捕获的输出', async () => {
    const output = await run(process.execPath, ['-e', 'process.stdout.write("ready")'], {
      capture: true,
      timeoutMs: 5000
    });
    assert.equal(output, 'ready');
  });

  it('多字节字符被拆在两块输出里时照样拼回原字符（整库导出按字节比较）', async () => {
    const script = [
      "const bytes = Buffer.from('等之前', 'utf8');",
      'process.stdout.write(bytes.subarray(0, 4));',
      'process.stderr.write(bytes.subarray(0, 4));',
      'setTimeout(() => { process.stdout.write(bytes.subarray(4)); process.stderr.write(bytes.subarray(4)); }, 50);'
    ].join(' ');
    const output = await run(process.execPath, ['-e', script], { capture: true, combined: true, quiet: true });
    assert.equal(output, '等之前等之前');
  });
});
