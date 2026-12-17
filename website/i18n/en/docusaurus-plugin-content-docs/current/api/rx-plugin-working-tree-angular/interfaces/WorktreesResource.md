# WorktreesResource

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L36)

[useWorktrees](/api/rx-plugin-working-tree-angular/functions/useWorktrees.md) 返回的检出位入口（只读检出位 US-313、可写检出位 US-314）。

## Remarks

十格状态与核心的 `WorktreeAsyncStates` 一一对应，各包一层 `Signal`；方法签名与插件包 `WorktreeManager`
上的同名方法一致。三端同名、同字段、同签名：React `useWorktrees()`（渲染快照）、Vue `useWorktrees()`（`ComputedRef`）。
入口绑定创建时注入的库：注入器里的库不会换，换库就是重建组件（React 版在 Provider 换库时自己回到初态）。

`mounted` 是本实例此刻挂的那套表（`rx.worktreeTableSet$`，换挂收尾、实体缓存清空之后才变）：`mounted().isMain` 即挂在主检出位，
可写检出位的登记行里 `tableSetSuffix === mounted().suffix` 的那一行就是挂着的；当前分支是 `activeKey === mounted().holderKey` 的那条。
换挂之后 `useWorkingTree()` 的各格不会自己重读，要跟着换的组件订阅 `mounted` 再重读。

打开得到的视图把 `view.rx` 经组件级 `{ provide: AiaoRx, useValue: view.rx }` 交给子树，现有的查询照用；
查询要用 `view.entityOf()` 换过的类。

## Properties

### add \{#add\}

```ts
readonly add: (branchId, options?) => Promise<Worktree>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L68)

开一个可写检出位（建好不挂，本上下文认领它）；之后自动重读登记表。

#### Parameters

| Parameter  | Type                                                                                 |
| ---------- | ------------------------------------------------------------------------------------ |
| `branchId` | `string`                                                                             |
| `options?` | [`WorktreeAddOptions`](/api/rx-plugin-working-tree/interfaces/WorktreeAddOptions.md) |

#### Returns

`Promise`&lt;[`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)&gt;

---

### addState \{#addstate\}

```ts
readonly addState: Signal<WorkingTreeCommandState<Worktree>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L46)

上一次 `add()` 的相位：建好的可写检出位的登记行

---

### attach \{#attach\}

```ts
readonly attach: (id) => Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L64)

再打开一个持久归属的检出位；之后自动重读登记表。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`Promise`&lt;[`WorktreeView`](/api/rx-plugin-working-tree/interfaces/WorktreeView.md)&gt;

---

### attachState \{#attachstate\}

```ts
readonly attachState: Signal<WorkingTreeCommandState<WorktreeView>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L42)

上一次 `attach()` 的相位；**没有 empty**

---

### list \{#list\}

```ts
readonly list: () => Promise<readonly Worktree[]>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L60)

读登记着的检出位。

#### Returns

`Promise`&lt;readonly [`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)[]&gt;

---

### listState \{#liststate\}

```ts
readonly listState: Signal<WorkingTreeQueryState<readonly Worktree[]>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L38)

上一次 `list()` 的相位；没有登记着的检出位是 `empty`

---

### mount \{#mount\}

```ts
readonly mount: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L70)

让主实例挂上一个可写检出位；之后自动重读登记表。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### mounted \{#mounted\}

```ts
readonly mounted: Signal<WorktreeTableSet>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L58)

本实例此刻挂的那套表；换挂收尾之后才变，重建之后是同后缀的新实例

---

### mountMain \{#mountmain\}

```ts
readonly mountMain: () => Promise<void>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L72)

让主实例挂回主检出位。

#### Returns

`Promise`&lt;`void`&gt;

---

### mountMainState \{#mountmainstate\}

```ts
readonly mountMainState: Signal<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L50)

上一次 `mountMain()` 的相位

---

### mountState \{#mountstate\}

```ts
readonly mountState: Signal<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L48)

上一次 `mount()` 的相位

---

### open \{#open\}

```ts
readonly open: (target, options?) => Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L62)

打开一个只读检出位；之后自动重读登记表。

#### Parameters

| Parameter  | Type                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- |
| `target`   | [`WorktreeTarget`](/api/rx-plugin-working-tree/type-aliases/WorktreeTarget.md)         |
| `options?` | [`WorktreeOpenOptions`](/api/rx-plugin-working-tree/interfaces/WorktreeOpenOptions.md) |

#### Returns

`Promise`&lt;[`WorktreeView`](/api/rx-plugin-working-tree/interfaces/WorktreeView.md)&gt;

---

### openState \{#openstate\}

```ts
readonly openState: Signal<WorkingTreeCommandState<WorktreeView>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L40)

上一次 `open()` 的相位；**没有 empty**

---

### prune \{#prune\}

```ts
readonly prune: () => Promise<readonly string[]>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L66)

回收没人在用的检出位（含没有登记行的孤儿表集）；之后自动重读登记表。

#### Returns

`Promise`&lt;readonly `string`[]&gt;

---

### pruneState \{#prunestate\}

```ts
readonly pruneState: Signal<WorkingTreeCommandState<readonly string[]>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L44)

上一次 `prune()` 的相位；回收零个也是结果

---

### release \{#release\}

```ts
readonly release: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L74)

交出对一个可写检出位的认领。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### releaseState \{#releasestate\}

```ts
readonly releaseState: Signal<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L52)

上一次 `release()` 的相位

---

### remove \{#remove\}

```ts
readonly remove: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L76)

删掉一个可写检出位（未提交的改动留在它持有的分支上）；之后自动重读登记表。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### removeState \{#removestate\}

```ts
readonly removeState: Signal<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L54)

上一次 `remove()` 的相位

---

### rename \{#rename\}

```ts
readonly rename: (id, name) => Promise<Worktree>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L78)

给一个可写检出位改名；之后自动重读登记表。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |
| `name`    | `string` |

#### Returns

`Promise`&lt;[`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)&gt;

---

### renameState \{#renamestate\}

```ts
readonly renameState: Signal<WorkingTreeCommandState<Worktree>>;
```

Defined in: [rx-plugin-working-tree-angular/src/use-worktrees.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-angular/src/use-worktrees.ts#L56)

上一次 `rename()` 的相位：改名之后的登记行
