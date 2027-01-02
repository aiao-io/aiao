import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { waitFor } from '../../deploy/scripts/lib/process.mjs';
import { assertRunning, newCode, plainLog, startCommand, startEnvironment, visit, whileRunning } from './dev-smoke.mjs';
import { addedText } from './hoist.mjs';
import { temporary } from './temporary.testing.mjs';

/** 起一条 Node 命令的写法。一直等着的进程过一会儿自己结束：用例失败时不留下它们。 */
const node = (source, ...args) => [process.execPath, '-e', source, ...args];
const waiting = 'setTimeout(() => {}, 20_000);';
const quiet = { cwd: import.meta.dirname, env: process.env };
const nothing = () => Promise.resolve();
const never = () => Promise.withResolvers().promise;
/** 比 {@link waiting} 短：靠它自己到点结束的不算停下了。 */
const soon = { timeoutMs: 5_000 };
const ended = pid =>
  waitFor(
    `进程 ${pid} 结束`,
    async () => {
      try {
        return !process.kill(pid, 0);
      } catch (error) {
        return error.code === 'ESRCH';
      }
    },
    soon
  );

describe('起着开发环境的时候用它', () => {
  it('启动命令与关掉自动打开浏览器的开关都照新仓库的 README 写', () => {
    const readme = addedText('README.md');
    assert.ok(readme.includes(`\n${startCommand.join(' ')}\n`));
    const switches = [plainLog, ...Object.entries(startEnvironment).map(pair => pair.join('='))];
    for (const written of switches) assert.ok(readme.includes(`\`${written}\``), written);
  });

  it('用完像按 Ctrl-C 那样停下，它起的进程一起停', () =>
    temporary(async directory => {
      const file = path.join(directory, 'pid');
      const parent = `
        const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(waiting)}]);
        require('node:fs').writeFileSync(process.argv[1], String(child.pid));
        ${waiting}`;
      const readPid = async () => Number(await readFile(file, 'utf8'));
      const pid = await whileRunning(node(parent, file), quiet, () => waitFor('它起的进程', readPid));
      await ended(pid);
    }));

  it('启动命令自己先退出就当场报错，写出命令与退出码，不等到超时', () =>
    assert.rejects(whileRunning(node('process.exit(3)'), quiet, never), /process\.exit\(3\) 自己退出了（3）/));

  it('自己被 Ctrl-C 打断时也把它停下：它在另一个进程组里，终端的信号到不了', () =>
    temporary(async directory => {
      const file = path.join(directory, 'pid');
      const child = `require('node:fs').writeFileSync(process.argv[1], String(process.pid)); ${waiting}`;
      const interrupted = `
        import { whileRunning } from ${JSON.stringify(import.meta.resolve('./dev-smoke.mjs'))};
        await whileRunning(${JSON.stringify(node(child, file))}, { env: process.env }, () => Promise.withResolvers().promise);`;
      const self = spawn(process.execPath, ['--input-type=module', '-e', interrupted], { stdio: 'ignore' });
      const exited = once(self, 'exit');
      const pid = await waitFor('它起的进程', async () => Number(await readFile(file, 'utf8')), soon);
      self.kill('SIGINT');
      assert.deepEqual(await exited, [1, null]);
      await ended(pid);
    }));

  it('用的时候出了错，也先停下再报原来的错', () =>
    assert.rejects(
      whileRunning(node(waiting), quiet, async () => {
        throw new Error('登录页打不开');
      }),
      /^Error: 登录页打不开$/
    ));
});

