import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const workflowsDir = new URL('../../.github/workflows/', import.meta.url);
const workflows = readdirSync(workflowsDir)
  .filter(name => /\.ya?ml$/.test(name))
  .map(name => ({ name, source: readFileSync(new URL(name, workflowsDir), 'utf8') }));
const rootPackage = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

// wrangler-action 发现已装版本与 wranglerVersion 不符时会执行 `pnpm add wrangler@<版本>`，在工作区根上必然
// ERR_PNPM_ADDING_TO_ROOT。#274 把 wrangler 升到 4.173.1 而 workflow 仍钉 4.168.0，网站发布从此全红。
test('wrangler-action 直接用工作区装好的 wrangler，不在 workflow 里另钉版本', () => {
  const deployers = workflows.filter(({ source }) => source.includes('cloudflare/wrangler-action@'));
  assert.ok(deployers.length > 0, '没有找到使用 wrangler-action 的 workflow');
  for (const { name, source } of deployers) assert.doesNotMatch(source, /wranglerVersion:/, name);
  assert.ok(rootPackage.devDependencies?.wrangler, 'wrangler 必须是根 devDependency，action 才能直接使用');
});

// 公开仓库默认拒绝启动 pull_request_target 触发的 run（startup_failure），预览清理因此从未执行过。
test('workflow 不使用公开仓库默认禁用的 pull_request_target', () => {
  for (const { name, source } of workflows) assert.doesNotMatch(source, /^\s*pull_request_target:/m, name);
});
