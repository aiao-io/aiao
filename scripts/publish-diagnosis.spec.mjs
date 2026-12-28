/**
 * scripts/publish-diagnosis.spec.mjs
 *
 * 报错样本取自 pnpm 12.16 对模拟 registry 的真实输出（含它按 80 列折行加的 `│`）。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explainPublishFailure } from './publish-diagnosis.mjs';

const failed = detail =>
  `Error: ERR_PNPM_FAILED_TO_PUBLISH\n\n  × Failed to publish package @aiao/rx@0.0.1 ${detail}\n\n`;
const explain = (stderr, queryLogin = () => assert.fail('不应查询登录状态')) =>
  explainPublishFailure({ stderr, queryLogin });

test('版本已存在：不算失败，折行的报错也认得出', () => {
  const npm = failed(
    '(status 403 Forbidden):\n  │ {"error":"You cannot publish over the previously published versions:\n  │ 0.0.1."}'
  );
  const verdaccio = failed('(status 409 Conflict): {"error":"this package\n  │ is already present"}');
  assert.equal(explain(npm).alreadyPublished, true);
  assert.equal(explain(verdaccio).alreadyPublished, true);
});

test('404 且登录失效：指出是登录问题，不是包不存在', () => {
  const result = explain(failed('(status 404 Not Found):\n  │ {"error":"Not found"}'), () => {
    throw new Error('401 Unauthorized');
  });
  assert.equal(result.alreadyPublished, false);
  assert.match(result.reason, /登录/);
  assert.match(result.reason, /404/);
  assert.match(result.next, /npm login/);
});

test('404 但登录有效：指出账号没有发布权限', () => {
  const result = explain(failed('(status 404 Not Found): {"error":"Not found"}'), () => 'someone');
  assert.match(result.reason, /someone.*权限/);
});

test('404 来自不查登录的 registry：不归因到 npm 登录', () => {
  const result = explain(failed('(status 404 Not Found): {"error":"Not found"}'), () => undefined);
  assert.match(result.reason, /registry 拒绝/);
});

for (const [name, stderr, reason] of [
  ['需要 2FA 但不是交互终端', 'Error: ERR_PNPM_OTP_NON_INTERACTIVE\n\n  × The registry requires', /2FA.*交互终端/],
  ['网页 2FA 超时', 'Error: ERR_PNPM_WEBAUTH_TIMEOUT\n\n  × Web-based', /2FA.*时限/],
  ['没有权限', failed('(status 403 Forbidden): {"error":"You do not have permission"}'), /权限/],
  ['上一个版本还在处理', failed('(status 409 Conflict): {"error":"Failed to save packument."}'), /还在处理/],
  ['包体积超限', failed('(status 413 Payload Too\n  │ Large): {"error":"request entity too large"}'), /体积/],
  ['registry 服务异常', failed('(status 503 Service\n  │ Unavailable): {}'), /服务异常/],
  ['连不上 registry', 'Error:   × the publish request failed: error sending request for url (http://\n', /连不上/]
]) {
  test(`原因分类：${name}`, () => {
    const result = explain(stderr);
    assert.match(result.reason, reason);
    assert.ok(result.next);
    assert.equal(result.alreadyPublished, false);
  });
}

test('认不出的报错：直说没识别出来，不猜', () => {
  assert.match(explain('Error: something new').reason, /没有识别/);
});
