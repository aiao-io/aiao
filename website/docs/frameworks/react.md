# React 集成

`@aiao/rx-react` 提供了 React 集成，包括 Context Provider 和一系列响应式 Hooks，让你在 React 应用中轻松使用 Aiao。

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-react @aiao/rx-adapter-wa-sqlite rxjs
```

## 最小可运行步骤

下面五步跑通「注册适配器 → 连接数据库 → 保存 → 查询」。前三步的代码在 Angular、React、Vue 里相同，只有编译配置和文件位置不同；第 4、5 步因框架而异。

### 1. 准备 WASM 与编译选项

- 按[安装与初始化](../getting-started/install.md#wasm-文件)把 `wa-sqlite-async.wasm` 放到 `public/wa-sqlite/`。
- 模型用到装饰器，在 `tsconfig` 的 `compilerOptions` 里打开 `experimentalDecorators`（Vite 模板改 `tsconfig.app.json`）。
- 在 `vite.config.ts` 里加上 `optimizeDeps: { exclude: ['@aiao/rx-adapter-wa-sqlite'] }`。

### 2. 定义实体

```typescript
// src/entities/Todo.ts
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
// src/rx.ts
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

### 4. 连接之后再渲染

```tsx
// src/main.tsx
import { AiaoRxProvider } from '@aiao/rx-react';
import { createRoot } from 'react-dom/client';
import { setupRx } from './rx';
import { TodoList } from './TodoList';

const rx = await setupRx();

createRoot(document.getElementById('root')!).render(
  <AiaoRxProvider db={rx}>
    <TodoList />
  </AiaoRxProvider>
);
```

### 5. 保存与查询

```tsx
// src/TodoList.tsx
import { useFind } from '@aiao/rx-react';
import { Todo } from './entities/Todo';

export function TodoList() {
  const todos = useFind(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  const add = async () => {
    const todo = new Todo();
    todo.title = `待办 ${todos.value.length + 1}`;
    await todo.save();
  };

  return (
    <>
      <button onClick={add}>添加</button>
      {todos.error && <p>查询失败：{todos.error.message}</p>}
      <ul>
        {todos.value.map(todo => (
          <li key={todo.id}>{todo.title}</li>
        ))}
      </ul>
    </>
  );
}
```

点「添加」，列表马上多一条；刷新页面，数据还在。

## 核心概念

### AiaoRxProvider

`AiaoRxProvider` 把 Aiao 实例注入到 React 组件树中，它不负责注册适配器和连接。实例来自上面的 `setupRx()`：

```tsx
import type { AiaoRx } from '@aiao/rx';
import { AiaoRxProvider } from '@aiao/rx-react';
import { TodoList } from './TodoList';

export function App({ rx }: { rx: AiaoRx }) {
  return (
    <AiaoRxProvider db={rx}>
      <TodoList />
    </AiaoRxProvider>
  );
}
```

### 异步 source

`db` 收的是 `AiaoRxSource`：实例、`Promise`，或返回二者之一的工厂（Angular / Vue 侧是同一个联合类型）。桌面/浏览器分流常用异步形态 —— 静态 `import` 会把桌面分支打进 web bundle，`await import()` 才不会。

```tsx
import { AiaoRxProvider } from '@aiao/rx-react';
import { useMemo } from 'react';
import { TodoList } from './TodoList';

export function App() {
  // 非实例的 source 必须是稳定引用：每次 render 新建一个工厂，
  // Provider 会以为换了数据源，反复重建数据库。
  const source = useMemo(() => async () => (await import('./setup-desktop')).setupDesktop(), []);

  return (
    <AiaoRxProvider db={source}>
      <TodoList />
    </AiaoRxProvider>
  );
}
```

`db` 仍是**必填**：少传时的报错要指得出「你没给数据库」，而不是把正在用 Provider 的人指回 Provider。

读取分两条，区别只有「没就绪该怎么办」：

