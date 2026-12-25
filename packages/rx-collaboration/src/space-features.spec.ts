import { Entity, EntityBase, PropertyType } from '@aiao/rx';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { WorkbenchEntityError } from './channel-entities.js';
import { deliveredSpaceRoutes } from './client/space-directory.js';
import { assetEntities } from './client/team-entities.testing.js';
import { permissions, type Permission } from './model.js';
import { roleIds, roleOf, rolePresets } from './roles.js';
import {
  noSpaceAccess,
  requiredRoles,
  spaceAccessMismatches,
  spaceFeature,
  spaceFeatures,
  spaceFeatureState,
  spaceGate,
  validateSpaceAccess,
  validateWorkbenchDeclarations,
  type SpaceFeature,
  type SpaceFeatureKey,
  type SpaceGrants
} from './space-features.js';

const known = (...held: Permission[]): SpaceGrants => ({ status: 'known', permissions: held });
const unknown: SpaceGrants = { status: 'unknown', permissions: [] };
const preset = (role: (typeof roleIds)[number]): SpaceGrants => known(...rolePresets[role]);
/** 一组权限下可用的功能键。 */
const availableFor = (grants: SpaceGrants): SpaceFeatureKey[] =>
  spaceFeatures.filter(feature => spaceFeatureState(feature.key, grants).state === 'available').map(f => f.key);

describe('功能权限表（ADMIN-US-242 AC#7、AC#9）', () => {
  it('表没有「适用空间」一列：每一行只有功能键、所需权限、对象级条件、无权时的呈现、命令、读取投影、层与入口', () => {
    for (const feature of spaceFeatures)
      expect(Object.keys(feature).sort(), feature.key).toEqual(
        ['commands', 'denied', 'entries', 'key', 'layers', 'objects', 'reads', 'requires'].sort()
      );
    expect(new Set(spaceFeatures.map(feature => feature.key)).size).toBe(spaceFeatures.length);
  });

  it('每一组所需权限都含查看权，权限名都在六项之内', () => {
    for (const feature of spaceFeatures)
      for (const group of feature.requires) {
        expect(group, feature.key).toContain('read');
        expect(
          group.every(item => (permissions as readonly string[]).includes(item)),
          feature.key
        ).toBe(true);
      }
  });

  it('侧栏里每个已交付的菜单项都登记在表里；审计页（ADMIN-US-259）归浏览一行，所需权限是 read', () => {
    const registered = spaceFeatures.flatMap(feature => feature.entries);
    const menus = deliveredSpaceRoutes.flatMap(route => (route.menu ? [route.menu.key] : []));
    expect(menus.filter(key => !registered.includes(key))).toEqual([]);
    expect(spaceFeature('browse').entries).toContain('space-audit');
    expect(spaceFeature('browse').requires).toEqual([['read']]);
  });

  it('「设置」组在表里有五行：成员与权限、邀请成员、邀请记录、主干保护、用量与配额（ADMIN-US-248），所需权限都是 manage，菜单不出现、直达显示无权访问页（AC#9）', () => {
    const settings = spaceFeatures.filter(feature => feature.denied.kind === 'page');
    expect(settings.map(feature => [feature.key, feature.entries])).toEqual([
      ['members', ['space-members']],
      ['invite', ['space-invite']],
      ['invitations', ['space-invitations']],
      ['protection', ['space-protection']],
      ['usage', ['space-usage']]
    ]);
    for (const feature of settings) expect(feature.requires).toEqual([['read', 'manage']]);
    // 与对应的服务端命令及邀请投影一一对应
    expect(Object.fromEntries(settings.map(feature => [feature.key, [...feature.commands, ...feature.reads]]))).toEqual(
      {
        members: ['member'],
        invite: ['invite'],
        invitations: ['invite', 'revoke_invite', 'admin_invitations'],
        protection: ['policy'],
        usage: []
      }
    );
  });
});

