import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { retiredTermsEn, retiredTermsZh, wordingHits } from './glossary.js';
import { collaborationEnglish, collaborationEnMessages, collaborationZhMessages } from './messages.js';
import { retiredTermExemptions } from './retired-term-exemptions.js';

const sourceRoot = fileURLToPath(new URL('.', import.meta.url));
const han = /\p{Script=Han}/u;
const placeholders = (text: string) => [...text.matchAll(/\{v\d+\}/g)].map(match => match[0]).sort();

/**
 * 含汉字的带插值模板字符串无法成为词条键，默认一律拦下。
 * 仅允许不会经 HTTP 返回给浏览器的启动期运维报错；每条都必须写明理由，且只对指定文件的原文生效。
 */
const interpolatedAllowlist: readonly { file: string; source: string; reason: string }[] = [
  {
    file: 'server/runtime.ts',
    source: '`缺少环境变量 ${name}`',
    reason:
      '命令入口（Node 进程或 Edge Function）启动时缺少环境变量的运维报错，只写入进程或函数日志，不进入任何 HTTP 响应'
  },
  {
    file: 'server/bootstrap.ts',
    source: '`缺少环境变量 ${name}`',
    reason: '初始化命令行缺少环境变量的运维报错，只写入终端，不进入任何 HTTP 响应'
  }
];

