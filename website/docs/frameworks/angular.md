# Angular 集成

`@aiao/rx-angular` 提供了 Angular 集成，包括服务注入、响应式信号 (Signals) 和指令，让你在 Angular 应用中轻松使用 Aiao。

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-angular @aiao/rx-adapter-wa-sqlite rxjs
```

## 最小可运行步骤

下面五步跑通「注册适配器 → 连接数据库 → 保存 → 查询」。前三步的代码在 Angular、React、Vue 里相同，只有编译配置和文件位置不同；第 4、5 步因框架而异。

### 1. 准备 WASM 与编译选项

- 按[安装与初始化](../getting-started/install.md#wasm-文件)把 `wa-sqlite-async.wasm` 放到 `public/wa-sqlite/`。
- 模型用到装饰器，确认 `tsconfig.json` 的 `compilerOptions` 里打开了 `experimentalDecorators`。

### 2. 定义实体

```typescript
// src/app/entities/Todo.ts
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false }
  ]
})
export class Todo extends EntityBase {
  declare title: string;
  declare completed: boolean;
}
```

`id`、`createdAt`、`updatedAt` 由 `EntityBase` 提供，不用自己声明。

### 3. 注册适配器并连接

`new AiaoRx()` 只登记配置。还要用 `rx.adapter()` 注册适配器，再用 `rx.connect()` 连接数据库，查询和保存才能用：

```typescript
// src/app/rx.ts
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';
import { Todo } from './entities/Todo';

export async function setupRx() {
  const rx = new AiaoRx({
    dbName: 'myapp',
    entities: [Todo],
    sync: { type: SyncType.None, local: { adapter: 'wa-sqlite' } }
  });

  rx.adapter(
    'wa-sqlite',
    db =>
      new AiaoRxAdapterWaSqlite(db, {
        vfs: 'IDBBatchAtomicVFS',
        async: true,
        wasmPath: '/wa-sqlite/wa-sqlite-async.wasm'
      })
  );

  await rx.connect('wa-sqlite');
  return rx;
}
```

三处适配器名要一致：`sync.local.adapter`、`rx.adapter()` 与 `rx.connect()` 都写 `'wa-sqlite'`。换别的存储见[适配器](../adapters/README.md)。

### 4. 连接之后再启动

```typescript
// src/app/app.config.ts
import { ApplicationConfig } from '@angular/core';
import { provideAiaoRx } from '@aiao/rx-angular';
import { setupRx } from './rx';