describe('判定纯函数（AC#7、AC#9：入参只有授权状态与权限集合）', () => {
  it('判定函数只接功能键与授权，不接角色名、空间类型与空间状态', () => {
    expect(spaceFeatureState.length).toBe(2);
    expect(spaceFeatureState('merge', { status: 'known', permissions: ['read', 'merge'] })).toEqual({
      state: 'available'
    });
  });

  it('分支管理的四行（ADMIN-US-253，C08：需要 edit，对象级条件是分支所有者，无权时隐藏）：入口是分支页行内的四个动作，各对应一条服务端命令；分支页的菜单项随浏览一行', () => {
    const rows = (['rename-branch', 'archive-branch', 'restore-branch', 'delete-branch'] as const).map(spaceFeature);
    expect(
      rows.map(row => [row.key, row.requires, row.objects, row.denied, row.commands, row.layers, row.entries])
    ).toEqual([
      [
        'rename-branch',
        [['read', 'edit']],
        ['branch-owner'],
        { kind: 'hidden' },
        ['rename_task'],
        ['page'],
        ['branch-row-rename']
      ],
      [
        'archive-branch',
        [['read', 'edit']],
        ['branch-owner'],
        { kind: 'hidden' },
        ['archive_task'],
        ['page'],
        ['branch-row-archive']
      ],
      [
        'restore-branch',
        [['read', 'edit']],
        ['branch-owner'],
        { kind: 'hidden' },
        ['restore_task'],
        ['page'],
        ['branch-row-restore']
      ],
      [
        'delete-branch',
        [['read', 'edit']],
        ['branch-owner'],
        { kind: 'hidden' },
        ['delete_task'],
        ['page'],
        ['branch-row-delete']
      ]
    ]);
    expect(spaceFeature('browse').entries).toContain('space-branches');
    expect(availableFor(preset('viewer'))).not.toContain('rename-branch');
  });

  it('分支移交的三行（ADMIN-US-254，C09「移交」）：发起与撤回要编辑权或成员管理权（两组任一），接收与拒绝要编辑权；对象级条件由分支页与通知行按行判定，无权时隐藏', () => {
    const rows = (['transfer-branch', 'answer-transfer', 'cancel-transfer'] as const).map(spaceFeature);
    expect(rows.map(row => [row.key, row.requires, row.objects, row.denied, row.commands])).toEqual([
      [
        'transfer-branch',
        [
          ['read', 'edit'],
          ['read', 'manage']
        ],
        ['owner-unless-manage'],
        { kind: 'hidden' },
        ['transfer_task']
      ],
      ['answer-transfer', [['read', 'edit']], ['transfer-recipient'], { kind: 'hidden' }, ['answer_transfer']],
      [
        'cancel-transfer',
        [
          ['read', 'edit'],
          ['read', 'manage']
        ],
        ['transfer-party-unless-manage'],
        { kind: 'hidden' },
        ['cancel_transfer']
      ]
    ]);
    expect(availableFor(preset('viewer'))).not.toContain('transfer-branch');
    expect(availableFor(known('read', 'manage'))).toEqual(
      expect.arrayContaining(['transfer-branch', 'cancel-transfer'])
    );
    expect(availableFor(known('read', 'manage'))).not.toContain('answer-transfer');
  });

  it('五个预设与一名自定义成员（查看、评论、合并权）可用的功能逐项与表相符（AC#2）', () => {
    // 退出工作台（ADMIN-US-272）只要求是有效成员：每个角色都有
    expect(availableFor(preset('viewer'))).toEqual(['browse', 'browse-changes', 'leave-workbench', 'orders-browse']);
    expect(availableFor(preset('reviewer'))).toEqual([
      'browse',
      'browse-changes',
      'refresh-preview',
      'comment',
      'mark-required',
      'resolve-thread',
      'review',
      'leave-workbench',
      'orders-browse'
    ]);
    expect(availableFor(preset('editor'))).toEqual([
      'browse',
      'browse-changes',
      'write',
      'create-branch',
      'push',
      'create-change-request',
      'update-branch',
      'rename-branch',
      'archive-branch',
      'restore-branch',
      'delete-branch',
      'transfer-branch',
      'answer-transfer',
      'cancel-transfer',
      'refresh-preview',
      'manage-change-request',
      'restore-version',
      'comment',
      'resolve-thread',
      'leave-workbench',
      'orders-browse',
      'orders-write'
    ]);
    const merger = availableFor(preset('merger'));
    expect(merger).toEqual(
      spaceFeatures
        .map(f => f.key)
        .filter(
          key =>
            ![
              'dismiss-blocker',
              'members',
              'invite',
              'invitations',
              'protection',
              'usage',
              'orders-customer-email',
              'orders-delete-cancelled'
            ].includes(key)
        )
    );
    expect(availableFor(preset('admin'))).toEqual(spaceFeatures.map(feature => feature.key));
    // 自定义成员：有评论与合并到主干，没有写入口与批准（AC#2）
    const custom = availableFor(known('read', 'comment', 'merge'));
    expect(custom).toEqual(
      expect.arrayContaining([
        'comment',
        'merge',
        'mark-required',
        'resolve-thread',
        'manage-change-request',
        'refresh-preview'
      ])
    );
    expect(custom).not.toContain('write');
    expect(custom).not.toContain('review');
    expect(roleOf(['read', 'comment', 'merge'])).toBe('custom');
  });

  it('缺权限时：推送保留、停用，原因码 no-edit；实体页的写入停用（行只读），原因码 missing-permission；其余不出现', () => {
    const viewer = preset('viewer');
    expect(spaceFeatureState('push', viewer)).toEqual({ state: 'disabled', reason: 'no-edit' });
    expect(spaceFeatureState('write', viewer)).toEqual({ state: 'disabled', reason: 'missing-permission' });
    expect(spaceFeatureState('create-branch', viewer)).toEqual({ state: 'hidden', reason: 'missing-permission' });
    expect(spaceFeatureState('members', preset('merger'))).toEqual({ state: 'hidden', reason: 'missing-permission' });
  });

  it('授权未知时写入口全部关闭、原因码 grants-unknown，浏览不受影响（AC#4）', () => {
    // 退出工作台（ADMIN-US-272）与浏览同属「有效成员即可」的行：授权未知时不关，能否退出由服务端按成员关系裁决
    expect(availableFor(unknown)).toEqual(['browse', 'browse-changes', 'leave-workbench', 'orders-browse']);
    expect(spaceFeatureState('push', unknown)).toEqual({ state: 'disabled', reason: 'grants-unknown' });
    expect(spaceFeatureState('write', unknown)).toEqual({ state: 'disabled', reason: 'grants-unknown' });
    expect(spaceFeatureState('members', unknown)).toEqual({ state: 'hidden', reason: 'grants-unknown' });
    // 授权未知时快照里的权限不算数
    expect(spaceFeatureState('merge', { status: 'unknown', permissions: ['read', 'merge'] }).state).toBe('hidden');
  });

  it('送审与请求合并、审核者刷新合并预览（ADMIN-US-262）：送审是主动作与未送审那一条上的入口，要编辑权且是分支所有者；刷新合并预览只凭审核权时只在预览待刷新时可用', () => {
    expect(spaceFeature('create-change-request')).toMatchObject({
      requires: [['read', 'edit']],
      objects: ['branch-owner'],
      commands: ['submit'],
      layers: ['header', 'page'],
      entries: [
        'my-changes-main-action',
        'branch-main-action',
        'change-request-submit',
        'branch-row-new-request',
        'pulls-new',
        'branch-new-request'
      ]
    });
    expect(spaceFeature('refresh-preview')).toMatchObject({
      requires: [
        ['read', 'edit'],
        ['read', 'review'],
        ['read', 'merge']
      ],
      objects: ['author-unless-merge', 'preview-stale'],
      commands: ['candidate']
    });
    expect(spaceFeature('manage-change-request').entries).toEqual([
      'change-request-withdraw',
      'change-request-reopen',
      'pr-preview'
    ]);
    // 分三步时的入口都撤下了：表里不再登记它们，命令里也没有单独的创建
    const entries = spaceFeatures.flatMap(feature => feature.entries);
    for (const retired of ['branch-create-pr', 'pr-state-action']) expect(entries).not.toContain(retired);
    expect(spaceFeatures.flatMap(feature => feature.commands)).not.toContain('pr');
  });

  it('合并到主干（ADMIN-US-262 步骤四，C12）：要编辑权与合并权、是分支所有者、主干保护为无需审核（对象级条件），入口是两处主动作，无权时不出现；没有合并权的编辑者只有送审一行（请求合并）', () => {
    expect(spaceFeature('merge-to-main')).toMatchObject({
      requires: [['read', 'edit', 'merge']],
      objects: ['branch-owner', 'protection-none'],
      denied: { kind: 'hidden' },
      commands: ['merge_branch'],
      layers: ['header', 'page'],
      entries: ['my-changes-main-action', 'branch-main-action']
    });
    expect(spaceFeatureState('merge-to-main', preset('merger')).state).toBe('available');
    expect(spaceFeatureState('merge-to-main', preset('editor'))).toEqual({
      state: 'hidden',
      reason: 'missing-permission'
    });
    expect(spaceFeatureState('create-change-request', preset('editor')).state).toBe('available');
  });

  it('更新分支（ADMIN-US-256，C08）：要编辑权且是分支所有者，入口是分支菜单里的「更新分支」，命令是接替登记；无权与授权未知时不出现', () => {
    expect(spaceFeature('update-branch')).toMatchObject({
      requires: [['read', 'edit']],
      objects: ['branch-owner'],
      denied: { kind: 'hidden' },
      commands: ['succeed'],
      reads: [],
      layers: ['header'],
      entries: ['branch-update']
    });
    expect(spaceFeatureState('update-branch', preset('editor')).state).toBe('available');
    for (const role of ['viewer', 'reviewer'] as const)
      expect(spaceFeatureState('update-branch', preset(role))).toEqual({
        state: 'hidden',
        reason: 'missing-permission'
      });
    expect(spaceFeatureState('update-branch', unknown)).toEqual({ state: 'hidden', reason: 'grants-unknown' });
  });

  it('几组所需权限任一组满足即可：标为必须处理要评论权加审核权或合并权', () => {
    expect(spaceFeature('mark-required').requires).toEqual([
      ['read', 'comment', 'review'],
      ['read', 'comment', 'merge']
    ]);
    expect(spaceFeatureState('mark-required', known('read', 'comment', 'merge')).state).toBe('available');
    expect(spaceFeatureState('mark-required', known('read', 'comment')).state).toBe('hidden');
    expect(spaceFeatureState('mark-required', known('read', 'review', 'merge')).state).toBe('hidden');
  });
});