```tsx
import { useAiaoRx, useAiaoRxOptional } from '@aiao/rx-react';

const database = useAiaoRx(); // 未就绪抛错，创建失败原样抛出创建异常
const maybe = useAiaoRxOptional(); // 无 Provider 或未就绪时返回 undefined，用于渲染 loading 态
```

### 生命周期所有权

**Provider 只销毁自己造的东西。** 传工厂或 `Promise`，实例由 Provider 等来，卸载时它负责 `destroy()`；传已就绪的实例，它归调用方所有，Provider 不碰 —— 否则 `StrictMode` 的双挂载（挂载 → 卸载 → 挂载）会断掉调用方的模块级单例，留下一个没人会去重连的死库。这条规则在 Angular / Vue 侧逐字相同。

**`<Activity>` 隐藏等同于一次断开。** 隐藏与卸载一样会执行 effect 清理，Provider 在清理时分不出两者，只能照上面的所有权规则销毁自己持有的库（`destroy()` 是终态，销毁后不能再连接）。重新显示时，工厂会被重新调用、建出一个新库；`Promise` 不能重新求值，只会再解析出那个已销毁的实例 —— Provider 不会把它交出去，而是让 `useAiaoRx()` 抛出说明原因的错误（`useAiaoRxOptional()` 返回 `undefined`）。所以会被 `<Activity>` 隐藏的 Provider 请传工厂（每次调用都新建数据库）或你自己持有的实例；工厂交回一个已被 Provider 销毁过的实例，同样按错误处理。

换 `db` 时，从新 source 的首个提交起子树拿到的就只属于新 source：异步 source 解析完成之前读到的是未就绪，不会先读到旧库或旧 source 的创建异常。

### 自定义 Provider

如果需要更强的类型安全性，可以创建自定义的 Provider：

```tsx
import { makeAiaoRxProvider } from '@aiao/rx-react';
import { AiaoRx } from '@aiao/rx';

// 创建类型安全的 Provider 和 Hook
const { AiaoRxProvider, useAiaoRx } = makeAiaoRxProvider<AiaoRx>();

export { AiaoRxProvider, useAiaoRx };
```

## Hooks API

`@aiao/rx-react` 提供了一系列响应式 Hooks，自动管理订阅生命周期。

### AiaoRxResource 接口

所有 Hooks 返回一个 `AiaoRxResource` 对象，包含以下属性：

```typescript
interface AiaoRxResource<T> {
  value: T; // 查询结果值
  error: Error | undefined; // 错误信息
  isLoading: boolean; // 加载状态
  isEmpty: boolean | undefined; // 是否为空
  hasValue: boolean; // 是否有值
}
```

### 基础查询 Hooks

#### useGet

根据 ID 获取单个实体：

```tsx
import { useGet } from '@aiao/rx-react';

function TodoDetail({ id }: { id: Todo['id'] }) {
  const { value: todo, isLoading, error } = useGet(Todo, id);

  if (isLoading) return <div>加载中...</div>;
  if (error) return <div>错误: {error.message}</div>;
  if (!todo) return <div>未找到</div>;

  return <div>{todo.title}</div>;
}
```

#### useFindOne

查找符合条件的第一个实体：

```tsx
import { useFindOne } from '@aiao/rx-react';

function LatestTodoComponent() {
  const { value: todo, isLoading } = useFindOne(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  if (isLoading) return <div>加载中...</div>;
  return <div>{todo?.title || '没有未完成的待办'}</div>;
}
```

#### useFindOneOrFail

类似 `useFindOne`，但找不到时会抛出错误：

```tsx
import { useFindOneOrFail } from '@aiao/rx-react';

function RequiredTodo({ title }: { title: string }) {
  const { value: todo, error } = useFindOneOrFail(Todo, {
    where: { combinator: 'and', rules: [{ field: 'title', operator: '=', value: title }] }
  });

  if (error) return <div>未找到匹配的待办事项</div>;
  return <div>{todo?.title}</div>;
}
```