export const appConfig: ApplicationConfig = {
  providers: [provideAiaoRx(setupRx)]
};
```

`provideAiaoRx` 会等 `setupRx()` 完成再渲染第一个组件，`main.ts` 照旧用 `bootstrapApplication(App, appConfig)`。

### 5. 保存与查询

```typescript
// src/app/todo-list.ts
import { Component } from '@angular/core';
import { useFind } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-list',
  template: `
    <button (click)="add()">添加</button>
    @if (todos.error(); as error) {
      <p>查询失败：{{ error.message }}</p>
    }
    <ul>
      @for (todo of todos.value(); track todo.id) {
        <li>{{ todo.title }}</li>
      }
    </ul>
  `
})
export class TodoListComponent {
  readonly todos = useFind(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  async add() {
    const todo = new Todo();
    todo.title = `待办 ${this.todos.value().length + 1}`;
    await todo.save();
  }
}
```

在根组件的 `imports` 里加上 `TodoListComponent`，模板里写 `<app-todo-list />`。点「添加」，列表马上多一条；刷新页面，数据还在。

## 核心概念

### 提供 Aiao 实例

使用 `provideAiaoRx` 在应用或模块级别提供 Aiao 实例，写法见上面第 4 步的 `app.config.ts`。参数是 `AiaoRxSource` —— 实例、`Promise`，或返回二者之一的工厂；工厂在注入上下文中执行。它只负责注入，不负责注册适配器和连接，这两步写在 `setupRx()` 里。

组件里用 `inject(AiaoRx)` 取同一个实例；`useGet` / `useFind` 会自己注入，不必再包一层服务。

`provideAiaoRx` 自带 app initializer，bootstrap 阶段就会执行工厂并等它完成，因此 `inject(AiaoRx)` 始终同步可用 —— 不需要在应用里再补一个「强制实例化」的初始化器。

### 异步 source

工厂可以是 async 的。桌面/浏览器分流常用这一形态：静态 `import` 会把桌面分支打进 web bundle，`await import()` 才不会。

```typescript
import { provideAiaoRx } from '@aiao/rx-angular';

provideAiaoRx(async () => {
  const { setupDesktop } = await import('./setup-desktop');
  return setupDesktop();
});
```

**初始化器永远不会 reject。** Angular 的 app initializer 一旦 reject 就会中止 bootstrap —— 窗口全白，为这种失败准备的应用内诊断面板反而被失败本身挡在门外。所以创建异常被留到读取时才抛，页面先渲染出来。

读取分两条，区别只有「没就绪该怎么办」：

```typescript
import { useAiaoRx, useAiaoRxOptional } from '@aiao/rx-angular';

const database = useAiaoRx(); // 等价于 inject(AiaoRx)：未就绪抛错，创建失败原样抛出创建异常
const maybe = useAiaoRxOptional(); // 无 provider 或未就绪时返回 undefined，用于渲染 loading 态
```

### 生命周期所有权

**provider 只销毁自己造的东西。** 传工厂或 `Promise`，实例由 provider 等来，注入器销毁时它负责 `destroy()`；传已就绪的实例，它归调用方所有，provider 不碰 —— 否则一个模块级单例会被某个子注入器的销毁顺手断掉，而没有人会去重连。这条规则在 React / Vue 侧逐字相同。

## Hooks API

`@aiao/rx-angular` 提供了一系列基于 Angular Signals 的响应式 Hooks。

### AiaoRxResource 接口

所有 Hooks 返回一个 `AiaoRxResource` 对象，包含以下信号：

```typescript
import type { Signal } from '@angular/core';

interface AiaoRxResource<T> {
  value: Signal<T>; // 查询结果值
  error: Signal<Error | undefined>; // 错误信息
  isLoading: Signal<boolean>; // 加载状态
  isEmpty: Signal<boolean | undefined>; // 是否为空
  hasValue: Signal<boolean>; // 是否有值
}
```

### 基础查询 Hooks

#### useGet

根据 ID 获取单个实体：

```typescript
import { Component, input } from '@angular/core';
import { useGet } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-detail',
  template: `
    @if (isLoading()) {
      <div>加载中...</div>
    } @else if (error()) {
      <div>错误: {{ error()?.message }}</div>
    } @else if (!todo()) {
      <div>未找到</div>
    } @else {
      <div>{{ todo()?.title }}</div>
    }
  `
})
export class TodoDetailComponent {
  id = input.required<Todo['id']>();

  private resource = useGet(Todo, () => this.id());

  todo = this.resource.value;
  isLoading = this.resource.isLoading;
  error = this.resource.error;
}
```

#### useFindOne

查找符合条件的第一个实体：

```typescript
import { Component, input } from '@angular/core';
import { useFindOne } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-latest-todo',
  template: `
    @if (isLoading()) {
      <div>加载中...</div>
    } @else {
      <div>{{ todo()?.title || '没有未完成的待办' }}</div>
    }
  `
})
export class LatestTodoComponent {
  private resource = useFindOne(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  todo = this.resource.value;
  isLoading = this.resource.isLoading;
}
```

#### useFindOneOrFail

类似 `useFindOne`，但找不到时会抛出错误：

```typescript
import { Component, input } from '@angular/core';
import { useFindOneOrFail } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-required-todo',
  template: `
    @if (error()) {
      <div>未找到匹配的待办事项</div>
    } @else {
      <div>{{ todo()?.title }}</div>
    }
  `
})
export class RequiredTodoComponent {
  title = input.required<string>();

  private resource = useFindOneOrFail(Todo, () => ({
    where: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: this.title() }] }
  }));

  todo = this.resource.value;
  error = this.resource.error;
}
```

#### useFind

查找多个符合条件的实体：

```typescript
import { Component, input } from '@angular/core';
import { useFind } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-list',
  template: `
    @if (isLoading()) {
      <div>加载中...</div>
    } @else if (isEmpty()) {
      <div>暂无待办事项</div>
    } @else {
      <ul>
        @for (todo of todos(); track todo.id) {
          <li>{{ todo.title }}</li>
        }
      </ul>
    }
  `
})
export class TodoListComponent {
  private resource = useFind(Todo, {
    where: {
      combinator: 'and',
      rules: [{ field: 'completed', operator: '=', value: false }]
    },
    orderBy: [{ field: 'createdAt', sort: 'desc' }],
    limit: 20
  });

