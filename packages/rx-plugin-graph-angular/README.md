# @aiao/rx-plugin-graph-angular

[`@aiao/rx-plugin-graph`](../rx-plugin-graph) 的 Angular 集成层。把三个图查询接到 Angular signal。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-graph @aiao/rx-angular @aiao/rx-plugin-graph-angular @angular/core rxjs
```

## 用法

```typescript
import { Component, input } from '@angular/core';
import { useCountNeighbors, useGraphNeighbors } from '@aiao/rx-plugin-graph-angular';

@Component({
  selector: 'app-friends',
  template: `
    @if (friends.error(); as error) {
      <p role="alert">{{ error.message }}</p>
    } @else {
      <h2>共 {{ total.value() }} 个好友</h2>
      <ul>
        @for (item of friends.value(); track item.node.id) {
          <li>{{ item.node.name }}（第 {{ item.level }} 层）</li>
        }
      </ul>
    }
  `
})
export class FriendsComponent {
  readonly personId = input.required<string>();

  protected readonly friends = useGraphNeighbors(Person, () => ({
    entityId: this.personId(),
    direction: 'out',
    level: 1
  }));
  protected readonly total = useCountNeighbors(Person, () => ({ entityId: this.personId(), direction: 'out' }));
}
```

三个函数必须在注入上下文里调用（字段初始化器或 `runInInjectionContext`）。它们依赖插件注册的 `GraphRepository`，应用必须先 `rx.use(aiaoRxPluginGraph)` 再 `init()`。

## API

| 函数                | 仓储方法          | 结果类型                                              | 默认值 |
| ------------------- | ----------------- | ----------------------------------------------------- | ------ |
| `useGraphNeighbors` | `findNeighbors$`  | `AiaoRxResource<GraphQueryResult<NeighborResult<T>>>` | `[]`   |
| `useCountNeighbors` | `countNeighbors$` | `AiaoRxResource<number>`                              | `0`    |
| `useGraphPaths`     | `findPaths$`      | `AiaoRxResource<GraphQueryResult<GraphPath<T>>>`      | `[]`   |

都是 [`useRepositoryQuery`](../rx-angular) 的薄包装：只决定「查哪个仓储方法、默认值是什么」，订阅与销毁全部由 `@aiao/rx-angular` 负责。`AiaoRxResource` 的每个字段都是 signal，读值要带括号。

`GraphQueryResult` 是带 `truncated` 标记的数组：查询碰到结果上限时为 `true`，表示还有结果没有返回。它与 `NeighborResult`、`GraphPath` 都从 `@aiao/rx-plugin-graph` 导入，本包不重复导出类型。

泛型收紧到 `GraphEntityType`：实例不满足 `IGraphEntity`（缺 `createdAt` / `updatedAt`）的实体在编译期就被拒。

三框架同功能对称：React 见 [`@aiao/rx-plugin-graph-react`](../rx-plugin-graph-react)，Vue 见 [`@aiao/rx-plugin-graph-vue`](../rx-plugin-graph-vue)。

## 迁移

这三个函数曾由 `@aiao/rx-angular` 导出。改从本包取，见 [图绑定拆包迁移说明](https://github.com/aiao-io/aiao/blob/main/website/docs/migration/graph-bindings-split.md)。

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)