#### useFind

查找多个符合条件的实体：

```tsx
import { useFind } from '@aiao/rx-react';

function TodoListComponent() {
  const {
    value: todos,
    isLoading,
    isEmpty
  } = useFind(Todo, {
    where: {
      combinator: 'and',
      rules: [{ field: 'completed', operator: '=', value: false }]
    },
    orderBy: [{ field: 'createdAt', sort: 'desc' }],
    limit: 20
  });

  if (isLoading) return <div>加载中...</div>;
  if (isEmpty) return <div>暂无待办事项</div>;

  return (
    <ul>
      {todos.map(todo => (
        <li key={todo.id}>{todo.title}</li>
      ))}
    </ul>
  );
}
```

#### useFindAll

查找所有实体：

```tsx
import { useFindAll } from '@aiao/rx-react';

function AllTodos() {
  const { value: todos, isLoading } = useFindAll(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  if (isLoading) return <div>加载中...</div>;

  return (
    <ul>
      {todos.map(todo => (
        <li key={todo.id}>{todo.title}</li>
      ))}
    </ul>
  );
}
```

#### useCount

统计符合条件的实体数量：

```tsx
import { useCount } from '@aiao/rx-react';

function TodoStatsComponent() {
  const { value: totalCount } = useCount(Todo, { where: { combinator: 'and', rules: [] } });
  const { value: completedCount } = useCount(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: true }] }
  });
  const { value: pendingCount } = useCount(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] }
  });

  return (
    <div>
      <p>总计: {totalCount}</p>
      <p>已完成: {completedCount}</p>
      <p>未完成: {pendingCount}</p>
    </div>
  );
}
```

#### useFindByCursor

基于游标的分页查询，适合无限滚动与稳定翻页（不依赖 `offset`，而是以某条实体作为游标定位）：

```tsx
import { useFindByCursor } from '@aiao/rx-react';

function TodoPage({ after }: { after?: Todo }) {
  const { value: todos, isLoading } = useFindByCursor(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] },
    orderBy: [{ field: 'createdAt', sort: 'desc' }],
    after,
    limit: 20
  });

  if (isLoading) return <div>加载中...</div>;

  return (
    <ul>
      {todos.map(todo => (
        <li key={todo.id}>{todo.title}</li>
      ))}
    </ul>
  );
}
```

#### useRepositoryQuery

底层通用查询 hook：其他查询 hook（`useFind`、`useCount` 等）都构建于其上。当内建 hook 不能覆盖某个仓库方法时，用它直接驱动任意仓库查询方法并订阅结果：

```tsx
import { useRepositoryQuery } from '@aiao/rx-react';

function CustomQuery() {
  // 参数：实体、仓库方法名、默认值、查询选项
  const { value: todos, isLoading } = useRepositoryQuery<typeof Todo, unknown, Todo[]>(Todo, 'find', [], {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] }
  });

  if (isLoading) return <div>加载中...</div>;

  return <span>{todos.length} 项</span>;
}
```

### 无限滚动

`useInfiniteScroll` 通过仓库的 `findByCursor` 加载页面，返回 `{ value, error, isLoading, isEmpty, hasMore, loadMore, refresh }`：

```tsx
import { useInfiniteScroll } from '@aiao/rx-react';

function TodoList() {
  const todos = useInfiniteScroll(Todo, {
    where: { combinator: 'and', rules: [] },
    orderBy: [
      { field: 'createdAt', sort: 'desc' },
      { field: 'id', sort: 'asc' }
    ],
    limit: 50
  });

  return (
    <div>
      <ul>
        {todos.value.map(todo => (
          <li key={todo.id}>{todo.title}</li>
        ))}
      </ul>
      {todos.isLoading && <p>加载中...</p>}
      {todos.isEmpty && <p>暂无待办事项</p>}
      {todos.hasMore && <button onClick={() => todos.loadMore()}>加载更多</button>}
    </div>
  );
}
```

