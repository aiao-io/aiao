import { AiaoRx } from '@aiao/rx';
import { inject } from '@angular/core';
import { CanActivateFn, Route, UrlMatcher, UrlSegment } from '@angular/router';
import { connectLocalAdapter } from './rx/db-connection';

/**
 * 进入 `/search` 之前先把本地适配器连上。
 *
 * @remarks
 * rx-plugin-search 声明 `inject: ['adapter:local']`（US-015）：宿主要等本地适配器的引导链
 * （迁移、建表、索引）跑完才调 `install()`。搜索页在字段初始化里**同步**调用 `db.search()`，
 * 深链直接进来时连接尚未建立，组件构造就会抛「plugin is not installed」。
 *
 * 别的页面不需要这道门：它们的首次查询会经适配器 `ready()` 回到 `connect()`，自然把连接带起来。
 * `connect()` 自带去重，重复进入本路由不会重复连接。
 * 连不上时导航被拒，失败由 {@link connectLocalAdapter} 登记、应用壳显示。
 */
const connectBeforeEnter: CanActivateFn = async () => {
  await connectLocalAdapter(inject(AiaoRx));
  return true;
};

/**
 * 路由器解析 URL 时已把每段解码过一次（页面按段 `encodeURIComponent` 拼 URL），这里直接取段值。
 * 再解码一次会让含字面 `%` 的目录名抛 `URIError`、字面 `%2F` 变成两层目录。
 */
const joinSegments = (segments: UrlSegment[]): string => {
  const rest = segments
    .slice(1)
    .map(s => s.path)
    .join('/');
  return rest ? `/${rest}/` : '/';
};

const opfsMatcher: UrlMatcher = (segments: UrlSegment[]) => {
  if (!segments.length || segments[0].path !== 'opfs') return null;

  const opfsPath = joinSegments(segments);

  return {
    consumed: segments,
    posParams: { opfsPath: new UrlSegment(opfsPath, {}) }
  };
};

const storageMatcher: UrlMatcher = (segments: UrlSegment[]) => {
  if (!segments.length || segments[0].path !== 'storage') return null;

  const storagePath = joinSegments(segments);

  return {
    consumed: segments,
    posParams: { storagePath: new UrlSegment(storagePath, {}) }
  };
};

export const appRoutes: Route[] = [
  {
    path: 'home',
    loadComponent: () => import('./pages/home/home.page')
  },
  {
    path: 'i18n',
    loadComponent: () => import('./pages/i18n/i18n.page')
  },
  {
    path: 'search',
    canActivate: [connectBeforeEnter],
    loadComponent: () => import('./pages/search/search.page')
  },
  {
    path: 'board',
    loadComponent: () => import('./pages/board/board.page')
  },
  {
    path: 'todo',
    loadComponent: () => import('@modules/angular-todo/todo-page')
  },
  {
    path: 'todo-cursor',
    loadComponent: () => import('@modules/angular-todo/todo-cursor-page')
  },
  {
    path: 'workspace',
    loadComponent: () => import('./pages/workspace/workspace.page')
  },
  {
    path: 'menu-simple',
    loadComponent: () => import('./pages/menu/tree-menu-simple/tree-menu-simple.page')
  },
  {
    path: 'menu-virtual',
    loadComponent: () => import('./pages/menu/tree-menu-virtual/tree-menu-virtual.page')
  },
  {
    path: 'menu-lazy',
    loadComponent: () => import('./pages/menu/tree-menu-lazy/tree-menu-lazy.page')
  },
  {
    path: 'ag-grid',
    loadComponent: () => import('./pages/ag-grid/ag-grid.page')
  },
  {
    // 实体浏览壳页：左侧实体目录 + 右侧列表（dashboard 同款两栏布局）
    path: 'entities',
    loadComponent: () => import('./pages/entity/entity.page'),
    children: [
      {
        path: ':namespace/:name',
        loadComponent: () => import('./pages/entity/entity-list.page')
      }
    ]
  },
  {
    path: 'entities/:namespace/:name/:entityId',
    loadComponent: () => import('./pages/entity/entity-detail.page')
  },
  {
    path: 'headless',
    loadComponent: () => import('./pages/headless/headless.page')
  },
  {
    path: 'code-editor',
    loadComponent: () => import('./pages/code-editor/code-editor.page')
  },
  {
    path: 'generator',
    loadComponent: () => import('./pages/generator/generator.page')
  },
  {
    path: 'file-manager-simple',
    loadComponent: () => import('./pages/file-manager/file-manager-simple/file-manager-simple.page')
  },
  {
    path: 'file-manager-virtual',
    loadComponent: () => import('./pages/file-manager/file-manager-virtual/file-manager-virtual.page')
  },
  {
    path: 'file-manager-lazy',
    loadComponent: () => import('./pages/file-manager/file-manager-lazy/file-manager-lazy.page')
  },
  {
    path: 'file-manager',
    redirectTo: 'file-manager-simple',
    pathMatch: 'full'
  },
  {
    // 与 /search 同一道门：面板初始化就调 `workingTree.status()`，深链进来时连接还没建立。
    path: 'working-tree',
    canActivate: [connectBeforeEnter],
    loadComponent: () => import('./pages/working-tree/working-tree.page')
  },
  {
    matcher: storageMatcher,
    loadComponent: () => import('./pages/storage/storage.page')
  },
  {
    path: 'remote-cache',
    loadComponent: () => import('./pages/remote-cache/remote-cache.page')
  },
  {
    matcher: opfsMatcher,
    loadComponent: () => import('./pages/opfs/opfs.page')
  },
  {
    path: 'encrypted',
    loadComponent: () => import('./pages/encrypted/encrypted.page')
  },
  {
    // 导入 e2e 失败现场归档（US-909 阶段 B）：不用应用自己的库，不经 connectLocalAdapter
    path: 'failure-archive',
    loadComponent: () => import('./pages/failure-archive/failure-archive.page')
  },
  {
    // 多标签页共用主检出位的 e2e 承载页（US-325）：不用应用自己的库，按 `?db=` 开主线程 IndexedDB 连接
    path: 'multi-tab',
    loadComponent: () => import('./pages/multi-tab/multi-tab.page')
  },
  {
    // 录制回放（US-909 阶段 C）：点 commit 标记要调 `workingTree.restore()`，深链进来时先把连接带起来
    path: 'replay',
    canActivate: [connectBeforeEnter],
    loadComponent: () => import('./pages/replay/replay.page')
  },
  {
    path: '**',
    redirectTo: 'home',
    pathMatch: 'full'
  }
];