describe('需要的角色（无权访问页）', () => {
  it('持有所需权限的预设里权限项数最少的那个；并列全部列出', () => {
    expect(requiredRoles([['read', 'manage']])).toEqual(['admin']);
    expect(requiredRoles([['read', 'merge']])).toEqual(['merger']);
    expect(requiredRoles([['read', 'edit']])).toEqual(['editor']);
    expect(requiredRoles([['read', 'comment']])).toEqual(['editor', 'reviewer']);
    expect(requiredRoles([['read']])).toEqual(['viewer']);
    expect(requiredRoles(spaceFeature('mark-required').requires)).toEqual(['reviewer']);
  });
});

describe('路由的门（AC#3、AC#4、AC#6）', () => {
  const route = (feature: SpaceFeatureKey, declared: Permission[] | null = null, notice = true) => ({
    feature,
    declared,
    notice
  });
  const access = (grants: SpaceGrants) => ({
    ...grants,
    role: grants.status === 'known' ? roleOf(grants.permissions as Permission[]) : null,
    ready: true
  });

  it('工作台本机库还没打开（进入中、首次载入中、载入失败、不是成员）时不下结论：放行且不带说明', () => {
    for (const grants of [unknown, preset('editor')])
      expect(spaceGate(route('members'), { ...access(grants), ready: false })).toEqual({
        open: true,
        feature: 'members',
        notice: false
      });
  });

  it('编辑者直达成员与权限：不放行，写明需要管理员、当前是编辑者', () => {
    expect(spaceGate(route('members'), access(preset('editor')))).toEqual({
      open: false,
      feature: 'members',
      reason: 'missing-permission',
      requiredRoles: ['admin'],
      currentRole: 'editor'
    });
    expect(spaceGate(route('members'), access(preset('admin')))).toEqual({
      open: true,
      feature: 'members',
      notice: false
    });
  });

  it('授权未知时直达成员与权限：写明还没取到授权，不写需要某个角色', () => {
    expect(spaceGate(route('members'), access(unknown))).toEqual({
      open: false,
      feature: 'members',
      reason: 'grants-unknown',
      requiredRoles: [],
      currentRole: null
    });
  });

  it('浏览类的路由不设门：授权未知时放行并带常驻说明，实体页不带（EntityList 自己的提示条负责）', () => {
    expect(spaceGate(route('browse-changes'), access(unknown))).toEqual({
      open: true,
      feature: 'browse-changes',
      notice: true
    });
    expect(spaceGate(route('browse', null, false), access(unknown))).toMatchObject({ open: true, notice: false });
    expect(spaceGate(route('browse'), access(preset('viewer')))).toMatchObject({ open: true, notice: false });
  });

  it('声明了所需权限的地址（实体页、自定义页面）：有该权限的角色放行，其余写明需要的角色（AC#6）', () => {
    const merge = route('browse', ['merge'], false);
    expect(spaceGate(merge, access(preset('merger'))).open).toBe(true);
    expect(spaceGate(merge, access(known('read', 'comment', 'merge'))).open).toBe(true);
    expect(spaceGate(merge, access(preset('editor')))).toMatchObject({
      open: false,
      reason: 'missing-permission',
      requiredRoles: ['merger'],
      currentRole: 'editor'
    });
    expect(spaceGate(merge, access(unknown))).toMatchObject({ open: false, reason: 'grants-unknown' });
  });
});