const isText = (node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
const isTx = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'tx';

/**
 * 返回该文件里违反词条约定的位置，格式为「文件:行 说明」：
 * 含汉字的字面量必须是目录的键；带插值的汉字模板无法作键；
 * tx 的占位符取值不会再被翻译，其中直接出现的汉字字面量必须先包一层 tx。
 */
function findProblems(file: string, source: string, catalog: Record<string, string>): string[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const problems: string[] = [];
  const report = (node: ts.Node, message: string) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    problems.push(`${file}:${line} ${message}`);
  };
  const untranslatedValues = (node: ts.Node): void => {
    if (isTx(node)) return;
    if (isText(node) && han.test(node.text))
      report(node, `占位符取值里的汉字字面量没有先经 tx 翻译：${JSON.stringify(node.text)}`);
    ts.forEachChild(node, untranslatedValues);
  };
  const visit = (node: ts.Node): void => {
    if (isText(node) && han.test(node.text)) {
      if (!Object.hasOwn(catalog, node.text)) report(node, `缺少英文词条：${JSON.stringify(node.text)}`);
    } else if (ts.isTemplateExpression(node)) {
      const text = [node.head.text, ...node.templateSpans.map(span => span.literal.text)].join('');
      const code = node.getText(sourceFile);
      const allowed = interpolatedAllowlist.some(item => item.file === file && item.source === code);
      if (han.test(text) && !allowed) report(node, `带插值的汉字模板字符串无法作词条键：${code}`);
    } else if (isTx(node) && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
      ts.forEachChild(node.arguments[1], untranslatedValues);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return problems;
}

/** 扫描 src 下所有非测试源文件（`*.spec.ts` 与测试支撑文件 `*.testing.ts` 都不是界面源码）；英文目录、术语表与豁免清单、类型声明不在其内。 */
function scanSources(catalog: Record<string, string>): string[] {
  return (
    readdirSync(sourceRoot, { recursive: true, encoding: 'utf8' })
      .map(path => path.replaceAll('\\', '/'))
      .filter(
        path =>
          path.endsWith('.ts') && !path.endsWith('.d.ts') && !path.endsWith('.spec.ts') && !path.endsWith('.testing.ts')
      )
      // 目录本身、术语表与它的豁免清单是数据，不是界面文案
      .filter(path => !['messages.ts', 'glossary.ts', 'retired-term-exemptions.ts'].includes(path))
      .sort()
      .flatMap(path => findProblems(path, readFileSync(`${sourceRoot}${path}`, 'utf8'), catalog))
  );
}

describe('协作界面词条门禁', () => {
  it('源码里每个含汉字的字符串字面量都是英文目录的键，带插值的汉字模板必须在白名单内', () => {
    expect(scanSources(collaborationEnglish)).toEqual([]);
  });

  it('从目录里删掉任何一个仍在使用的键，门禁都会变红', () => {
    const incomplete = Object.fromEntries(
      Object.entries(collaborationEnglish).filter(([key]) => key !== '评论不能为空')
    );
    expect(scanSources(incomplete)).toContainEqual(expect.stringContaining('缺少英文词条："评论不能为空"'));
  });

  it('白名单里的模板只对指定文件生效，且每条都写明了理由', () => {
    expect(interpolatedAllowlist.every(item => item.reason.length > 0)).toBe(true);
    const code = 'export const message = `缺少环境变量 ${name}`;';
    expect(findProblems('server/runtime.ts', code, {})).toEqual([]);
    expect(findProblems('client/mount.ts', code, {})).toEqual([expect.stringContaining('client/mount.ts:1')]);
  });

  it('逐类识别字面量：普通字符串、无插值模板、带插值模板；注释与非汉字内容不参与', () => {
    const source = [
      '/** 中文注释不是词条 */',
      "const covered = '已有词条';",
      "const missing = '没有词条';",
      'const plain = `无插值模板`;',
      'const interpolated = `共 ${count} 条`;',
      'const english = `total ${count}`;',
      "// 行注释：'不是字符串'",
      "const unrelated = 'ascii，：（）～';"
    ].join('\n');
    expect(findProblems('sample.ts', source, { 已有词条: 'Covered' })).toEqual([
      'sample.ts:3 缺少英文词条："没有词条"',
      'sample.ts:4 缺少英文词条："无插值模板"',
      'sample.ts:5 带插值的汉字模板字符串无法作词条键：`共 ${count} 条`'
    ]);
  });

  it('tx 的占位符取值里直接写汉字字面量会漏翻译：必须先经 tx；数据与非汉字取值不受影响', () => {
    const catalog = { '共 {v0} 项': 'Total {v0}', 暂无: 'None', 空: 'Empty' };
    const source = [
      "tx('共 {v0} 项', { v0: tx('暂无') });",
      "tx('共 {v0} 项', { v0: count });",
      "tx('共 {v0} 项', { v0: list.join('、') });",
      "tx('共 {v0} 项', { v0: head ?? '空' });",
      "tx('共 {v0} 项', { v0: names.join(', ') || '暂无' });",
      "other('共 {v0} 项', { v0: '暂无' });"
    ].join('\n');
    expect(findProblems('sample.ts', source, catalog)).toEqual([
      'sample.ts:4 占位符取值里的汉字字面量没有先经 tx 翻译："空"',
      'sample.ts:5 占位符取值里的汉字字面量没有先经 tx 翻译："暂无"'
    ]);
  });
});

describe('英文目录一致性', () => {
  it('中英文消息表键集一致，占位符在键与英文值里完全对应', () => {
    expect(Object.keys(collaborationEnMessages)).toEqual(Object.keys(collaborationZhMessages));
    const mismatched = Object.entries(collaborationEnglish)
      .filter(([zh, en]) => !en.trim() || placeholders(zh).join() !== placeholders(en).join())
      .map(([zh]) => zh);
    expect(mismatched).toEqual([]);
  });
});

/** 目录里含停用说法的词条（中文键或英文值），不看豁免。 */
function retiredEntries(catalog: Record<string, string>): string[] {
  return Object.entries(catalog)
    .filter(([zh, en]) => retiredTermsZh(zh).length > 0 || retiredTermsEn(en).length > 0)
    .map(([zh]) => zh);
}

/**
 * 读词条目录源码，把每条词条定位到「文件:行」（ADMIN-US-228 AC#2：门禁失败时指出文件与词条）。
 *
 * @param source - `messages.ts` 的源码
 * @returns 目录对象里每条词条的中文键、英文值与所在行
 */
function catalogEntries(source: string): { key: string; value: string; line: number }[] {
  const sourceFile = ts.createSourceFile('messages.ts', source, ts.ScriptTarget.Latest, true);
  const entries: { key: string; value: string; line: number }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && (ts.isStringLiteral(node.name) || ts.isIdentifier(node.name)))
      entries.push({
        key: node.name.text,
        value: ts.isStringLiteral(node.initializer) ? node.initializer.text : '',
        line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
      });
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return entries;
}

/**
 * 词条目录的用词报告：每条含停用说法（豁免清单之外）或违反 {@link wordingHits} 两条约定的词条一行，格式为
 * 「messages.ts:行 词条「键」：原因」。
 *
 * @param source - `messages.ts` 的源码
 */
function wordingReport(source: string): string[] {
  return catalogEntries(source).flatMap(({ key, value, line }) => {
    const where = `messages.ts:${line} 词条「${key}」`;
    const retired = Object.hasOwn(retiredTermExemptions, key) ? [] : [...retiredTermsZh(key), ...retiredTermsEn(value)];
    return [
      ...retired.map(hit => `${where}：含停用说法「${hit.retired}」`),
      ...wordingHits([key]).map(hit => `${where}：违反用词约定 ${hit.rule}`)
    ];
  });
}

const catalogSource = readFileSync(`${sourceRoot}messages.ts`, 'utf8');

describe('停用词门禁（ADMIN-US-228）', () => {
  it('门禁报告逐条写明文件、行与词条：词条目录通过；加回含停用说法或另一种写法的词条即指出它在 messages.ts 的哪一行（AC#2）', () => {
    expect(wordingReport(catalogSource)).toEqual([]);
    const anchor = "  'JSON 格式错误': 'Invalid JSON',\n";
    const at = catalogSource.slice(0, catalogSource.indexOf(anchor)).split('\n').length + 1;
    const tainted = catalogSource.replace(
      anchor,
      `${anchor}  新建任务并同步: 'Create a task and sync',\n  '这些修改仅在此设备': 'These changes are only on this device',\n`
    );
    expect(wordingReport(tainted)).toEqual([
      `messages.ts:${at} 词条「新建任务并同步」：含停用说法「任务」`,
      `messages.ts:${at} 词条「新建任务并同步」：含停用说法「同步」`,
      `messages.ts:${at} 词条「新建任务并同步」：含停用说法「task」`,
      `messages.ts:${at} 词条「新建任务并同步」：含停用说法「sync」`,
      `messages.ts:${at + 1} 词条「这些修改仅在此设备」：违反用词约定 device-only-not-branch`
    ]);
  });

  it('目录里的词条都不含停用说法，豁免清单里登记的除外', () => {
    const offenders = retiredEntries(collaborationEnglish).filter(key => !Object.hasOwn(retiredTermExemptions, key));
    expect(offenders).toEqual([]);
  });

  it('豁免清单不留陈旧行：每条都还在目录里、仍含停用说法，并写明由哪条故事替换', () => {
    const violating = new Set(retiredEntries(collaborationEnglish));
    const stale = Object.keys(retiredTermExemptions).filter(key => !violating.has(key));
    expect(stale).toEqual([]);
    expect(Object.values(retiredTermExemptions).every(reason => /ADMIN-US-\d{3}/.test(reason))).toBe(true);
  });

  it('向目录加回一条含停用说法的词条，门禁变红', () => {
    const tainted = { ...collaborationEnglish, 新建任务并同步: 'Create a task and sync' };
    const offenders = retiredEntries(tainted).filter(key => !Object.hasOwn(retiredTermExemptions, key));
    expect(offenders).toEqual(['新建任务并同步']);
  });
});