  todos = this.resource.value;
  isLoading = this.resource.isLoading;
  isEmpty = this.resource.isEmpty;
}
```

#### useFindAll

查找所有实体：

```typescript
import { Component, input } from '@angular/core';
import { useFindAll } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-all-todos',
  template: `
    @if (isLoading()) {
      <div>加载中...</div>
    } @else {
      <ul>
        @for (todo of todos(); track todo.id) {
          <li>{{ todo.title }}</li>
        }
      </ul>
    }
  `
})
export class AllTodosComponent {
  private resource = useFindAll(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  todos = this.resource.value;
  isLoading = this.resource.isLoading;
}
```

#### useCount

统计符合条件的实体数量：

```typescript
import { Component, input } from '@angular/core';
import { useCount } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-stats',
  template: `
    <div>
      <p>总计: {{ totalCount() }}</p>
      <p>已完成: {{ completedCount() }}</p>
      <p>未完成: {{ pendingCount() }}</p>
    </div>
  `
})
export class TodoStatsComponent {
  totalCount = useCount(Todo, { where: { combinator: 'and', rules: [] } }).value;
  completedCount = useCount(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: true }] }
  }).value;
  pendingCount = useCount(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] }
  }).value;
}
```

#### useFindByCursor

基于游标的分页查询，适合无限滚动与稳定翻页（不依赖 `offset`，而是以某条实体作为游标定位）：

```typescript
import { Component, input } from '@angular/core';
import { useFindByCursor } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-page',
  template: `
    @if (isLoading()) {
      <div>加载中...</div>
    } @else {
      <ul>
        @for (todo of todos(); track todo.id) {
          <li>{{ todo.title }}</li>
        }
      </ul>
    }
  `
})
export class TodoPageComponent {
  after = input<Todo>();

  private resource = useFindByCursor(Todo, () => ({
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }],
    after: this.after(),
    limit: 20
  }));

  todos = this.resource.value;
  isLoading = this.resource.isLoading;
}
```

#### useRepositoryQuery

底层通用查询 hook：其他查询 hook（`useFind`、`useCount` 等）都构建于其上。当内建 hook 不能覆盖某个仓库方法时，用它直接驱动任意仓库查询方法并订阅结果：

```typescript
import { Component } from '@angular/core';
import { useRepositoryQuery } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-custom-query',
  template: `<span>{{ todos().length }} 项</span>`
})
export class CustomQueryComponent {
  // 参数：实体、仓库方法名、默认值、查询选项
  todos = useRepositoryQuery<typeof Todo, unknown, Todo[]>(Todo, 'find', [], {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] }
  }).value;
}
```

### 无限滚动

`useInfiniteScroll` 通过仓库的 `findByCursor` 加载页面，返回 signal 资源（与 React / Vue 同名同形），随注入上下文自动释放：

```typescript
import { Component } from '@angular/core';
import { useInfiniteScroll } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-list',
  template: `
    @for (todo of todos.value(); track todo.id) {
      <li>{{ todo.title }}</li>
    }
    @if (todos.isLoading()) {
      <p>加载中...</p>
    }
    @if (todos.isEmpty()) {
      <p>暂无待办事项</p>
    }
    @if (todos.hasMore()) {
      <button (click)="todos.loadMore()">加载更多</button>
    }
  `
})
export class TodoListComponent {
  readonly todos = useInfiniteScroll(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [
      { field: 'createdAt', sort: 'desc' },
      { field: 'id', sort: 'asc' }
    ],
    limit: 50
  });
}
```

`loadMore()` 在加载中或没有下一页时不会重复请求。`refresh()` 会取消现有页面订阅并从第一页重新加载。

### 树结构 Hooks

用于查询树形结构的实体（使用 `@TreeEntity` 定义）。这些查询的参数类型来自[客户端代码生成](../client-generator.md)产出的实体类型；用手写的实体类，编译时就会报错。

> 这四个来自独立包 `@aiao/rx-plugin-tree-angular`，不在 `@aiao/rx-angular` 里。库侧还需 `rx.use(aiaoRxPluginTree)`，见[树结构拆包](../migration/tree-split.md)。

#### useFindDescendants

查找所有后代节点：

```typescript
import { Component, input } from '@angular/core';
import { useFindDescendants } from '@aiao/rx-plugin-tree-angular';
import { Menu } from './entities/Menu';

