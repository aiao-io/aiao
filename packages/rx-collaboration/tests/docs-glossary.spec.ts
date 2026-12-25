import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { retiredTermsZh } from '../src/glossary.js';
import { roleIds, roleLabel, type RoleId } from '../src/roles.js';

/** 仓库根目录（本文件 → tests → rx-collaboration → packages → 仓库根）。 */
const workspaceRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** 文档核对的范围（ADMIN-US-228「实现文件」所列的 README 与开发导航），路径相对仓库根。 */
const documents = [
  'packages/rx-collaboration/README.md',
  'rx-admin-template/README.md',
  'rx-admin-template/deploy/README.md',
  'rx-admin-template/apps/react/README.md',
  'rx-admin-template/apps/angular/README.md',
  'rx-admin-template/apps/vue/README.md',
  'rx-admin-template/apps/storefront/README.md',
  'rx-admin-template/scripts/dev/dashboard.html'
] as const;

/** 开发种子：账号表的角色名与职责说明。 */
const seedPath = 'rx-admin-template/scripts/dev/accounts.mjs';

const read = (path: string) => readFileSync(`${workspaceRoot}${path}`, 'utf8');

/** 行首的围栏（三个以上反引号或波浪号，允许缩进，列表里的代码块也算）。 */
const fence = /^\s*(`{3,}|~{3,})/;

/**
 * 删掉一行里的行内代码：一串 n 个反引号到下一串恰好 n 个反引号为止；找不到收尾的反引号原样保留。
 *
 * @param line - 一行原文
 * @returns 去掉行内代码之后的文字
 */
function withoutInlineCode(line: string): string {
  let result = '';
  let rest = line;
  for (let open = /`+/.exec(rest); open; open = /`+/.exec(rest)) {
    const ticks = open[0];
    const after = rest.slice(open.index + ticks.length);
    const close = new RegExp(`(?<!\`)${ticks}(?!\`)`).exec(after);
    result += rest.slice(0, open.index) + (close ? '' : ticks);
    rest = close ? after.slice(close.index + ticks.length) : after;
  }
  return result + rest;
}

/**
 * 文档里给人读的文字：围栏代码块整块清空，行内代码与链接地址删掉，HTML 注释与标签换成空格（删掉的两侧不会拼成新词或新标签），
 * 代码标识因此不参与核对。
 * 行数不变，报出的行号与原文一致。
 *
 * @param text - 文档原文
 * @returns 每一行的正文
 */
function proseLines(text: string): string[] {
  let open: string | undefined;
  return text.split('\n').map(line => {
    const marker = fence.exec(line)?.[1];
    if (open) {
      const closes = marker?.[0] === open[0] && marker.length >= open.length;
      if (closes) open = undefined;
      return '';
    }
    if (marker) {
      open = marker;
      return '';
    }
    return withoutInlineCode(line)
      .replace(/<!--[\s\S]*?-->|<\/?[A-Za-z][^<>]*>/g, ' ')
      .replace(/\]\([^)]*\)/g, ']');
  });
}

/**
 * 一份文档里含停用说法的行。
 *
 * @param path - 报告里显示的路径
 * @param text - 文档原文
 * @returns 每行一条：`路径:行号 「停用说法」 正文`
 */
function documentProblems(path: string, text: string): string[] {
  return proseLines(text).flatMap((line, index) => {
    const retired = [...new Set(retiredTermsZh(line).map(hit => hit.retired))];
    return retired.length ? [`${path}:${index + 1} 「${retired.join('」「')}」 ${line.trim()}`] : [];
  });
}

/** 种子里的一个账号：显示的角色名、所用的权限预设与职责说明。 */
interface SeedAccount {
  readonly role: string;
  readonly preset: string;
  readonly duty: string;
}

/** 账号对象里 `role` → `permissions: rolePresets.<预设>` → `duty` 三个字段，按种子里的书写顺序。 */
const seedAccount = /role:\s*'([^']*)'[^}]*?permissions:\s*rolePresets\.(\w+)[^}]*?duty:\s*'([^']*)'/g;

const isRoleId = (preset: string): preset is RoleId => (roleIds as readonly string[]).includes(preset);

/**
 * 按文本核对开发种子（种子是 `.mjs`，与 `accounts.spec.mjs` 读 `model.ts` 一样只读源码文本）：
 * 账号依次是五个角色预设、角色名逐字等于 `roleLabel()` 的显示名，职责说明不含停用说法。
 *
 * @param text - `accounts.mjs` 原文
 * @returns 每处问题一条
 */
function seedProblems(text: string): string[] {
  const accounts: SeedAccount[] = [...text.matchAll(seedAccount)].map(([, role = '', preset = '', duty = '']) => ({
    role,
    preset,
    duty
  }));
  const declared = [...text.matchAll(/\brole:\s*'/g)].length;
  const expected = roleIds.map(roleLabel).join('、');
  const actual = accounts.map(account => account.role).join('、');
  return [
    ...(declared === accounts.length ?
      []
    : [`${declared} 个 role 字段里只有 ${accounts.length} 个能配上权限预设与职责`]),
    ...(actual === expected ? [] : [`角色名应依次为 ${expected}，实为 ${actual}`]),
    ...accounts.flatMap(({ role, preset, duty }) => [
      ...(isRoleId(preset) && roleLabel(preset) === role ? [] : [`角色「${role}」用的权限预设是 ${preset}`]),
      ...retiredTermsZh(duty).map(hit => `角色「${role}」的职责含停用说法「${hit.retired}」：${duty}`)
    ])
  ];
}

describe('文档与开发种子的用词（ADMIN-US-228 AC#4）', () => {
  it.each(documents)('%s 的正文不含停用说法（反引号里的代码标识、围栏代码块与 HTML 标签不算）', path => {
    expect(documentProblems(path, read(path))).toEqual([]);
  });

  it('开发种子的角色名与角色常量的显示名逐字一致，职责说明不含停用说法', () => {
    expect(seedProblems(read(seedPath))).toEqual([]);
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

  it('角色名不是角色常量的显示名、与权限预设对不上或职责含停用说法时失败', () => {
    const account = (role: string, preset: string, duty: string) =>
      `  {\n    key: '${preset}',\n    role: '${role}',\n    email: '${preset}@x',\n    permissions: rolePresets.${preset},\n    duty: '${duty}'\n  }`;
    const fixture = [
      account('管理员', 'admin', '成员、邀请与主干保护'),
      account('发布者', 'merger', '审核变更请求并合并到主干'),
      account('编辑者', 'editor', '建任务、编辑并同步草稿'),
      account('只读成员', 'reviewer', '审核与批准变更请求'),
      account('只读成员', 'viewer', '只能查看')
    ].join(',\n');
    expect(seedProblems(fixture)).toEqual([
      '角色名应依次为 管理员、合并者、编辑者、审核者、只读成员，实为 管理员、发布者、编辑者、只读成员、只读成员',
      '角色「发布者」用的权限预设是 merger',
      '角色「编辑者」的职责含停用说法「任务」：建任务、编辑并同步草稿',
      '角色「编辑者」的职责含停用说法「草稿」：建任务、编辑并同步草稿',
      '角色「编辑者」的职责含停用说法「同步」：建任务、编辑并同步草稿',
      '角色「只读成员」用的权限预设是 reviewer'
    ]);
  });

  it('有账号的 role 字段配不上权限预设与职责时失败', () => {
    expect(seedProblems("  { key: 'x', role: '管理员', email: 'x@x' }")).toContain(
      '1 个 role 字段里只有 0 个能配上权限预设与职责'
    );
  });
});