describe('所需权限的声明（AC#6）', () => {
  const targets = { entities: ['planning/Project', 'planning/Milestone'], pages: ['space-report'] };

  it('没有声明时为空；合法的声明原样返回（键是实体或自定义页面的菜单标识，值只有 requires）', () => {
    expect(validateSpaceAccess(undefined, targets)).toBe(noSpaceAccess);
    expect(
      validateSpaceAccess(
        { 'planning/Project': { requires: ['merge'] }, 'space-report': { requires: ['review', 'merge'] } },
        targets
      )
    ).toEqual({ 'planning/Project': { requires: ['merge'] }, 'space-report': { requires: ['review', 'merge'] } });
  });

  it('指向不存在的实体或页面、权限名不在六项之内、形状不对时启动即报错并指出是哪一项', () => {
    expect(() => validateSpaceAccess({ 'planning/Nope': { requires: ['merge'] } }, targets)).toThrow(
      'spaceAccess["planning/Nope"]: no workbench entity or registered page with this key'
    );
    expect(() => validateSpaceAccess({ 'planning/Project': { requires: ['publish'] } }, targets)).toThrow(
      'spaceAccess["planning/Project"].requires: "publish" is not a permission'
    );
    expect(() => validateSpaceAccess({ 'planning/Project': ['merge'] }, targets)).toThrow(
      'spaceAccess["planning/Project"]: must be an object'
    );
    expect(() => validateSpaceAccess({ 'planning/Project': { requires: 'merge' } }, targets)).toThrow(
      'spaceAccess["planning/Project"].requires: must be an array'
    );
    expect(() => validateSpaceAccess({ 'planning/Project': { requires: [], scope: 'all' } }, targets)).toThrow(
      'spaceAccess["planning/Project"]: unknown field "scope"'
    );
    expect(() => validateSpaceAccess(['merge'], targets)).toThrow('spaceAccess: must be an object');
  });

  it('三端声明逐项相同时没有差异；一端不同或缺少一项时指出哪一端的哪一项', () => {
    const same = { 'planning/Project': { requires: ['merge'] } };
    expect(spaceAccessMismatches({ react: same, angular: same, vue: same })).toEqual([]);
    // 顺序与重复不影响
    expect(
      spaceAccessMismatches({
        react: { 'space-report': { requires: ['merge', 'review'] } },
        angular: { 'space-report': { requires: ['review', 'merge', 'merge'] } },
        vue: { 'space-report': { requires: ['review', 'merge'] } }
      })
    ).toEqual([]);
    expect(
      spaceAccessMismatches({ react: same, angular: same, vue: { 'planning/Project': { requires: ['review'] } } })
    ).toEqual(['vue: spaceAccess["planning/Project"] = {"requires":["review"]}']);
    expect(spaceAccessMismatches({ react: same, angular: undefined, vue: same })).toEqual([
      'angular: spaceAccess["planning/Project"] = missing'
    ]);
  });
});

