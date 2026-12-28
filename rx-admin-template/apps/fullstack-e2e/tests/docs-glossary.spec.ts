import { roleIds, roleLabel, type RoleId } from '@aiao/rx-collaboration/auth';
import { retiredTermsZh } from '@aiao/rx-collaboration/testing';
import { documentProblems } from '@aiao/rx-collaboration/testing/source';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** 产品根（本文件 → tests → fullstack-e2e → apps → 产品根）。 */
const productRoot = fileURLToPath(new URL('../../../', import.meta.url));

/** 文档核对的范围（ADMIN-US-228「实现文件」所列的 README 与开发导航），路径相对产品根。 */
const documents = [
  'README.md',
  'deploy/README.md',
  'apps/react/README.md',
  'apps/angular/README.md',
  'apps/vue/README.md',
  'apps/storefront/README.md',
  'scripts/dev/dashboard.html'
] as const;

/** 开发种子：账号表的角色名与职责说明。 */
const seedPath = 'scripts/dev/accounts.mjs';

const read = (path: string) => readFileSync(`${productRoot}${path}`, 'utf8');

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
