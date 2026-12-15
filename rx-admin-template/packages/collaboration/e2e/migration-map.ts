/**
 * 协作用例与 testid 的迁移清单（ADMIN-US-228）：阶段 1 之前就有的用例与标识各自的去向。清单校验在
 * `tests/e2e-migration.spec.ts`：现有标题全覆盖、标为保留的在迁移后的用例里找得到、仓库里没有跳过或待修的用例、
 * 标为下线的标识在三端源码与用例里都找不到、保留与接替用的标识都还在。
 *
 * 承载的旧 AC 不在这里另存：旧 AC 与用例的对应只在 ADMIN-US-269 的对照表（`requirements/ac-continuity.md`）里，
 * 经迁移后的标题反查。之后的故事新增的用例与标识登记在 ADMIN-US-227 的 testid 契约里，不进本清单。
 */

/** 一条现有用例的去向。 */
export type CaseFate =
  /** 保留并改写：`title` 是迁移后的标题（标题不变时与原标题相同） */
  | { readonly fate: 'keep'; readonly file: string; readonly title: string; readonly by: string }
  /** 由某条新 AC 的用例接替 */
  | { readonly fate: 'replaced'; readonly file: string; readonly replacedBy: string; readonly by: string }
  /** 下线 */
  | { readonly fate: 'retired'; readonly file: string; readonly reason: string; readonly by: string };

/** 一个现有标识的去向。 */
export type TestIdFate =
  /** 保留（含换位置）：`where` 写明现在在哪 */
  | { readonly fate: 'keep'; readonly where: string; readonly by: string }
  /** 改名 */
  | { readonly fate: 'renamed'; readonly to: string; readonly by: string }
  /** 下线并由新锚点接替（`to` 里的每一个都必须还在） */
  | { readonly fate: 'replaced'; readonly to: readonly string[]; readonly by: string }
  /** 下线 */
  | { readonly fate: 'retired'; readonly by: string };

/** 用例迁移清单：键是阶段 1 之前的用例标题。 */
export const caseMigrations: Readonly<Record<string, CaseFate>> = {
  '真实身份、任务保存、离线同步、非作者审批和原子合并': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '真实身份、分支保存、推送、非作者审批与原子合并',
    by: 'ADMIN-US-228'
  },
  '对话框里没保存的输入：面板单独标出、同步被拦下、离开页面前提示，取消对话框后消失（ADMIN-US-205 AC#5）': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '对话框里没保存的输入：单独标出、推送被拦下、离开页面前提示，取消对话框后消失（ADMIN-US-205 AC#5）',
    by: 'ADMIN-US-229'
  },
  '离线冷启动只恢复有效授权上下文；过期和退出会锁定保留的草稿': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '离线冷启动只恢复有效授权的空间；过期和退出会锁定保留的修改',
    by: 'ADMIN-US-237'
  },
  '错误账号不能消费邀请；验证码不可重复登录': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '错误账号不能消费邀请；验证码不可重复登录',
    by: 'ADMIN-US-228'
  },
  '匿名资产只在预览确认后复制到任务，原库与共享分支均保持原样': {
    fate: 'retired',
    file: 'e2e/collaboration.spec.ts',
    reason: 'D-28：「从本机数据导入…」随实体页改版移除；移除回归见 e2e/shell/local-import-removed.spec.ts',
    by: 'ADMIN-US-238'
  },
  '语言切换保留未保存输入，产品文案与用户数据分离': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '语言切换保留未保存输入，产品文案与用户数据分离',
    by: 'ADMIN-US-228'
  },
  '跨设备分叉另存后可恢复原任务远端，两个版本均保留': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '跨设备分叉另存为新分支后原分支跟上云端，两边的版本均保留',
    by: 'ADMIN-US-238'
  },
  '两阶段审批、在线成员和越权合并拒绝': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '两阶段审批、在线成员和越权合并拒绝',
    by: 'ADMIN-US-228'
  },
  '双团队切换保留本机任务并隔离查询、通知与在线成员': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title:
      '留在工作台（本机数据已下线，ADMIN-US-267）：账号菜单没有本机数据入口，未推送的修改都在；另一个标签页始终停在工作台；关闭工作台的标签页后在线成员不显示过期位置；跨团队读取经 RLS 返回空（ADMIN-US-237 AC#3）',
    by: 'ADMIN-US-237'
  },
  '六项权限独立生效，指定审核人与并行人数门槛不能绕过': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '六项权限独立生效，指定审核人与并行人数门槛不能绕过',
    by: 'ADMIN-US-228'
  },
  'Broadcast 驱动刷新：他人的 PR、成员、讨论与通知不点刷新即出现（ADMIN-US-219）': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: 'Broadcast 驱动刷新：他人的变更请求、成员、讨论与通知不点刷新即出现（ADMIN-US-219）',
    by: 'ADMIN-US-228'
  },
  'Presence 显示在线成员与查看位置，离开后消失，不写数据库（ADMIN-US-219）': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: 'Presence 显示在线成员与查看位置，离开后消失，不写数据库（ADMIN-US-219）',
    by: 'ADMIN-US-228'
  },
  '撤权：被撤成员立即从在线列表消失并锁定，令牌刷新与重新加入时频道被 Realtime 拒绝（ADMIN-US-219）': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '撤权：被撤成员立即从在线列表消失并锁定，令牌刷新与重新加入时频道被 Realtime 拒绝（ADMIN-US-219）',
    by: 'ADMIN-US-228'
  },
  'Realtime 断开期间页面照常可用，恢复后按修订号补齐变化（ADMIN-US-219 AC#7）': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: 'Realtime 断开期间页面照常可用，恢复后按修订号补齐变化（ADMIN-US-219 AC#7）',
    by: 'ADMIN-US-230'
  },
  '跨设备续作：第二台设备导入同一任务，提交 ID、父链与作者与服务端一致，之后的提交接在原提交之后（ADMIN-US-221 AC#1）':
    {
      fate: 'keep',
      file: 'e2e/collaboration.spec.ts',
      title:
        '跨设备续作：第二台设备取回同一分支，版本 ID、父链与作者与服务端一致，之后的版本接在原版本之后（ADMIN-US-221 AC#1）',
      by: 'ADMIN-US-249'
    },
  '放弃草稿：列表与表单立即回到任务头的数据，不残留已放弃的编辑（ADMIN-US-221 AC#3）': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '放弃修改：列表与表单立即回到分支上次存成的版本，不残留已放弃的编辑（ADMIN-US-221 AC#3）',
    by: 'ADMIN-US-238'
  },
  '恢复历史版本：形成未提交改动，同步、审批后合并，共享头只前进、历史保留（ADMIN-US-221 AC#5、ADMIN-US-213）': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '恢复历史版本：形成分支上的修改，推送、审批后合并，主干只前进、历史保留（ADMIN-US-221 AC#5、ADMIN-US-213）',
    by: 'ADMIN-US-228'
  },
  '团队库经标准适配器读授权快照：编辑者照常写入、连接只调授权函数；任务打开期间降为只读，不刷新页面即锁定（ADMIN-US-224 AC#1、AC#2、AC#6）':
    {
      fate: 'keep',
      file: 'e2e/collaboration.spec.ts',
      title:
        '空间库经标准适配器读授权快照：编辑者照常写入、连接只调授权函数；分支打开期间降为只读，不刷新页面即收起写入口、留在这条分支（ADMIN-US-224 AC#1、AC#2、AC#6，降权一半按 ADMIN-US-233 AC#1）',
      by: 'ADMIN-US-228'
    },
  '授权快照还没取到时写入口全关、联网取到即放开；断网冷启动沿用上次在线取到的快照（ADMIN-US-224 AC#3、AC#4）': {
    fate: 'keep',
    file: 'e2e/collaboration.spec.ts',
    title: '授权快照还没取到时写入口全关、联网取到即放开；断网冷启动沿用上次在线取到的快照（ADMIN-US-224 AC#3、AC#4）',
    by: 'ADMIN-US-228'
  },
  'review-date-import: anonymous records with persisted dates can be previewed': {
    fate: 'retired',
    file: 'e2e/date-import.spec.ts',
    reason:
      'D-28：「从本机数据导入…」随实体页改版移除，带日期记录的导入预览一并下线；移除回归见 e2e/shell/local-import-removed.spec.ts',
    by: 'ADMIN-US-238'
  }
};