`loadMore()` 在加载中或没有下一页时不会重复请求。`refresh()` 会取消现有页面订阅并从第一页重新加载。

### 树结构 Hooks

用于查询树形结构的实体（使用 `@TreeEntity` 定义）。这些查询的参数类型来自[客户端代码生成](../client-generator.md)产出的实体类型；用手写的实体类，编译时就会报错。

> 这四个来自独立包 `@aiao/rx-plugin-tree-react`，不在 `@aiao/rx-react` 里。库侧还需 `rx.use(aiaoRxPluginTree)`，见[树结构拆包](../migration/tree-split.md)。

#### useFindDescendants

查找所有后代节点：

```tsx
import { useFindDescendants } from '@aiao/rx-plugin-tree-react';

function MenuTree({ rootId }: { rootId: Menu['id'] }) {
  const { value: descendants, isLoading } = useFindDescendants(Menu, {
    entityId: rootId,
    level: 3 // 查询深度
  });

  if (isLoading) return <div>加载中...</div>;

  return (
    <ul>
      {descendants.map(item => (
        <li key={item.id}>{item.name}</li>
      ))}
    </ul>
  );
}
```

#### useCountDescendants

统计后代节点数量：

```tsx
import { useCountDescendants } from '@aiao/rx-plugin-tree-react';

function MenuItemCount({ id }: { id: Menu['id'] }) {
  const { value: count } = useCountDescendants(Menu, { entityId: id });
  return <span>子项数量: {count}</span>;
}
```

#### useFindAncestors

查找所有祖先节点：

```tsx
import { useFindAncestors } from '@aiao/rx-plugin-tree-react';

function Breadcrumb({ currentId }: { currentId: Menu['id'] }) {
  const { value: ancestors } = useFindAncestors(Menu, { entityId: currentId });

  return (
    <nav>
      {ancestors.map((item, index) => (
        <span key={item.id}>
          {index > 0 && ' > '}
          {item.name}
        </span>
      ))}
    </nav>
  );
}
```

#### useCountAncestors

统计祖先节点数量：

```tsx
import { useCountAncestors } from '@aiao/rx-plugin-tree-react';

function MenuLevel({ id }: { id: Menu['id'] }) {
  const { value: level } = useCountAncestors(Menu, { entityId: id });
  return <span>层级: {level}</span>;
}
```

### 图结构 Hooks

用于查询图形结构的实体（使用 `@GraphEntity` 定义）。这些查询的参数类型来自[客户端代码生成](../client-generator.md)产出的实体类型；用手写的实体类，编译时就会报错。

> 这三个来自独立包 `@aiao/rx-plugin-graph-react`，不在 `@aiao/rx-react` 里。库侧还需 `rx.use(aiaoRxPluginGraph)`，见[图绑定拆包](../migration/graph-bindings-split.md)。

#### useGraphNeighbors

查找图结构中的邻接节点：

```tsx
import { useGraphNeighbors } from '@aiao/rx-plugin-graph-react';

function FriendsList({ userId }: { userId: UserNode['id'] }) {
  const {
    value: neighbors,
    isLoading,
    isEmpty
  } = useGraphNeighbors(UserNode, {
    entityId: userId,
    level: 2, // 查询 2 跳邻居
    direction: 'both' // 双向查询
  });

  if (isLoading) return <div>加载中...</div>;
  if (isEmpty) return <div>暂无好友</div>;

  return (
    <ul>
      {neighbors.map(neighbor => (
        <li key={neighbor.node.id}>
          {neighbor.node.name} (距离: {neighbor.level})
        </li>
      ))}
    </ul>
  );
}
```

#### useCountNeighbors

统计邻接节点数量：