@Component({
  selector: 'app-menu-tree',
  template: `
    @if (isLoading()) {
      <div>加载中...</div>
    } @else {
      <ul>
        @for (item of descendants(); track item.id) {
          <li>{{ item.name }}</li>
        }
      </ul>
    }
  `
})
export class MenuTreeComponent {
  rootId = input.required<Menu['id']>();

  private resource = useFindDescendants(Menu, () => ({
    entityId: this.rootId(),
    level: 3 // 查询深度
  }));

  descendants = this.resource.value;
  isLoading = this.resource.isLoading;
}
```

#### useCountDescendants

统计后代节点数量：

```typescript
import { Component, input } from '@angular/core';
import { useCountDescendants } from '@aiao/rx-plugin-tree-angular';
import { Menu } from './entities/Menu';

@Component({
  selector: 'app-menu-item-count',
  template: `<span>子项数量: {{ count() }}</span>`
})
export class MenuItemCountComponent {
  id = input.required<Menu['id']>();

  count = useCountDescendants(Menu, () => ({ entityId: this.id() })).value;
}
```

#### useFindAncestors

查找所有祖先节点：

```typescript
import { Component, input } from '@angular/core';
import { useFindAncestors } from '@aiao/rx-plugin-tree-angular';
import { Menu } from './entities/Menu';

@Component({
  selector: 'app-breadcrumb',
  template: `
    <nav>
      @for (item of ancestors(); track item.id; let i = $index) {
        @if (i > 0) {
          >
        }
        <span>{{ item.name }}</span>
      }
    </nav>
  `
})
export class BreadcrumbComponent {
  currentId = input.required<Menu['id']>();

  ancestors = useFindAncestors(Menu, () => ({
    entityId: this.currentId()
  })).value;
}
```

#### useCountAncestors

统计祖先节点数量：

```typescript
import { Component, input } from '@angular/core';
import { useCountAncestors } from '@aiao/rx-plugin-tree-angular';
import { Menu } from './entities/Menu';

@Component({
  selector: 'app-menu-level',
  template: `<span>层级: {{ level() }}</span>`
})
export class MenuLevelComponent {
  id = input.required<Menu['id']>();

  level = useCountAncestors(Menu, () => ({ entityId: this.id() })).value;
}
```

### 图结构 Hooks

用于查询图形结构的实体（使用 `@GraphEntity` 定义）。这些查询的参数类型来自[客户端代码生成](../client-generator.md)产出的实体类型；用手写的实体类，编译时就会报错。

> 这三个来自独立包 `@aiao/rx-plugin-graph-angular`，不在 `@aiao/rx-angular` 里。库侧还需 `rx.use(aiaoRxPluginGraph)`，见[图绑定拆包](../migration/graph-bindings-split.md)。

#### useGraphNeighbors

查找图结构中的邻接节点：

```typescript
import { Component, input } from '@angular/core';
import { useGraphNeighbors } from '@aiao/rx-plugin-graph-angular';
import { UserNode } from './entities/UserNode';

@Component({
  selector: 'app-friends-list',
  template: `
    @if (isLoading()) {
      <div>加载中...</div>
    } @else {
      <ul>
        @for (neighbor of neighbors(); track neighbor.node.id) {
          <li>{{ neighbor.node.name }} (距离: {{ neighbor.level }})</li>
        }
      </ul>
    }
  `
})
export class FriendsListComponent {
  userId = input.required<UserNode['id']>();

  private resource = useGraphNeighbors(UserNode, () => ({
    entityId: this.userId(),
    level: 2, // 查询 2 跳邻居
    direction: 'both' as const // 双向查询
  }));

  neighbors = this.resource.value;
  isLoading = this.resource.isLoading;
}
```

#### useCountNeighbors

统计邻接节点数量：

```typescript
import { Component, input } from '@angular/core';
import { useCountNeighbors } from '@aiao/rx-plugin-graph-angular';
import { UserNode } from './entities/UserNode';

@Component({
  selector: 'app-friend-count',
  template: `<span>好友数量: {{ count() }}</span>`
})
export class FriendCountComponent {
  id = input.required<UserNode['id']>();

  count = useCountNeighbors(UserNode, () => ({
    entityId: this.id(),
    level: 1,
    direction: 'out' as const
  })).value;
}
```

#### useGraphPaths

查找图结构中两个节点之间的路径：

```typescript
import { Component, input } from '@angular/core';
import { useGraphPaths } from '@aiao/rx-plugin-graph-angular';
import { UserNode } from './entities/UserNode';