describe('工作台声明的启动期校验入口（ADMIN-US-246 AC#2：三端只调这一个）', () => {
  @Entity({
    name: 'Settings',
    namespace: 'assets',
    tableName: 'declaration_settings',
    properties: [{ name: 'payload', type: PropertyType.json, nullable: true }]
  })
  class Settings extends EntityBase {}
  const targets = { entities: ['assets/AssetCategory', 'assets/Asset', 'assets/AssetEvent'], pages: [] };

  it('注册实体都能进提交通道时只剩所需权限声明的校验，返回校验过的声明', () => {
    expect(validateWorkbenchDeclarations(assetEntities, undefined, targets)).toBe(noSpaceAccess);
    expect(validateWorkbenchDeclarations(assetEntities, { 'assets/Asset': { requires: ['merge'] } }, targets)).toEqual({
      'assets/Asset': { requires: ['merge'] }
    });
    expect(() =>
      validateWorkbenchDeclarations(assetEntities, { 'assets/Nope': { requires: ['merge'] } }, targets)
    ).toThrow('spaceAccess["assets/Nope"]: no workbench entity or registered page with this key');
  });

  it('注册实体有提交通道放不下的字段时先报它（实体、字段与本轮不能进工作台），不再看声明', () => {
    expect(() => validateWorkbenchDeclarations([...assetEntities, Settings], ['bad'], targets)).toThrow(
      WorkbenchEntityError
    );
    expect(() => validateWorkbenchDeclarations([...assetEntities, Settings], undefined, targets)).toThrow(
      'workbench entity "assets/Settings" field "payload": value type "json" cannot travel the commit channel'
    );
  });
});

