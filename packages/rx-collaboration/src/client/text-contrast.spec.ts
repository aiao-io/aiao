import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastProblems } from '../source-checks.testing.js';

describe('文字的对比度：语气与主色只体现在图标、边框与底色上，文字保持正文颜色', () => {
  it('客户端源码里写文字的地方不用语气色、不用主色、不用比 70% 更淡的正文色', () => {
    const files = readdirSync(import.meta.dirname).filter(name => /(?<!\.spec|\.testing)\.ts$/.test(name));
    expect(files.length).toBeGreaterThan(50);
    const problems = files.flatMap(name =>
      contrastProblems(name, readFileSync(join(import.meta.dirname, name), 'utf8'))
    );
    expect(problems.join('\n')).toBe('');
  });
});
