/**
 * scripts/ci/publish-workflow.spec.mjs
 *
 * 发布流水线的权限边界：谁拿得到 npm 凭据、什么时候会真的发布。改坏了平时看不出来，要到发版那天才暴露。
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { extractJob, extractSteps } from '../audit/release-desktop-gate.mjs';
import { findUnpinnedUses } from '../audit/workflow-action-pins.mjs';
import { PUBLISH_WORKFLOW } from '../npm-trust.mjs';
import { PUBLISH_ENVIRONMENT } from '../release-check.mjs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const lines = read(`.github/workflows/${PUBLISH_WORKFLOW}`).split('\n');
/** 去掉注释，只看生效的内容。 */
const effective = body =>
  body
    .map(line => line.replace(/(^|\s)#.*$/, ''))
    .filter(line => line.trim() !== '')
    .join('\n');
const jobsStart = lines.indexOf('jobs:');
const header = effective(lines.slice(0, jobsStart));
const jobNames = lines
  .slice(jobsStart)
  .map(line => /^ {2}([\w-]+):\s*$/.exec(line)?.[1])
  .filter(Boolean);
const jobLines = name => extractJob(lines.slice(jobsStart), name);
const job = name => effective(jobLines(name));
const jobsWith = pattern => jobNames.filter(name => pattern.test(job(name)));

test('只能手动运行，默认演练；正在进行的发布不会被取消', () => {
  assert.deepEqual(jobNames, ['check', 'verify', 'pack', 'publish']);
  assert.match(header, /^on:\n {2}workflow_dispatch:\n {4}inputs:\n {6}dry-run:\n[\s\S]*? {8}default: true$/m);
  assert.doesNotMatch(header, /^ {2}(push|pull_request|schedule|release|workflow_call|workflow_run):/m);
  assert.match(header, /cancel-in-progress: false/);
});

test('第一步就拦下不在 v* 标签上的运行，并说明怎么运行', () => {
  const [first] = extractSteps(jobLines('check'));
  const guard = first.join('\n');
  assert.match(guard, /"\$GITHUB_REF" != refs\/tags\/v\*/);
  assert.match(guard, /gh workflow run publish\.yml --ref v<版本>/);
  assert.match(guard, /exit 1/);
});

test('其余任务都等 check 通过；发布还要等全量校验与打包，且不是演练', () => {
  assert.match(job('verify'), /needs: check$/m);
  assert.match(job('pack'), /needs: check$/m);
  assert.match(job('publish'), /needs: \[check, verify, pack\]$/m);
  assert.match(job('publish'), /if: \$\{\{ !inputs\.dry-run && github\.repository == 'aiao-io\/aiao' \}\}/);
});

test('发布之前核对标签、使用方检查与环境规则；只有演练时后两项不拦', () => {
  const steps = extractSteps(jobLines('check')).map(effective);
  const step = name => steps.find(text => text.includes(`release-check.mjs ${name}`));
  assert.doesNotMatch(step('tag'), /continue-on-error/);
  for (const name of ['downstream', 'environment']) {
    assert.match(step(name), /continue-on-error: \$\{\{ inputs\.dry-run \}\}/);
  }
});

test('npm 凭据只有 publish 换得到：只有它进入登记的环境', () => {
  assert.deepEqual(jobsWith(/^\s*environment:/m), ['publish']);
  assert.match(job('publish'), new RegExp(`environment: ${PUBLISH_ENVIRONMENT}$`, 'm'));
  // verify 的 id-token 是给 ci-template 里 Codecov 的上限，那里没有任何任务进入环境
  assert.deepEqual(jobsWith(/id-token/), ['verify', 'publish']);
  assert.match(job('verify'), /uses: \.\/\.github\/workflows\/ci-template\.yml/);
  assert.doesNotMatch(effective(read('.github/workflows/ci-template.yml').split('\n')), /^\s*environment:/m);
  assert.match(header, /^permissions:\n {2}contents: read$/m);
  assert.doesNotMatch(header, /id-token/);
});

test('publish 只有两项权限，没有 secrets', () => {
  assert.match(job('publish'), / {4}permissions:\n {6}contents: read\n {6}id-token: write\n {4}steps:/);
  assert.deepEqual(jobsWith(/secrets\./), ['verify']);
});

test('publish 不安装依赖、不构建、不恢复缓存，只跑发布脚本', () => {
  const steps = extractSteps(jobLines('publish')).map(effective);
  const runs = steps.flatMap(text => /run: (.*)/.exec(text)?.[1] ?? []);
  assert.deepEqual(runs, [
    'node scripts/publish-tarballs.mjs --dir="$RUNNER_TEMP/release" --manifest-sha256="$MANIFEST_SHA256"'
  ]);
  const actions = steps.flatMap(text => /uses: ([\w./-]+)@/.exec(text)?.[1] ?? []);
  assert.deepEqual(actions, ['actions/checkout', 'actions/setup-node', 'actions/download-artifact']);
  assert.match(job('publish'), /package-manager-cache: false/);
  assert.match(job('publish'), /MANIFEST_SHA256: \$\{\{ needs\.pack\.outputs\.manifest-sha256 \}\}/);
});

test('pack 不恢复 Nx 缓存，不用产物里的旧文件；上传前先核对线上', () => {
  assert.doesNotMatch(job('pack'), /nx-cache|download-artifact/);
  const steps = extractSteps(jobLines('pack')).map(effective);
  const position = text => steps.findIndex(step => step.includes(text));
  assert.ok(position('release-pack.mjs') < position('publish-tarballs.mjs'));
  assert.ok(position('publish-tarballs.mjs') < position('actions/upload-artifact@'));
  assert.match(steps[position('publish-tarballs.mjs')], /--dry-run$/m);
});

test('只用 GitHub 托管的 runner；第三方 action 钉 commit SHA；表达式不直接拼进脚本', () => {
  for (const name of ['check', 'pack', 'publish']) assert.match(job(name), /runs-on: ubuntu-latest$/m);
  assert.deepEqual(findUnpinnedUses(PUBLISH_WORKFLOW, lines), []);
  const scripts = jobNames
    .filter(name => name !== 'verify')
    .flatMap(name => extractSteps(jobLines(name)))
    .map(step => step.join('\n').split(/^\s*run: /m)[1])
    .filter(Boolean);
  for (const script of scripts) assert.doesNotMatch(script, /\$\{\{/);
});
