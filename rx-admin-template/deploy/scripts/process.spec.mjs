import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { composeFile, nginxConf } from './lib/paths.mjs';
import { collaboration, compose, run } from './lib/process.mjs';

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

describe('本栈的 docker compose', () => {
  it('静态站点的容器带着 nginx.conf 的摘要：配置变了，下一次 local-up 就重建它，已经在跑的栈不会一直用旧配置', async t => {
    const bin = await mkdtemp(path.join(tmpdir(), 'admin-compose-'));
    t.after(() => rm(bin, { recursive: true, force: true }));
    await writeFile(path.join(bin, 'docker'), '#!/bin/sh\nprintf %s "$ADMIN_NGINX_CONF_SHA256"\n', { mode: 0o755 });
    const passed = await compose(['up'], { secrets: {}, release: 'none', capture: true, env: { PATH: bin } });
    const conf = await readFile(nginxConf);
    assert.equal(passed, createHash('sha256').update(conf).digest('hex'));

    const web = /\n {2}web:\n([\s\S]*?)\n\n {2}\w/.exec(await readFile(composeFile, 'utf8'))?.[1] ?? '';
    assert.match(web, /\.\/nginx\.conf:\/etc\/nginx\/conf\.d\/default\.conf:ro/);
    assert.match(web, /\n {4}labels:\n(?: {6}#.*\n)* {6}[\w.-]+: \$\{ADMIN_NGINX_CONF_SHA256:-none\}\n/);
  });
});

describe('协作包的命令 rx-admin-collaboration', () => {
  it('运行安装好的包里声明的那个命令，环境变量照传，不经 Nx；退出码非 0 时报出是哪个任务', async t => {
    // 假的数据库：记下第一段数据就断开，命令因此失败
    const received = [];
    const database = createServer(socket =>
      socket.once('data', data => {
        received.push(data.toString('latin1'));
        socket.destroy();
      })
    ).listen(0, '127.0.0.1');
    t.after(() => database.close());
    await once(database, 'listening');
    const url = `postgres://127.0.0.1:${database.address().port}/command-test`;
    await assert.rejects(
      collaboration(['--verify-install'], { ADMIN_OWNER_DATABASE_URL: url }, { quiet: true }),
      /rx-collaboration\/dist\/server\/bootstrap\.js --verify-install 退出码 1/
    );
    assert.equal(received.length, 1);
    assert.match(received[0], /command-test/);
  });
});