/** testid 与 data 属性的迁移清单：键是阶段 1 之前用例里用到的标识（data 属性写成 `data-*`）。 */
export const testIdMigrations: Readonly<Record<string, TestIdFate>> = {
  'account-menu': { fate: 'keep', where: '外壳顶栏的账号菜单', by: 'ADMIN-US-228' },
  presence: { fate: 'keep', where: '变更请求页页眉（ADMIN-US-265 起带人数、头像与所在分支）', by: 'ADMIN-US-228' },
  'entity-write-blocked': { fate: 'keep', where: '实体页上方', by: 'ADMIN-US-228' },
  'data-commit-id': { fate: 'keep', where: '历史分区与变更请求的版本页签', by: 'ADMIN-US-228' },
  'data-author-id': { fate: 'keep', where: '讨论评论；拉取结果的 pull-version 行', by: 'ADMIN-US-228' },
  'data-user-id': { fate: 'keep', where: '在线成员行', by: 'ADMIN-US-228' },
  'data-unsaved-input': { fate: 'keep', where: '实体页根元素', by: 'ADMIN-US-238' },
  'data-offline-ready': { fate: 'keep', where: '工作台布局根元素', by: 'ADMIN-US-237' },
  // 团队切换器在空间方向改名为空间切换器，D-25 废除空间后整个下线（一个部署一个工作台，ADMIN-US-237）
  'team-switcher': { fate: 'retired', by: 'ADMIN-US-237' },
  'data-task-state': { fate: 'replaced', to: ['branch-chip', 'data-branch-state'], by: 'ADMIN-US-249' },
  'data-local-head': { fate: 'replaced', to: ['sync-result', 'data-branch-head'], by: 'ADMIN-US-229' },
  'data-remote-head': {
    fate: 'replaced',
    to: ['sync-result', 'data-main-head', 'pull-version', 'data-version-id'],
    by: 'ADMIN-US-230'
  },
  'team-editor': { fate: 'retired', by: 'ADMIN-US-238' },
  'collaboration-nav-link': { fate: 'retired', by: 'ADMIN-US-237' }
};
