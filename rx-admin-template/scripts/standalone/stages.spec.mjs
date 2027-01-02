import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { checks, dockerStages, nxArguments, runOnInstalled, runStages, runTasks, unrunTasks } from './stages.mjs';

const [integration, node, edge] = dockerStages;
const readProject = directory =>
  JSON.parse(readFileSync(new URL(`../../${directory}/project.json`, import.meta.url), 'utf8'));

describe('副本里分批跑的任务', () => {
  it('两种命令入口跑的是同一组用例：只用 React 一端、带 @edge 的', () => {
    const { targets } = readProject('apps/fullstack-e2e');
    assert.equal(targets['e2e-edge'].options.command, [targets.e2e.options.command, ...node.forward].join(' '));
    assert.equal(targets['e2e-edge'].options.env.ADMIN_E2E_COMMANDS, 'edge');
    assert.equal(targets.e2e.options.env.ADMIN_E2E_COMMANDS, undefined, '不写就是 Node 命令入口');
    assert.ok(nxArguments(node).includes('rx-admin-template-fullstack-e2e:e2e'));
    assert.ok(nxArguments(edge).includes('rx-admin-template-fullstack-e2e:e2e-edge'));
  });

  it('要 Docker 的集成用例一个项目一个项目地跑，模板里有这个目标的都在内', () => {
    assert.ok(nxArguments(integration).includes('run-many'));
    assert.ok(nxArguments(integration).includes('--parallel=1'));
    for (const directory of ['packages/orders', 'packages/shop-server'])
      assert.ok(Object.hasOwn(readProject(directory).targets, 'test-integration'), directory);
  });

  it('算任务图的参数写在 `--` 之前：之后的原样交给 Playwright', () => {
    const args = nxArguments(node, '/tmp/tasks.json');
    assert.ok(args.indexOf('--graph=/tmp/tasks.json') < args.indexOf('--'), args.join(' '));
    assert.deepEqual(args.slice(args.indexOf('--') + 1), ['--project=react', '--grep=@edge']);
    assert.ok(!nxArguments(checks, '/tmp/tasks.json').includes('--'));
  });
});

describe('依次跑', () => {
  /** 记下跑了哪几批；`failing` 里的报一处问题。 */
  const recorder = failing => {
    const ran = [];
    const runStage = async stage => {
      ran.push(stage);
      return failing.includes(stage) ? [`${stage.title}红了`] : [];
    };
    return { ran, runStage };
  };

  it('检查通过之后才跑要 Docker 的，一批接一批', async () => {
    const { ran, runStage } = recorder([]);
    assert.deepEqual(await runStages(true, runStage), { problems: [], unrun: [] });
    assert.deepEqual(ran, [checks, ...dockerStages]);
  });

  it('检查没有通过时，要 Docker 的不跑，并且说得出没跑', async () => {
    const { ran, runStage } = recorder([checks]);
    const { problems, unrun } = await runStages(true, runStage);
    assert.equal(problems.length, 1);
    assert.deepEqual(unrun, dockerStages);
    assert.deepEqual(ran, [checks]);
  });

  it('要 Docker 的一批红了，其余的照跑：它们互不依赖，一次就看全', async () => {
    const { ran, runStage } = recorder([integration, node]);
    const { problems, unrun } = await runStages(true, runStage);
    assert.equal(problems.length, 2);
    assert.deepEqual(unrun, []);
    assert.equal(ran.length, 4);
  });

  it('没有 Docker 的机器只跑检查，其余的都列为没跑', async () => {
    const { ran, runStage } = recorder([]);
    assert.deepEqual(await runStages(false, runStage), { problems: [], unrun: dockerStages });
    assert.deepEqual(ran, [checks]);
  });

  it('没跑的逐个目标列出来，前面已经跑过的前置构建不算', () => {
    const plans = new Map([
      [checks, ['shop:build', 'web:lint']],
      [integration, ['shop:build', 'shop:test-integration']],
      [node, ['shop:build', 'web:build-e2e', 'e2e:e2e']],
      [edge, ['web:build-e2e', 'e2e:e2e-edge']]
    ]);
    assert.deepEqual(unrunTasks(dockerStages, plans), [
      { title: integration.title, tasks: ['shop:test-integration'] },
      { title: node.title, tasks: ['web:build-e2e', 'e2e:e2e'] },
      { title: edge.title, tasks: ['web:build-e2e', 'e2e:e2e-edge'] }
    ]);
  });
});

