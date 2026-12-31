import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { documentProblems } from '../src/source-checks.testing.js';

/** 协作包的目录。 */
const packageRoot = fileURLToPath(new URL('../', import.meta.url));

/**
 * 文档核对的范围（ADMIN-US-228）：协作包自己的 README；应用的文档由应用拿同一个函数核对。协作契约（docs/contract.md）不在内：
 * 它的词汇表要列出停用说法，条文也照原文用「事务提交」「日志同步」。
 */
const documents = ['README.md'] as const;

const read = (path: string) => readFileSync(`${packageRoot}${path}`, 'utf8');

describe('文档的用词（ADMIN-US-228 AC#4）', () => {
  it.each(documents)('%s 的正文不含停用说法（反引号里的代码标识、围栏代码块与 HTML 标签不算）', path => {
    expect(documentProblems(path, read(path))).toEqual([]);
  });
});

describe('核对器本身', () => {
  it('正文里的停用说法报出文件与行号；代码块、行内代码、HTML 标签与链接地址里的不报，允许的固定搭配不报', () => {
    const fixture = [
      '# 团队分支与命名空间',
      '',
      '在 `tasks` 表里记下 `TaskView` 与 `candidateId`，链接见[说明](plans/团队任务.md)。',
      '```ts',
      'const 任务 = 1;',
      '```',
      '  ~~~',
      '  同步',
      '  ~~~',
      '<span title="草稿">修改</span>',
      '点「同步」把草稿交给共享数据。',
      '``含 ` 的 PR`` 与未闭合的 ` 提交'
    ].join('\n');
    expect(documentProblems('fixture.md', fixture)).toEqual([
      'fixture.md:11 「共享数据」「草稿」「同步」 点「同步」把草稿交给共享数据。',
      'fixture.md:12 「提交」 与未闭合的 ` 提交'
    ]);
  });
});
