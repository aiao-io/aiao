/** 应用页面的默认中文目录。 */
export const pageZhMessages = {
  'asset.category.create': '新建分类',
  'entity.loadFailed': '加载失败',
  'entity.notFound': '未找到实体 {namespace}/{name}，请从左侧导航选择可见实体。',
  'entity.none': '没有可见实体',
  'space.entityBlocked': '先在状态栏的分支芯片里新建或打开一条分支，才能修改工作台里的数据',
  'space.entityReadonly': '你在工作台是{role}：可以浏览，不能新增、编辑或删除。需要修改时请联系工作台的管理员。',
  'space.recordList': '正在只看 {count} 条记录',
  'space.recordListExpired': '这份记录清单已失效，正在显示全部记录',
  'space.showAll': '显示全部',
  'shell.settings': '设置',
  'shell.backToMenu': '返回主菜单',
  'space.emptyTitle': '这个实体还没有记录',
  'space.emptyReadonly': '有编辑权的成员可以添加记录'
} satisfies Record<string, string>;

/** 与中文目录逐键对齐的英文页面目录。 */
export const pageEnMessages: Record<keyof typeof pageZhMessages, string> = {
  'asset.category.create': 'New category',
  'entity.loadFailed': 'Loading failed',
  'entity.notFound': 'Entity {namespace}/{name} was not found. Choose a visible entity from the navigation.',
  'entity.none': 'No visible entities',
  'space.entityBlocked':
    'Create or open a branch from the branch chip in the status bar before changing data in the workbench',
  'space.entityReadonly':
    'You are {role} in the workbench: you can browse but cannot add, edit or delete. Contact a workbench administrator if you need changes.',
  'space.recordList': 'Showing only {count} records',
  'space.recordListExpired': 'This record list has expired; showing all records',
  'space.showAll': 'Show all',
  'shell.settings': 'Settings',
  'shell.backToMenu': 'Back to main menu',
  'space.emptyTitle': 'This entity has no records yet',
  'space.emptyReadonly': 'Members with edit permission can add records'
};