```tsx
import { useCountNeighbors } from '@aiao/rx-plugin-graph-react';

function FriendCount({ id }: { id: UserNode['id'] }) {
  const { value: count } = useCountNeighbors(UserNode, {
    entityId: id,
    level: 1,
    direction: 'out'
  });

  return <span>好友数量: {count}</span>;
}
```

#### useGraphPaths

查找图结构中两个节点之间的路径：

```tsx
import { useGraphPaths } from '@aiao/rx-plugin-graph-react';

function ConnectionPaths({ fromId, toId }: { fromId: UserNode['id']; toId: UserNode['id'] }) {
  const {
    value: paths,
    isLoading,
    isEmpty
  } = useGraphPaths(UserNode, {
    fromId,
    toId,
    maxDepth: 5,
    direction: 'both'
  });

  if (isLoading) return <div>查找路径中...</div>;
  if (isEmpty) return <div>没有找到连接路径</div>;

  return (
    <div>
      <h3>找到 {paths.length} 条路径</h3>
      {paths.map((path, index) => (
        <div key={index} className="path">
          <span>路径长度: {path.nodes.length}</span>
          <span>总权重: {path.totalWeight}</span>
          <div>
            {path.nodes.map((node, i) => (
              <span key={node.id}>
                {i > 0 && ' → '}
                {node.name}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
```

## 动态选项

所有 Hooks 都支持函数式选项，可以动态计算查询参数：

```tsx
import { useFind } from '@aiao/rx-react';
import { Todo } from './entities/Todo';

function DynamicTodoList({ filter }: { filter: string }) {
  const { value: todos } = useFind(Todo, () => ({
    where: {
      combinator: 'and',
      rules: [{ field: 'title', operator: 'contains', value: filter }]
    }
  }));

  return (
    <ul>
      {todos.map(todo => (
        <li key={todo.id}>{todo.title}</li>
      ))}
    </ul>
  );
}
```

当 `filter` 变化时，Hook 会自动重新订阅并更新数据。

## 响应式更新

所有 Hooks 都基于 RxJS 实现响应式更新。当数据库中的数据变化时，组件会自动重新渲染：

```tsx
import { useFind } from '@aiao/rx-react';
import { Todo } from './entities/Todo';

function LiveTodoList() {
  // 数据变化时自动更新
  const { value: todos } = useFind(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] }
  });

  const handleComplete = async (todo: Todo) => {
    todo.completed = true;
    await todo.save();
    // 列表会自动更新
  };

  return (
    <ul>
      {todos.map(todo => (
        <li key={todo.id}>
          {todo.title}
          <button onClick={() => handleComplete(todo)}>完成</button>
        </li>
      ))}
    </ul>
  );
}
```

## 完整示例

