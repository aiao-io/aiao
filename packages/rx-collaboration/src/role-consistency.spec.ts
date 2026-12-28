import { Window } from 'happy-dom';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollaborationController } from './client/controller.js';
import { membersView } from './client/members-view.js';
import { disposeUiSdkDom, installUiSdkDom, selectOptions } from './client/ui-sdk-dom.testing.js';
import {
  permissions,
  type Environment,
  type Identity,
  type Member,
  type Permission,
  type WorkspaceSummary
} from './model.js';
import { canGrant, roleIds, rolePresets } from './roles.js';
import { assetSchema } from './schema.testing.js';
import { AdminTestStack } from './server/admin-stack.testing.js';
import { permissionArrays } from './source-checks.testing.js';

/**
 * 角色常量的一致性（ADMIN-US-241 AC#8，契约 C08）：成员页的角色下拉与可否授予的判断、服务端的初始管理员、开发种子、E2E 角色夹具都取自
 * `roles.ts` 的同一个导出。前半断言行为一致——界面判为不可授予的组合恰好是 `canGrant` 判为授予不了的组合（平台的成员命令对改角色与邀请
 * 「不得超出操作者权限」的校验与 `canGrant` 逐项相同，在真实栈上核对，见 `team-members.integration.spec.ts`）；后半是源码扫描：不得另写由
 * 权限名组成的数组字面量。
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
/** 只有初始管理员的工作台。 */
function workspaceOf(): AdminTestStack {
  return AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
}

describe('界面的可否授予与初始管理员（AC#8）', () => {
  it('初始管理员持有管理员预设', () => {
    expect(workspaceOf().state.members[admin.id].permissions).toEqual(rolePresets.admin);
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

    it('界面判为不可选（授予不了）的角色恰好是 canGrant 判为授予不了的角色：对每组操作者权限逐个比较', () => {
      // 服务端（平台的 rx_team_set_permissions，ADMIN-US-290 阶段 M）接受当且仅当 canGrant，见 `team-members.integration.spec.ts`
      for (const held of actors) {
        const shown = disabledRoles(held);
        for (const role of roleIds)
          expect(shown[role], `${held.join()} → ${role}`).toBe(!canGrant(held, rolePresets[role]));
      }
    });
  });
});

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

  /**
   * 扫描范围（相对仓库根）：协作包的 src、scripts 与它自己的全栈用例。应用自己的源码由应用核对
   * （`@aiao/rx-collaboration/testing/source`）。
   */
  const roots = [
    'packages/rx-collaboration/src',
    'packages/rx-collaboration/scripts',
    'apps/rx-collaboration-e2e/e2e',
    'apps/rx-collaboration-e2e/page'
  ];
  /** 全栈用例共用的夹具：文件名按测试支撑起，内容是给每个应用的用例用的角色，要扫。 */
  const e2eSupport = 'packages/rx-collaboration/src/e2e/';
  /** 角色常量与权限全集的定义处，以及测试数据（`*.spec.*`、`*.testing.ts`）不在扫描之内。 */
  const definitions = ['packages/rx-collaboration/src/model.ts', 'packages/rx-collaboration/src/roles.ts'];
  const ignored = /(^|\/)(node_modules|dist|out-tsc|test-results|coverage)\//;
  const sources = /\.(ts|tsx|mjs|js)$/;
  const tests = /\.(spec|test|testing)\.[cm]?[jt]sx?$|\.d\.ts$/;
  const workspaceRoot = fileURLToPath(new URL('../../../', import.meta.url));
  /** 扫描范围里每个文件的相对路径与原文。 */
  function scanned(): { path: string; source: string }[] {
    return roots.flatMap(root => {
      const base = `${workspaceRoot}${root}`;
      if (!statSync(base, { throwIfNoEntry: false })?.isDirectory()) return [];
      return readdirSync(base, { recursive: true, encoding: 'utf8' })
        .map(path => `${root}/${path.replaceAll('\\', '/')}`)
        .filter(path => sources.test(path) && !ignored.test(path) && !definitions.includes(path))
        .filter(path => !tests.test(path) || (path.startsWith(e2eSupport) && path.endsWith('.testing.ts')))
        .map(path => ({ path, source: readFileSync(`${workspaceRoot}${path}`, 'utf8') }));
    });
  }

  it('范围内没有另写的权限组合：每一处都引用角色常量或权限全集', () => {
    const found = scanned()
      .map(file => ({ path: file.path, lines: permissionArrays(file.path, file.source) }))
      .filter(file => file.lines.length > 0);
    const offenders = found.map(file => `${file.path}:${file.lines.join(',')}`);
    expect(offenders, '这些位置另写了一份权限组合，改为引用 roles.ts 或 model.ts 的导出').toEqual([]);
  });

  it('扫描范围覆盖了应有的目录：协作包的源码、脚本与全栈用例都扫得到文件', () => {
    const paths = scanned().map(file => file.path);
    for (const prefix of [...roots, e2eSupport.slice(0, -1)])
      expect(
        paths.some(path => path.startsWith(`${prefix}/`)),
        prefix
      ).toBe(true);
  });
});