@Component({
  selector: 'app-connection-paths',
  template: `
    @if (isLoading()) {
      <div>查找路径中...</div>
    } @else if (isEmpty()) {
      <div>没有找到连接路径</div>
    } @else {
      <div>
        <h3>找到 {{ paths().length }} 条路径</h3>
        @for (path of paths(); track $index) {
          <div class="path">
            <span>路径长度: {{ path.nodes.length }}</span>
            <span>总权重: {{ path.totalWeight }}</span>
            <div>
              @for (node of path.nodes; track node.id; let i = $index) {
                @if (i > 0) {
                  →
                }
                {{ node.name }}
              }
            </div>
          </div>
        }
      </div>
    }
  `
})
export class ConnectionPathsComponent {
  fromId = input.required<UserNode['id']>();
  toId = input.required<UserNode['id']>();

  private resource = useGraphPaths(UserNode, () => ({
    fromId: this.fromId(),
    toId: this.toId(),
    maxDepth: 5,
    direction: 'both' as const
  }));

  paths = this.resource.value;
  isLoading = this.resource.isLoading;
  isEmpty = this.resource.isEmpty;
}
```

## 动态选项

所有 Hooks 都支持函数式选项，可以基于信号动态计算查询参数：

```typescript
import { Component, signal } from '@angular/core';
import { useFind } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-dynamic-todo-list',
  template: `
    <input [value]="filter()" (input)="filter.set($any($event.target).value)" />
    <ul>
      @for (todo of todos(); track todo.id) {
        <li>{{ todo.title }}</li>
      }
    </ul>
  `
})
export class DynamicTodoListComponent {
  filter = signal('');

  private resource = useFind(Todo, () => ({
    where: {
      combinator: 'and',
      rules: [{ field: 'title', operator: 'contains', value: this.filter() }]
    }
  }));

  todos = this.resource.value;
}
```

当 `filter` 信号变化时，Hook 会自动重新订阅并更新数据。

## 变更检测指令

`AiaoRxEntityChangeDirective` 可以自动触发变更检测：

```typescript
import { Component, input } from '@angular/core';
import { AiaoRxEntityChangeDirective } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-item',
  standalone: true,
  imports: [AiaoRxEntityChangeDirective],
  template: `
    <div [rxChangeDetector]="todo()">
      <h3>{{ todo().title }}</h3>
      <p>完成状态: {{ todo().completed }}</p>
    </div>
  `
})
export class TodoItemComponent {
  todo = input.required<Todo>();
}
```

当实体数据变化时，指令会自动触发 Angular 的变更检测。

## 完整示例

`app.config.ts`、`setupRx()` 与 `Todo` 沿用[最小可运行步骤](#最小可运行步骤)里的写法。

```typescript
import { Component, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { useFind, useCount } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

type FilterType = 'all' | 'active' | 'completed';

@Component({
  selector: 'app-todo-app',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="todo-app">
      <h1>待办事项 ({{ activeCount() }}/{{ totalCount() }})</h1>

      <div class="todo-input">
        <input [(ngModel)]="newTodoTitle" (keyup.enter)="handleAdd()" placeholder="添加新待办..." />
        <button (click)="handleAdd()">添加</button>
      </div>

      <div class="filters">
        <button [class.active]="filter() === 'all'" (click)="filter.set('all')">全部</button>
        <button [class.active]="filter() === 'active'" (click)="filter.set('active')">未完成</button>
        <button [class.active]="filter() === 'completed'" (click)="filter.set('completed')">已完成</button>
      </div>

      @if (isLoading()) {
        <div>加载中...</div>
      } @else {
        <ul class="todo-list">
          @for (todo of todos(); track todo.id) {
            <li class="todo-item">
              <input [checked]="todo.completed" (change)="handleToggle(todo)" type="checkbox" />
              <span [class.completed]="todo.completed">
                {{ todo.title }}
              </span>
              <button (click)="handleDelete(todo)">删除</button>
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: [
    `
      .todo-app {
        max-width: 600px;
        margin: 0 auto;
        padding: 20px;
      }

      .todo-input {
        display: flex;
        gap: 10px;
        margin-bottom: 20px;
      }

      .todo-input input {
        flex: 1;
        padding: 8px;
        border: 1px solid #ddd;
        border-radius: 4px;
      }

      .filters {
        display: flex;
        gap: 10px;
        margin-bottom: 20px;
      }

      .filters button {
        padding: 8px 16px;
        border: 1px solid #ddd;
        background: white;
        border-radius: 4px;
        cursor: pointer;
      }

      .filters button.active {
        background: #007bff;
        color: white;
        border-color: #007bff;
      }

      .todo-list {
        list-style: none;
        padding: 0;
      }

      .todo-item {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px;
        border-bottom: 1px solid #eee;
      }

      .todo-item span {
        flex: 1;
      }

      .todo-item span.completed {
        text-decoration: line-through;
        color: #999;
      }

      .todo-item button {
        padding: 4px 8px;
        background: #dc3545;
        color: white;
        border: none;
        border-radius: 4px;
        cursor: pointer;
      }
    `
  ]
})
export class TodoAppComponent {
  filter = signal<FilterType>('all');
  newTodoTitle = '';

  private todosResource = useFind(Todo, () => ({
    where: {
      combinator: 'and',
      rules:
        this.filter() === 'all' ? [] : [{ field: 'completed', operator: '=', value: this.filter() === 'completed' }]
    },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  }));

  todos = this.todosResource.value;
  isLoading = this.todosResource.isLoading;

  totalCount = useCount(Todo, { where: { combinator: 'and', rules: [] } }).value;
  activeCount = useCount(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] }
  }).value;

  async handleAdd() {
    if (!this.newTodoTitle.trim()) return;

    const todo = new Todo();
    todo.title = this.newTodoTitle;
    await todo.save();

    this.newTodoTitle = '';
  }

  async handleToggle(todo: Todo) {
    todo.completed = !todo.completed;
    await todo.save();
  }

  async handleDelete(todo: Todo) {
    await todo.remove();
  }
}
```

## 类型安全

返回值的类型由实体类推断。查询条件里的字段名与操作符，只有用[客户端代码生成](../client-generator.md)产出的实体类型时才会检查；手写的实体类写错了，要到执行查询时才报错。树和图的查询例外：手写的实体类直接过不了类型检查。

```typescript
import { useFind, useGet } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

