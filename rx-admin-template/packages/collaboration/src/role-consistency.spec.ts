import { Window } from 'happy-dom';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollaborationController } from './client/controller.js';
import { membersView } from './client/members-view.js';
import { disposeUiSdkDom, installUiSdkDom, selectOptions } from './client/ui-sdk-dom.testing.js';
import {
  CollaborationError,
  permissions,
  type Command,
  type Environment,
  type Identity,
  type Member,
  type Permission,
  type WorkspaceSummary
} from './model.js';
import { canGrant, roleIds, rolePresets } from './roles.js';
import { assetSchema } from './schema.testing.js';
import { MemoryWorkspace } from './server/memory.testing.js';

/**
 * 角色常量的一致性（ADMIN-US-241 AC#8，契约 C08）：成员页的角色下拉与可否授予的判断、服务端的初始管理员、服务端对改角色与邀请
 * 「不得超出操作者权限」的校验、开发种子、E2E 角色夹具都取自 `roles.ts` 的同一个导出。
 * 前半断言行为一致——界面判为不可授予的组合恰好是服务端拒绝的组合；后半是源码扫描：不得另写由权限名组成的数组字面量。
 */

let serial = 0;
const env = (): Environment => ({ now: 1000, id: () => `consistency-${++serial}` });
const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
const actor: Identity = { id: 'actor', email: 'actor@example.test', verified: true };
const member = (id: string, granted: readonly Permission[]): Member => ({
  id,
  email: `${id}@example.test`,
  permissions: [...granted],
  generation: 1,
  active: true
});

/** 一组权限的全部子集（顺序按六项权限的顺序）。 */
function subsets(items: readonly Permission[]): Permission[][] {
  return items.reduce<Permission[][]>((all, item) => [...all, ...all.map(set => [...set, item])], [[]]);
}
/** 操作者的权限：都持有查看与成员管理，其余四项任意组合（16 种）。 */
const actors = subsets(['edit', 'comment', 'review', 'merge']).map(rest =>
  permissions.filter(permission => permission === 'read' || permission === 'manage' || rest.includes(permission))
);
/** 要授予的权限：都带查看权的全部组合（32 种，有效成员必须有查看权）。 */
const grants = subsets(['edit', 'comment', 'review', 'merge', 'manage']).map(rest => ['read' as const, ...rest]);

/** 管理员（初始化）、操作者与一名只读成员，操作者的权限由调用方给定。 */
function workspaceOf(held: readonly Permission[]): MemoryWorkspace {
  const workspace = MemoryWorkspace.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  workspace.state.members[actor.id] = member(actor.id, held);
  workspace.state.members['target'] = member('target', rolePresets.viewer);
  return workspace;
}
/** 以操作者的身份执行一条命令：被服务端接受为 true，被拒绝为 false；拒绝以外的异常原样抛出。 */
async function accepted(workspace: MemoryWorkspace, command: Record<string, unknown>): Promise<boolean> {
  try {
    await workspace.run(actor, { ...command, operationId: `operation-${++serial}` } as unknown as Command, env());
    return true;
  } catch (error) {
    if (error instanceof CollaborationError) return false;
    throw error;
  }
}