describe('在装好的那一份上跑', () => {
  /** 装好的协作包：和 pnpm 一样，`node_modules/@aiao/` 下是指到存放目录的链接。 */
  const withCopy = async use => {
    const copy = await realpath(await mkdtemp(path.join(os.tmpdir(), 'standalone-stages-')));
    const installed = path.join(copy, 'node_modules/.pnpm/a/node_modules/@aiao/rx-collaboration');
    try {
      await mkdir(path.join(installed, 'docker'), { recursive: true });
      await writeFile(path.join(installed, 'docker/up.sh'), '');
      // 装好是很早以前的事：有的文件系统时间戳隔几毫秒才走一格，刚建好就写看不出变化
      await utimes(path.join(installed, 'docker'), new Date(0), new Date(0));
      await mkdir(path.join(copy, 'node_modules/@aiao'));
      await symlink(installed, path.join(copy, 'node_modules/@aiao/rx-collaboration'));
      await use({ copy, installed });
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  };

  it('两种命令入口的用例结果分开放：后一遍开跑时会清掉自己的输出目录', () => {
    const outputOf = stage => {
      const calls = [];
      const run = (command, args, options) => calls.push({ command, args, ...options }) > 0;
      assert.deepEqual(runTasks(stage, { copy: '/copy', env: { HOME: '/home/a' }, results: '/results', run }), []);
      const [{ command, args, cwd, env }] = calls;
      assert.deepEqual([command, cwd, env.HOME], ['pnpm', '/copy', '/home/a']);
      assert.deepEqual(args, nxArguments(stage));
      return env.ADMIN_E2E_OUTPUT_DIR;
    };
    assert.equal(outputOf(node), '/results/node');
    assert.equal(outputOf(edge), '/results/edge');
  });

  it('没有通过时说出是哪一批', () => {
    const problems = runTasks(edge, { copy: '/copy', env: {}, results: '/results', run: () => false });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /Edge/);
  });

  /** 在装好的那一份上跑一批都通过的用例，返回报出来的问题；`work` 是跑的时候对协作包的 `docker/` 做的事。 */
  const problemsAfter = ({ copy, installed }, work) => {
    const run = () => {
      work(path.join(installed, 'docker/.supabase-ci-state.admin-e2e-1.env'));
      return true;
    };
    return runOnInstalled(node, { copy, env: {}, results: '/results', run });
  };

  it('没有往装好的协作包里写东西，不报', () =>
    withCopy(async context => assert.deepEqual(await problemsAfter(context, () => undefined), [])));

  it('栈的状态文件写进装好的协作包，删栈时又删掉了，报出是哪个目录，哪怕用例都通过', () =>
    withCopy(async context => {
      const problems = await problemsAfter(context, state => {
        writeFileSync(state, '');
        rmSync(state);
      });
      assert.equal(problems.length, 1);
      assert.match(problems[0], /Node.*协作包.*：docker\/（.*删掉了）$/);
    }));

  it('栈的状态文件留在装好的协作包里，报出是哪个文件', () =>
    withCopy(async context => {
      const problems = await problemsAfter(context, state => writeFileSync(state, ''));
      assert.equal(problems.length, 1);
      assert.match(problems[0], /Node.*协作包.*：docker\/\.supabase-ci-state\.admin-e2e-1\.env$/);
    }));
});