/** 一份源码：相对路径与内容。 */
interface Source {
  readonly path: string;
  readonly text: string;
}

const clientRoot = fileURLToPath(new URL('./client/', import.meta.url));
const appsRoot = fileURLToPath(new URL('../../../rx-admin-template/apps/', import.meta.url));
/** 平台实体列表的三端实现：只读说明（`entity-write-blocked`）由它渲染，页面只把只读与原因交给它（根 US-542） */
const platformListRoot = fileURLToPath(new URL('../../', import.meta.url));
const bypassSpec = fileURLToPath(
  new URL('../../../rx-admin-template/apps/fullstack-e2e/e2e/shell/role-bypass.spec.ts', import.meta.url)
);

/** 一个目录下的非测试源码（`.ts`、`.tsx`、`.vue`，不含 `*.spec.*` 与 `*.testing.ts`）。 */
function sourcesIn(root: string, prefix: string): Source[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map(path => path.replaceAll('\\', '/'))
    .filter(path => /\.(ts|tsx|vue)$/.test(path) && !/\.spec\.|\.testing\.ts$|\.d\.ts$/.test(path))
    .sort()
    .map(path => ({ path: `${prefix}${path}`, text: readFileSync(`${root}${path}`, 'utf8') }));
}

/** 协作包 client/ 与三端应用 `src/app` 的非测试源码。 */
function entrySources(): Source[] {
  return [
    ...sourcesIn(clientRoot, 'client/'),
    ...(['react', 'angular', 'vue'] as const).flatMap(app => sourcesIn(`${appsRoot}${app}/src/app/`, `${app}/`))
  ];
}

