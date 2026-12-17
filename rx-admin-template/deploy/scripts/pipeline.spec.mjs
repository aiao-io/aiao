import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  deployFailPoints,
  InjectedFailure,
  parseDrills,
  parseFailPoint,
  parseFailStep,
  runPipeline
} from './lib/pipeline.mjs';

/**
 * 发布流水线的执行器（ADMIN-US-217 AC#2）：任一步失败即停止，后面的步骤一个都不执行；已生效步骤登记的补偿按相反顺序执行。
 * 失败注入与真实失败走同一条路径。
 */
const quiet = () => undefined;
function recorder() {
  const calls = [];
  const step = (n, name, work = async () => undefined) => ({
    n,
    name,
    run: async context => {
      calls.push(`run:${name}`);
      await work(context);
      await context.checkpoint();
    }
  });
  return { calls, step };
}

describe('发布流水线执行器', () => {
  it('全部成功时按顺序执行每一步，不执行任何补偿', async () => {
    const { calls, step } = recorder();
    const result = await runPipeline(
      [
        step(1, 'migrate'),
        step(2, 'deploy', async context => context.onRollback('restore', async () => void calls.push('undo')))
      ],
      { log: quiet }
    );
    assert.equal(result.ok, true);
    assert.equal(result.failed, null);
    assert.deepEqual(calls, ['run:migrate', 'run:deploy']);
    assert.deepEqual(
      result.steps.map(item => item.status),
      ['ok', 'ok']
    );
    assert.deepEqual(result.compensations, []);
  });
  it('第 N 步失败即停止：之后的步骤标为跳过，已登记的补偿按相反顺序执行', async () => {
    const { calls, step } = recorder();
    const result = await runPipeline(
      [
        step(1, 'a', async context => context.onRollback('undo-a', async () => void calls.push('undo:a'))),
        step(2, 'b', async context => context.onRollback('undo-b', async () => void calls.push('undo:b'))),
        step(3, 'c', async () => {
          throw new Error('build failed\nstack line');
        }),
        step(4, 'd')
      ],
      { log: quiet }
    );
    assert.equal(result.ok, false);
    assert.deepEqual(result.failed, { n: 3, name: 'c', error: 'build failed', injected: false });
    assert.deepEqual(calls, ['run:a', 'run:b', 'run:c', 'undo:b', 'undo:a']);
    assert.deepEqual(
      result.steps.map(item => [item.n, item.status]),
      [
        [1, 'ok'],
        [2, 'ok'],
        [3, 'failed'],
        [4, 'skipped']
      ]
    );
    assert.deepEqual(result.compensations, [
      { name: 'undo-b', status: 'ok' },
      { name: 'undo-a', status: 'ok' }
    ]);
  });
  it('注入的失败在该步的注入点抛出：这一步的工作已做完，下一步不执行', async () => {
    for (const failStep of [1, 2, 3]) {
      const { calls, step } = recorder();
      const result = await runPipeline([step(1, 'a'), step(2, 'b'), step(3, 'c')], { failStep, log: quiet });
      assert.equal(result.ok, false);
      assert.equal(result.failed.n, failStep);
      assert.equal(result.failed.injected, true);
      assert.match(result.failed.error, new RegExp(`ADMIN_DEPLOY_FAIL_STEP=${failStep}`));
      assert.deepEqual(calls, ['run:a', 'run:b', 'run:c'].slice(0, failStep));
    }
  });
  it('补偿本身失败时记下来，其余补偿照常执行', async () => {
    const { calls, step } = recorder();
    const result = await runPipeline(
      [
        step(1, 'a', async context => context.onRollback('undo-a', async () => void calls.push('undo:a'))),
        step(2, 'b', async context =>
          context.onRollback('undo-b', async () => {
            throw new Error('docker down');
          })
        ),
        step(3, 'c')
      ],
      { failStep: 3, log: quiet }
    );
    assert.deepEqual(result.compensations, [
      { name: 'undo-b', status: 'failed', error: 'docker down' },
      { name: 'undo-a', status: 'ok' }
    ]);
    assert.ok(calls.includes('undo:a'));
  });
  it('没有经过注入点的步骤按失败处理：保证每一步都能被注入失败', async () => {
    const result = await runPipeline([{ n: 1, name: 'forgot', run: async () => undefined }], { log: quiet });
    assert.equal(result.ok, false);
    assert.match(result.failed.error, /没有经过失败注入点/);
  });
  it('失败注入的设置：未设为 null，越界或不是整数时报错', () => {
    assert.equal(parseFailStep(undefined, 8), null);
    assert.equal(parseFailStep('', 8), null);
    assert.equal(parseFailStep('8', 8), 8);
    for (const value of ['0', '9', '2.5', 'x']) assert.throws(() => parseFailStep(value, 8), /1～8/);
    assert.ok(new InjectedFailure(3) instanceof Error);
  });
});