describe('服务端的授予校验与界面的可否授予是同一个判断（AC#8）', () => {
  it('改角色：对任意操作者权限与任意带查看权的新权限组合，服务端接受当且仅当 canGrant', async () => {
    for (const held of actors)
      for (const granted of grants) {
        const ok = await accepted(workspaceOf(held), {
          type: 'member',
          userId: 'target',
          permissions: [...granted],
          active: true,
          expectedGeneration: 1
        });
        expect(ok, `${held.join()} → ${granted.join()}`).toBe(canGrant(held, granted));
      }
  });

  it('邀请：五个预设角色里，服务端接受当且仅当操作者能授予', async () => {
    for (const held of actors)
      for (const role of roleIds) {
        const ok = await accepted(workspaceOf(held), {
          type: 'invite',
          id: `invite-${role}`,
          email: `${role}-invitee@example.test`,
          permissions: [...rolePresets[role]],
          tokenHash: 'token',
          expiresAt: 1000 + 3_600_000,
          expectedVersion: 0
        });
        expect(ok, `${held.join()} 邀请 ${role}`).toBe(canGrant(held, rolePresets[role]));
      }
  });

  it('初始管理员持有管理员预设', () => {
    expect(workspaceOf(rolePresets.viewer).state.members[admin.id].permissions).toEqual(rolePresets.admin);
  });

  describe('成员页的角色下拉', () => {
    beforeEach(async () => {
      const window = new Window({ url: 'https://app.example/members' });
      await installUiSdkDom(window);
      vi.stubGlobal('document', window.document);
      vi.stubGlobal('location', window.location);
      vi.stubGlobal('Event', window.Event);
    });
    afterEach(async () => {
      await disposeUiSdkDom();
      vi.unstubAllGlobals();
    });

    /** 以这组权限的操作者打开成员页，读下拉里对「目标」那一行各角色是否停用。 */
    function disabledRoles(held: readonly Permission[]): Record<string, boolean> {
      const snapshot = {
        teamId: 'team',
        appId: 'assets',
        members: [member(admin.id, rolePresets.admin), member(actor.id, held), member('target', rolePresets.viewer)],
        invitations: [],
        policy: { version: 1, stages: [] }
      } as unknown as WorkspaceSummary;
      const controller = {
        user: actor,
        workspace: { teamId: 'team', appId: 'assets', name: 'Team' },
        online: true,
        snapshot
      };
      const view = membersView(controller as unknown as CollaborationController, async work => {
        await work();
      });
      document.body.append(view);
      const select = view.querySelector('tr[data-member-id="target"] [data-testid="member-role"]')!;
      return Object.fromEntries(selectOptions(select).map(option => [option.value, option.disabled]));
    }

    it('界面判为不可选（授予不了）的角色恰好是服务端拒绝的角色：对每组操作者权限逐个比较', async () => {
      for (const held of actors) {
        const shown = disabledRoles(held);
        for (const role of roleIds) {
          const ok = await accepted(workspaceOf(held), {
            type: 'member',
            userId: 'target',
            permissions: [...rolePresets[role]],
            active: true,
            expectedGeneration: 1
          });
          expect(shown[role], `${held.join()} → ${role}`).toBe(!ok);
        }
      }
    });
  });
});

describe('开发种子与角色夹具的权限组合与角色常量逐项相同（AC#8）', () => {
  it('scripts/dev/accounts.mjs 的五个角色预设（E2E 角色夹具从它取）与 roles.ts 完全一致，种子账号的权限取自它', async () => {
    const seeds = (await import(new URL('../../../scripts/dev/accounts.mjs', import.meta.url).href)) as {
      rolePresets: Record<string, readonly string[]>;
      developmentAccounts: { key: string; permissions: readonly string[] }[];
    };
    expect(seeds.rolePresets).toEqual(rolePresets);
    for (const account of seeds.developmentAccounts)
      expect(account.permissions, account.key).toEqual(
        rolePresets[account.key === 'owner' ? 'admin' : (account.key as keyof typeof rolePresets)]
      );
  });
});

/**
 * 一个源文件里由权限名组成的数组字面量所在的行号（元素全是权限名、至少一个；展开已有常量 `[...rolePresets.admin]` 不算）。
 * 属性 `commands` 的值不算：功能权限表在那里列服务端命令名，`review`、`merge` 两条命令与权限同名，不是权限组合。
 */
function permissionArrays(file: string, source: string): number[] {
  const kind =
    /\.tsx$/.test(file) ? ts.ScriptKind.TSX
    : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS
    : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const names: readonly string[] = permissions;
  const isName = (node: ts.Expression) =>
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && names.includes(node.text);
  const isCommandList = (node: ts.ArrayLiteralExpression) =>
    ts.isPropertyAssignment(node.parent) &&
    node.parent.initializer === node &&
    node.parent.name.getText(sourceFile) === 'commands';
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isArrayLiteralExpression(node) &&
      node.elements.length > 0 &&
      node.elements.every(isName) &&
      !isCommandList(node)
    )
      lines.push(sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return lines;
}