/**
 * 登记完整性（AC#7）：表里每一行登记的入口标识都在源码里（作为 testid 或菜单标识的字面量），改了入口没改表就失败。
 *
 * @returns 找不到的入口，形如「功能键: 入口标识」
 */
function missingEntries(features: readonly SpaceFeature[], sources: readonly Source[]): string[] {
  return features.flatMap(feature =>
    feature.entries
      .filter(id => !sources.some(source => source.text.includes(`'${id}'`) || source.text.includes(`"${id}"`)))
      .map(id => `${feature.key}: ${id}`)
  );
}

/** 读成员列表里自己那一行的权限：`members.find(m => m.id === …user….id)`（可跨行）。 */
const memberListRead = /members\s*\.find\(\s*\(?\s*(\w+)\s*\)?\s*=>\s*\1\.id\s*===\s*[\w.?!]*user[\w.?!]*\.id\s*\)/g;
/** 绕过功能权限表、直接按单项权限决定入口：`.can('edit')`、`permits('merge')`、`has('review')`。 */
const directCheck = /(?:\.can|\bpermits|\bhas)\(\s*'(?:read|edit|comment|review|merge|manage)'\s*\)/g;

/**
 * 不是入口显隐、按个数豁免的读成员列表之处，每条写明理由：个数变多（新加了一处）时扫描照样失败。
 */
const memberListExemptions: readonly { file: string; count: number; reason: string }[] = [
  {
    file: 'client/controller.ts',
    count: 3,
    reason:
      '命令的本机前置条件（打开分支、校验分支编辑权、进入与跟随时定位工作分支、另存为新分支），不是入口显隐；服务端照旧逐条裁决'
  },
  {
    file: 'client/members-view.ts',
    count: 1,
    reason: '对象级条件：可授予与可调整的角色取操作者自己的权限组合（ADMIN-US-241 AC#5），成员页在入口判为可用之后叠加'
  },
  {
    file: 'client/invite-view.ts',
    count: 1,
    reason: '对象级条件：邀请表单可授予的角色（ADMIN-US-245），同上；改读授权快照待 ADMIN-US-245 跟进'
  },
  {
    file: 'client/invitations-view.ts',
    count: 1,
    reason: '对象级条件：重发邀请时可授予的角色（ADMIN-US-245），同上；改读授权快照待 ADMIN-US-245 跟进'
  }
];

/** 一处匹配所在的行号（从 1 起）。 */
const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;

/**
 * 源码扫描（AC#7）：工作台内没有入口再读成员列表判定权限，也没有入口绕过功能权限表直接看单项权限。
 *
 * @returns 违规位置，形如「文件:行 说明」
 */
function permissionScan(sources: readonly Source[], exemptions = memberListExemptions): string[] {
  return sources.flatMap(({ path, text }) => {
    const reads = [...text.matchAll(memberListRead)];
    const allowed = exemptions.find(item => item.file === path)?.count ?? 0;
    const overReads = reads.length > allowed ? reads.slice(allowed) : [];
    return [
      ...overReads.map(match => `${path}:${lineOf(text, match.index)} 读成员列表判定权限，改为按功能判定（feature）`),
      ...[...text.matchAll(directCheck)].map(
        match => `${path}:${lineOf(text, match.index)} 入口直接判定单项权限 ${match[0]}，没有经功能权限表`
      )
    ];
  });
}

/**
 * 绕过界面负例的登记（AC#5、AC#7）：表里隐藏或停用的每一行的每条命令，都要在 `rx-admin-template/apps/fullstack-e2e/e2e/shell/role-bypass.spec.ts` 的探针表里有一项。
 *
 * @returns 缺负例的位置，形如「功能键 › 命令」
 */
function missingBypass(features: readonly SpaceFeature[], spec: string): string[] {
  const probed = new Set([...spec.matchAll(/^\s*'([a-z-]+ › [a-z_]+)':/gm)].map(match => match[1]));
  return features
    .filter(feature => feature.denied.kind !== 'workbench')
    .flatMap(feature => feature.commands.map(command => `${feature.key} › ${command}`))
    .filter(key => !probed.has(key));
}