/** 起一个假的开发导航，地址交给 `use`。 */
async function withDashboard(answer, use) {
  const server = createServer(({ url }, response) => {
    const { status = 200, body } = answer(url);
    response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await use(`http://127.0.0.1:${server.address().port}/`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

describe('从开发导航读服务状态与验证码', () => {
  it('列出的服务都在运行才算就绪，没起来的与应答 5xx 的都点名', async () => {
    const states = { react: 'up', api: 'up', database: 'up' };
    const answer = url => {
      assert.equal(url, '/status.json');
      return { body: Object.fromEntries(Object.entries(states).map(([name, state]) => [name, { state }])) };
    };
    await withDashboard(answer, async url => {
      assert.equal(await assertRunning(url), true);
      Object.assign(states, { react: 'down', api: 'degraded' });
      await assert.rejects(assertRunning(url), /还没有运行：react、api$/);
    });
  });

  const email = 'owner@admin-template.local';
  const mail = (code, receivedAt) => ({ [email]: { code, receivedAt } });

  it('等这一次发的验证码：发信之前就在的那一封不算，两封的验证码碰巧相同也认得出', async () => {
    const inbox = [mail('111111', '10:00'), mail('111111', '10:00'), mail('111111', '10:05')];
    const answer = url => {
      assert.equal(url, '/codes.json');
      return { body: inbox.length > 1 ? inbox.shift() : inbox[0] };
    };
    await withDashboard(answer, async url => {
      const sent = [];
      assert.equal(await newCode(url, email, async () => void sent.push(inbox.length)), '111111');
      assert.deepEqual(sent, [2], '先记下已有的那一封，再发信');
      assert.equal(inbox.length, 1, '等到新的一封才返回');
    });
  });

  it('还没有收过信的账号，第一封就是', async () => {
    const inbox = [{ [email]: null }, { [email]: null }, mail('222222', '10:00')];
    await withDashboard(
      () => ({ body: inbox.shift() }),
      async url => assert.equal(await newCode(url, email, nothing), '222222')
    );
  });

  it('收件服务读不到时把开发导航给的原因报出来，不当成还没有信', () =>
    withDashboard(
      () => ({ status: 502, body: { error: '收件服务返回 500' } }),
      url => assert.rejects(newCode(url, email, never), /收件服务返回 500/)
    ));
});

/** 假的浏览器：只有一页，记下 trace 存到哪里。`later` 是走完之后再看的那几秒里发生的事。 */
function fakeBrowser(later = nothing) {
  const page = Object.assign(new EventEmitter(), {
    setDefaultTimeout: nothing,
    waitForTimeout: async () => later(page)
  });
  const record = { traces: [], closed: 0 };
  const tracing = { start: nothing, stop: async ({ path: file }) => void record.traces.push(file) };
  const context = { tracing, newPage: async () => page, close: async () => void record.closed++ };
  return { record, newContext: async () => context };
}
const consoleMessage = (type, text, url = 'http://127.0.0.1:4206/src/main.tsx') => ({
  type: () => type,
  text: () => text,
  location: () => ({ url })
});
const app = { id: 'react', name: 'React' };

describe('在一个新的浏览器上下文里走一遍', () => {
  it('走完了、控制台没有错误：没有问题，不留 trace', async () => {
    const browser = fakeBrowser();
    const steps = async page => void page.emit('console', consoleMessage('warning', '慢'));
    assert.deepEqual(await visit(browser, app, { results: '/results', steps }), []);
    assert.deepEqual(browser.record.traces, [undefined]);
    assert.equal(browser.record.closed, 1);
  });

  it('走完之后再看几秒：页面在后台接着做的事冒出来的错误也算', async () => {
    const browser = fakeBrowser(page => page.emit('console', consoleMessage('error', '实时连接断开')));
    const problems = await visit(browser, app, { results: '/results', steps: nothing });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /实时连接断开/);
  });

  it('走不下去的原因、控制台里的错误与没有接住的异常一起报，写明是哪个应用，留下 trace', async () => {
    const browser = fakeBrowser();
    const steps = async page => {
      page.emit('console', consoleMessage('error', 'Failed to load resource: 404', 'http://127.0.0.1:4206/a.wasm'));
      page.emit('pageerror', new Error('打不开本地库'));
      throw new Error('等不到同步按钮');
    };
    assert.deepEqual(await visit(browser, app, { results: '/results', steps }), [
      'React：控制台：Failed to load resource: 404（http://127.0.0.1:4206/a.wasm）',
      'React：页面上没有接住的异常：打不开本地库',
      'React：等不到同步按钮'
    ]);
    assert.deepEqual(browser.record.traces, [path.join('/results', 'react.zip')]);
    assert.equal(browser.record.closed, 1);
  });
});

it('从副本里取的文件都在，路径相对产品根：在本仓库里是模板目录，在副本里就是仓库根', () => {
  const source = readFileSync(path.join(import.meta.dirname, 'dev-smoke.mjs'), 'utf8');
  const loaded = [...source.matchAll(/\bload\('([^']+)'\)/g)].map(([, file]) => file);
  assert.ok(loaded.includes('scripts/dev/services.mjs') && loaded.includes('scripts/dev/accounts.mjs'));
  for (const file of loaded) assert.ok(readFileSync(path.join(import.meta.dirname, '../..', file), 'utf8'), file);
});
