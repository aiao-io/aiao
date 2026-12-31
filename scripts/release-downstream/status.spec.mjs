import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGitHub } from './github.mjs';
import { assertDownstreamPassed, DOWNSTREAM_CONTEXT, downstreamDescription, reportDownstream } from './status.mjs';

const COMMIT = 'a'.repeat(40);
const target = { repository: 'acme/platform', commit: COMMIT, version: '0.1.0' };
const passed = { context: DOWNSTREAM_CONTEXT, state: 'success', description: downstreamDescription('0.1.0', true) };

/** 替身 `gh`：照给定的状态列表作答。 */
const verify = statuses =>
  assertDownstreamPassed({
    ...target,
    github: createGitHub({
      organization: 'acme',
      run: async (command, args) => {
        assert.equal(command, 'gh');
        assert.equal(args.at(-1), `repos/acme/platform/commits/${COMMIT}/status?per_page=100`);
        return {
          status: 0,
          stdout: JSON.stringify([{ state: 'pending', total_count: statuses.length, statuses }]),
          stderr: ''
        };
      }
    })
  });

const report = async (result, isPassed = true) => {
  const calls = [];
  await reportDownstream({
    ...target,
    passed: isPassed,
    sleep: async () => undefined,
    run: async (command, args) => {
      calls.push([command, ...args]);
      return { status: 0, stdout: '', stderr: '', ...result };
    }
  });
  return calls;
};

test('写状态：名字、结论与版本都在，描述里没有别的', async () => {
  const [call, ...others] = await report();
  assert.deepEqual(others, []);
  assert.deepEqual(call, [
    'gh',
    'api',
    '--method',
    'POST',
    '-f',
    'state=success',
    '-f',
    'context=release / downstream',
    '-f',
    'description=0.1.0 使用方检查通过',
    `repos/acme/platform/statuses/${COMMIT}`
  ]);
});

test('没通过也写：盖掉同一个提交上早先的「通过」', async () => {
  const [call] = await report({}, false);
  assert.ok(call.includes('state=failure'));
  assert.ok(call.includes('description=0.1.0 使用方检查没通过'));
});

test('提交还没推上去、没有写权限：说明原因，不重试', async () => {
  await assert.rejects(
    report({ status: 1, stderr: `gh: No commit found for SHA: ${COMMIT} (HTTP 422)` }),
    /先把它推上去/
  );
  await assert.rejects(report({ status: 1, stderr: 'gh: Not Found (HTTP 404)' }), /写不了提交状态：.*404/);
});

test('核对：状态是 success 且版本一致才放行', async () => {
  await verify([{ context: 'other', state: 'failure', description: '' }, passed]);
});

test('核对：没有状态、没通过、是别的版本，都停下并写明在本机跑哪条命令', async () => {
  const cases = [
    [],
    [{ ...passed, state: 'failure', description: downstreamDescription('0.1.0', false) }],
    [{ ...passed, state: 'pending' }],
    [{ ...passed, description: downstreamDescription('0.1.0-rc.1', true) }]
  ];
  for (const statuses of cases) {
    await assert.rejects(verify(statuses), /release-downstream-gate\.mjs --report/);
  }
});