describe('登记完整性与源码扫描（AC#7）', () => {
  it('表里每一行登记的入口标识都在协作包、三端应用或它们交给平台实体列表渲染的源码里', () => {
    const platformList = (['react', 'angular', 'vue'] as const).flatMap(framework =>
      sourcesIn(`${platformListRoot}rx-model-${framework}/src/entity-list/`, `rx-model-${framework}/`)
    );
    expect(missingEntries(spaceFeatures, [...entrySources(), ...platformList])).toEqual([]);
  });

  it('负例：新增入口没有登记到表里（表里的标识在源码里找不到、源码里另起了直接判定权限的入口）都指出位置', () => {
    const row: SpaceFeature = { ...spaceFeature('merge'), entries: ['pr-merge-everything'] };
    expect(missingEntries([row], entrySources())).toEqual(['merge: pr-merge-everything']);
    const sample = [
      "if (workbench.access.can('merge')) bar.append(mergeButton());",
      "const canDelete = controller.permits('edit');"
    ].join('\n');
    expect(permissionScan([{ path: 'client/new-entry.ts', text: sample }])).toEqual([
      "client/new-entry.ts:1 入口直接判定单项权限 .can('merge')，没有经功能权限表",
      "client/new-entry.ts:2 入口直接判定单项权限 permits('edit')，没有经功能权限表"
    ]);
  });

  it('工作台内没有入口再读成员列表判定权限，也没有入口绕过功能权限表；豁免的每一处都写明理由', () => {
    expect(permissionScan(entrySources())).toEqual([]);
    expect(memberListExemptions.every(item => item.reason.length > 0)).toBe(true);
  });

  it('负例：读成员列表判定权限（含跨行写法）被拦下；豁免文件里多出一处同样被拦下', () => {
    const sample = [
      'private has(permission: string) {',
      '  return this.controller.snapshot?.members',
      '    .find(member => member.id === this.controller.user?.id)',
      '    ?.permissions.includes(permission);',
      '}'
    ].join('\n');
    expect(permissionScan([{ path: 'client/pr-view.ts', text: sample }])).toEqual([
      'client/pr-view.ts:2 读成员列表判定权限，改为按功能判定（feature）'
    ]);
    const twice = `${sample}\n${sample}`;
    expect(permissionScan([{ path: 'client/members-view.ts', text: twice }])).toEqual([
      'client/members-view.ts:7 读成员列表判定权限，改为按功能判定（feature）'
    ]);
  });

  it('表里隐藏或停用的每一行的每条命令都有绕过界面的负例（全栈用例 e2e/shell/role-bypass.spec.ts 的探针表）', () => {
    expect(existsSync(bypassSpec)).toBe(true);
    expect(missingBypass(spaceFeatures, readFileSync(bypassSpec, 'utf8'))).toEqual([]);
  });

  it('负例：表里某一行缺少对应的绕过界面负例时指出是哪一行的哪条命令', () => {
    const spec = readFileSync(bypassSpec, 'utf8').replace(/^\s*'merge › merge':.*$/m, '');
    expect(missingBypass(spaceFeatures, spec)).toEqual(['merge › merge']);
  });
});

describe('三端的所需权限声明逐项相同（AC#6）', () => {
  it('三端 app.config.json 的 spaceAccess 逐项相同（默认模板都不声明）', () => {
    const declared = Object.fromEntries(
      (['react', 'angular', 'vue'] as const).map(app => [
        app,
        (JSON.parse(readFileSync(`${appsRoot}${app}/app.config.json`, 'utf8')) as { spaceAccess?: unknown }).spaceAccess
      ])
    );
    expect(spaceAccessMismatches(declared)).toEqual([]);
  });

  it('D-28：「从本机数据导入」随实体页改版移除，功能权限表里没有这一行，也没有它的入口标识', () => {
    expect(spaceFeatures.map(feature => feature.key)).not.toContain('import-local');
    expect(spaceFeatures.flatMap(feature => feature.entries)).not.toContain('import-local');
  });
});