`setupRx()` 与 `Todo` 沿用[最小可运行步骤](#最小可运行步骤)里的写法。

```tsx
// src/main.tsx
import { AiaoRxProvider, useCount, useFind } from '@aiao/rx-react';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Todo } from './entities/Todo';
import { setupRx } from './rx';

function TodoApp() {
  const [filter, setFilter] = useState('all');
  const [newTodoTitle, setNewTodoTitle] = useState('');

  const { value: todos, isLoading } = useFind(Todo, () => ({
    where: {
      combinator: 'and',
      rules: filter === 'all' ? [] : [{ field: 'completed', operator: '=', value: filter === 'completed' }]
    },
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  }));

  const { value: totalCount } = useCount(Todo, { where: { combinator: 'and', rules: [] } });
  const { value: activeCount } = useCount(Todo, {
    where: { combinator: 'and', rules: [{ field: 'completed', operator: '=', value: false }] }
  });

  const handleAdd = async () => {
    if (!newTodoTitle.trim()) return;

    const todo = new Todo();
    todo.title = newTodoTitle;
    await todo.save();

    setNewTodoTitle('');
  };

  const handleToggle = async (todo: Todo) => {
    todo.completed = !todo.completed;
    await todo.save();
  };

  const handleDelete = async (todo: Todo) => {
    await todo.remove();
  };

  if (isLoading) return <div>加载中...</div>;

  return (
    <div>
      <h1>
        待办事项 ({activeCount}/{totalCount})
      </h1>

      <div>
        <input value={newTodoTitle} onChange={e => setNewTodoTitle(e.target.value)} placeholder="添加新待办..." />
        <button onClick={handleAdd}>添加</button>
      </div>

      <div>
        <button onClick={() => setFilter('all')}>全部</button>
        <button onClick={() => setFilter('active')}>未完成</button>
        <button onClick={() => setFilter('completed')}>已完成</button>
      </div>

      <ul>
        {todos.map(todo => (
          <li key={todo.id}>
            <input type="checkbox" checked={todo.completed} onChange={() => handleToggle(todo)} />
            <span
              style={{
                textDecoration: todo.completed ? 'line-through' : 'none'
              }}
            >
              {todo.title}
            </span>
            <button onClick={() => handleDelete(todo)}>删除</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const rx = await setupRx();

createRoot(document.getElementById('root')!).render(
  <AiaoRxProvider db={rx}>
    <TodoApp />
  </AiaoRxProvider>
);
```

## 类型安全

返回值的类型由实体类推断。查询条件里的字段名与操作符，只有用[客户端代码生成](../client-generator.md)产出的实体类型时才会检查；手写的实体类写错了，要到执行查询时才报错。树和图的查询例外：手写的实体类直接过不了类型检查。

```tsx
import { useFind, useGet } from '@aiao/rx-react';
import { Todo } from './entities/Todo';

// TypeScript 会自动推断 todo 的类型为 Todo | undefined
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

### 避免不必要的重新订阅

使用 `useMemo` 或 `useCallback` 来缓存查询选项：

```tsx
import { useFind } from '@aiao/rx-react';
import { useMemo } from 'react';
import { Todo } from './entities/Todo';

function OptimizedTodoList({ filter }: { filter: string }) {
  const options = useMemo(
    () => ({
      where: {
        combinator: 'and',
        rules: [{ field: 'title', operator: 'contains', value: filter }]
      }
    }),
    [filter]
  );

  const { value: todos } = useFind(Todo, options);

  return (
    <ul>
      {todos.map(todo => (
        <li key={todo.id}>{todo.title}</li>
      ))}
    </ul>
  );
}
```

### 分页加载

对于大量数据，使用分页查询：

```tsx
import { useFind } from '@aiao/rx-react';
import { useState } from 'react';
import { Todo } from './entities/Todo';

function PaginatedTodoList() {
  const [page, setPage] = useState(0);
  const pageSize = 20;

  const { value: todos } = useFind(Todo, {
    where: { combinator: 'and', rules: [] },
    limit: pageSize,
    offset: page * pageSize,
    orderBy: [{ field: 'createdAt', sort: 'desc' }]
  });

  return (
    <div>
      <ul>
        {todos.map(todo => (
          <li key={todo.id}>{todo.title}</li>
        ))}
      </ul>
      <button onClick={() => setPage(p => Math.max(0, p - 1))}>上一页</button>
      <button onClick={() => setPage(p => p + 1)}>下一页</button>
    </div>
  );
}
```

## 注意事项

1. **生命周期管理**：Hooks 会自动管理订阅的生命周期，在组件卸载时自动取消订阅
2. **错误处理**：始终检查 `error` 属性来处理查询错误
3. **加载状态**：使用 `isLoading` 来显示加载状态，提供更好的用户体验
4. **空状态**：使用 `isEmpty` 来判断查询结果是否为空
5. **性能考虑**：避免在 render 函数中创建新的选项对象，使用 `useMemo` 或函数式选项

## 参考

- [模型定义](../model-definition/)
- [模型查询 - findOne](../model-query/findOne.md)
- [模型查询 - find](../model-query/find.md)
- [客户端生成](../client-generator.md)