// TypeScript 会自动推断 todo 的类型为 Signal<Todo | undefined>
const { value: todo } = useGet(Todo, '00000000-0000-4000-8000-000000000001');

// todos 是 Todo 数组；用生成的实体类型时，写错字段名或操作符会报类型错误
const { value: todos } = useFind(Todo, {
  where: {
    combinator: 'and',
    rules: [
      { field: 'title', operator: 'contains', value: 'test' },
      { field: 'completed', operator: '=', value: true }
    ]
  },
  orderBy: [{ field: 'createdAt', sort: 'desc' }]
});
```

## 性能优化

### 使用 computed 优化查询选项

```typescript
import { Component, signal, computed } from '@angular/core';
import { useFind } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-optimized-list',
  template: `...`
})
export class OptimizedListComponent {
  filter = signal('');

  private options = computed(() => ({
    where: {
      combinator: 'and',
      rules: [{ field: 'title', operator: 'contains', value: this.filter() }]
    }
  }));

  private resource = useFind(Todo, this.options);
  todos = this.resource.value;
}
```

### OnPush 变更检测策略

与 Signals 配合使用 OnPush 策略以获得最佳性能：

```typescript
import { Component, ChangeDetectionStrategy } from '@angular/core';
import { useFind } from '@aiao/rx-angular';
import { Todo } from './entities/Todo';

@Component({
  selector: 'app-todo-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (todo of todos(); track todo.id) {
      <div>{{ todo.title }}</div>
    }
  `
})
export class TodoListComponent {
  todos = useFind(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  }).value;
}
```

## 注意事项

1. **生命周期管理**：Hooks 会自动管理订阅的生命周期，在组件销毁时自动取消订阅
2. **Signals 响应式**：所有返回的属性都是 Angular Signals，可以直接在模板中使用
3. **错误处理**：始终检查 `error()` 信号来处理查询错误
4. **加载状态**：使用 `isLoading()` 来显示加载状态
5. **空状态**：使用 `isEmpty()` 来判断查询结果是否为空
6. **变更检测**：使用 OnPush 策略和 Signals 可以获得最佳性能
7. **函数式选项**：使用函数式选项或 `computed` 来创建动态查询

## 参考

- [模型定义](../model-definition/)
- [模型查询 - findOne](../model-query/findOne.md)
- [模型查询 - find](../model-query/find.md)
- [客户端生成](../client-generator.md)