describe('源码扫描：不得另写由权限名组成的数组字面量（AC#8）', () => {
  it('负例夹具：能扫出各种写法的数组字面量，也不误报', () => {
    expect(permissionArrays('a.ts', "const editor = ['read', 'edit', 'comment'];")).toEqual([1]);
    expect(permissionArrays('a.ts', 'const one = ["read"];\nconst two = [`manage`];')).toEqual([1, 2]);
    expect(permissionArrays('a.mjs', "export const owner = {\n  permissions: ['read', 'manage']\n};")).toEqual([2]);
    expect(permissionArrays('a.tsx', "const x = <A on={['read', 'edit']} />;")).toEqual([1]);
    expect(permissionArrays('a.ts', "const holds = ['read', 'edit'].includes(permission);")).toEqual([1]);
    // 不误报：混了别的取值、空数组、展开常量、单纯比较
    expect(permissionArrays('a.ts', "const columns = ['read', 'boolean'];")).toEqual([]);
    expect(permissionArrays('a.ts', "const stages = ['review', 'draft', 'closed'];")).toEqual([]);
    // 功能权限表里 `commands` 列的是服务端命令名，`review`、`merge` 与权限同名，不是权限组合
    expect(permissionArrays('a.ts', "const row = { commands: ['review'], requires: [r('review')] };")).toEqual([]);
    expect(permissionArrays('a.ts', "const row = { commands: ['merge', 'review'] };")).toEqual([]);
    expect(permissionArrays('a.ts', 'const none: string[] = [];\nconst all = [...rolePresets.admin];')).toEqual([]);
    expect(permissionArrays('a.ts', "if (member.permissions.includes('read')) return permission === 'edit';")).toEqual(
      []
    );
  });

  /** 扫描范围（相对产品根）：协作包的 src、scripts、e2e，产品根的 scripts/dev，三端应用的 src。 */
  const roots = [
    'packages/collaboration/src',
    'packages/collaboration/scripts',
    'packages/collaboration/e2e',
    'scripts/dev',
    'apps/react/src',
    'apps/angular/src',
    'apps/vue/src'
  ];
  /** 角色常量与权限全集的定义处，以及测试数据（`*.spec.*`、`*.testing.ts`）不在扫描之内。 */
  const definitions = ['packages/collaboration/src/model.ts', 'packages/collaboration/src/roles.ts'];
  const ignored = /(^|\/)(node_modules|dist|out-tsc|test-results|coverage)\//;
  const sources = /\.(ts|tsx|mjs|js)$/;
  const tests = /\.(spec|test|testing)\.[cm]?[jt]sx?$|\.d\.ts$/;
  /**
   * 还没有改为引用角色常量的位置，每条写明什么时候清掉：改动后门禁会对「已不再违规」的豁免报错，要求同批删掉这一行。
   * 种子与夹具是 `.mjs`，要从协作包的服务端产物 `dist/server/roles.js` 取常量，前提是 `admin-collaboration:build-server` 先于
   * `dev-test` 与三端 e2e 的夹具服务（ADMIN-US-241 技术笔记）；这一步随构建次序一并改。
   */
  const pending: Readonly<Record<string, string>> = {
    'packages/collaboration/e2e/validation/page/space.ts':
      '技术验证页的授权桩：改为引用 model.ts 的 permissions（ADMIN-US-226）'
  };

  const productRoot = fileURLToPath(new URL('../../../', import.meta.url));
  /** 扫描范围里每个文件的相对路径与原文。 */
  function scanned(): { path: string; source: string }[] {
    return roots.flatMap(root => {
      const base = `${productRoot}${root}`;
      if (!statSync(base, { throwIfNoEntry: false })?.isDirectory()) return [];
      return readdirSync(base, { recursive: true, encoding: 'utf8' })
        .map(path => `${root}/${path.replaceAll('\\', '/')}`)
        .filter(path => sources.test(path) && !tests.test(path) && !ignored.test(path) && !definitions.includes(path))
        .map(path => ({ path, source: readFileSync(`${productRoot}${path}`, 'utf8') }));
    });
  }

  it('范围内没有另写的权限组合：每一处都引用角色常量或权限全集，仅有的例外写在豁免清单里', () => {
    const found = scanned()
      .map(file => ({ path: file.path, lines: permissionArrays(file.path, file.source) }))
      .filter(file => file.lines.length > 0);
    const offenders = found
      .filter(file => !Object.hasOwn(pending, file.path))
      .map(file => `${file.path}:${file.lines.join(',')}`);
    expect(offenders, '这些位置另写了一份权限组合，改为引用 roles.ts 或 model.ts 的导出').toEqual([]);
  });

  it('豁免清单不留陈旧行：每一条的文件都还在、仍含权限名数组，并写明由哪条故事处理', () => {
    const files = new Map(scanned().map(file => [file.path, file.source]));
    const stale = Object.keys(pending).filter(path => {
      const source = files.get(path);
      return source === undefined || permissionArrays(path, source).length === 0;
    });
    expect(stale, '这些豁免已不再违规，删掉对应的行').toEqual([]);
    expect(Object.values(pending).every(reason => /ADMIN-US-\d{3}/.test(reason))).toBe(true);
  });

  it('扫描范围覆盖了应有的目录：协作包的源码、种子与三端应用都扫得到文件', () => {
    const paths = scanned().map(file => file.path);
    for (const prefix of roots)
      expect(
        paths.some(path => path.startsWith(`${prefix}/`)),
        prefix
      ).toBe(true);
  });
});
