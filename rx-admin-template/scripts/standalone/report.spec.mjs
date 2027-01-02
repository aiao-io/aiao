import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeResult } from './report.mjs';

const registered = '- serve。启动用的，不是检查';
const unrun = [
  { title: '真 PostgreSQL 上的集成用例', tasks: ['orders:test-integration', 'shop-server:test-integration'] },
  { title: '全栈冒烟，Edge 命令入口', tasks: ['e2e:e2e-edge'] }
];

describe('结论', () => {
  it('全部跑了也都通过，才说通过；登记为不跑的照样列出来', () => {
    const text = describeResult({ problems: [], unrun: [], registered });
    assert.match(text, /^✅ .*通过/);
    assert.ok(text.includes(registered));
    assert.doesNotMatch(text, /这次没有跑/);
  });

  it('有没跑的就不说通过，逐个目标列出来', () => {
    const text = describeResult({ problems: [], unrun, registered });
    assert.match(text, /^⚠️ /);
    assert.doesNotMatch(text, /✅|全部通过/);
    assert.match(text, /## 这次没有跑的/);
    for (const part of ['真 PostgreSQL 上的集成用例', 'shop-server:test-integration', 'e2e:e2e-edge'])
      assert.ok(text.includes(part), part);
  });

  it('有问题时列出问题，连同因此没跑的', () => {
    const text = describeResult({ problems: ['a 红了', 'b 红了'], unrun, registered });
    assert.match(text, /^❌ .*2 处问题：\n\n- a 红了\n- b 红了\n/);
    assert.match(text, /## 这次没有跑的/);
  });

  it('装都没装上时还没有算出任务，只写是哪几批', () => {
    const text = describeResult({
      problems: ['安装失败'],
      unrun: [{ title: '不要 Docker 的检查', tasks: [] }],
      registered
    });
    assert.match(text, /^- 不要 Docker 的检查$/m);
  });
});