describe('命名的失败注入点', () => {
  /** 一步里先经过主注入点（rename 之前）、做事、再经过 `switched`（rename 之后），像第 8 步那样。 */
  function switching(calls) {
    return {
      n: 2,
      name: 'switch',
      run: async context => {
        await context.checkpoint();
        calls.push('before');
        context.onRollback('restore', async () => void calls.push('restore'));
        calls.push('switch');
        await context.checkpoint('switched');
        calls.push('after');
      }
    };
  }
  it('指定注入点时只在那里失败：主注入点放行，之后的补偿照常执行', async () => {
    const calls = [];
    const result = await runPipeline([switching(calls)], { failStep: 2, failPoint: 'switched', log: quiet });
    assert.equal(result.ok, false);
    assert.equal(result.failed.injected, true);
    assert.match(result.failed.error, /ADMIN_DEPLOY_FAIL_STEP=2.*ADMIN_DEPLOY_FAIL_POINT=switched/);
    assert.deepEqual(calls, ['before', 'switch', 'restore']);
  });
  it('没指定注入点时仍在主注入点失败，命名的注入点不触发', async () => {
    const calls = [];
    const result = await runPipeline([switching(calls)], { failStep: 2, log: quiet });
    assert.equal(result.failed.injected, true);
    assert.doesNotMatch(result.failed.error, /ADMIN_DEPLOY_FAIL_POINT/);
    assert.deepEqual(calls, []);
    const unforced = [];
    assert.equal((await runPipeline([switching(unforced)], { log: quiet })).ok, true);
    assert.deepEqual(unforced, ['before', 'switch', 'after']);
  });
  it('指定的注入点这一步没有经过时按失败处理，不会悄悄发布成功', async () => {
    const result = await runPipeline(
      [
        {
          n: 2,
          name: 'plain',
          run: async context => {
            await context.checkpoint();
          }
        }
      ],
      { failStep: 2, failPoint: 'switched', log: quiet }
    );
    assert.equal(result.ok, false);
    assert.equal(result.failed.injected, false);
    assert.match(result.failed.error, /没有经过注入点 switched/);
  });
  it('注入点的设置：必须与步骤一起设置，且是那一步声明过的', () => {
    const points = { 8: ['switched'] };
    assert.equal(parseFailPoint(undefined, 8, points), null);
    assert.equal(parseFailPoint('', 8, points), null);
    assert.equal(parseFailPoint('switched', 8, points), 'switched');
    for (const [point, step] of [
      ['switched', null],
      ['switched', 7],
      ['elsewhere', 8]
    ])
      assert.throws(() => parseFailPoint(point, step, points), /ADMIN_DEPLOY_FAIL_POINT.*8:switched/);
  });
  it('演练清单：默认 1～8 步加上各步的注入点；--steps 可写 `步骤号` 或 `步骤号:注入点`，写错立即报错', () => {
    const steps = parseDrills(undefined, 8, deployFailPoints);
    assert.deepEqual(
      steps.map(item => item.step),
      [1, 2, 3, 4, 5, 6, 7, 8, 8]
    );
    assert.deepEqual(steps.at(-1), { step: 8, point: 'switched' });
    assert.ok(steps.slice(0, 8).every(item => item.point === null));
    assert.deepEqual(parseDrills('3,8:switched', 8, deployFailPoints), [
      { step: 3, point: null },
      { step: 8, point: 'switched' }
    ]);
    for (const value of ['', '9', '0', '3:switched', '8:nope', '8:switched:x', 'x', '3,'])
      assert.throws(() => parseDrills(value, 8, deployFailPoints), /--steps/);
  });
});
