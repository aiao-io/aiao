import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { disabledCase } from '../src/source-checks.testing.js';

const root = fileURLToPath(new URL('../../../apps/rx-collaboration-e2e/e2e/', import.meta.url));

describe('协作包自己的全栈用例', () => {
  it('没有被跳过、待修或只跑一条的用例声明', () => {
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(name => name.endsWith('.spec.ts'));
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter(name => disabledCase.test(readFileSync(`${root}${name}`, 'utf8')))).toEqual([]);
  });

  it('认得几种声明；用例里按条件跳过的不算', () => {
    for (const source of [
      "test.skip('甲', run)",
      'describe.skip(`乙`, run)',
      "test.fixme('丙', run)",
      "test.only('丁', run)"
    ])
      expect(disabledCase.test(source), source).toBe(true);
    expect(disabledCase.test("test.skip(!deployed, '只在已部署目标上跑')")).toBe(false);
  });
});
