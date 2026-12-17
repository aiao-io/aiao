# WorktreesResource

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L35)

[useWorktrees](/api/rx-plugin-working-tree-vue/functions/useWorktrees.md) 返回的检出位入口（只读检出位 US-313、可写检出位 US-314）。

## Remarks

十格状态与核心的 `WorktreeAsyncStates` 一一对应，各包一层 `ComputedRef`；方法签名与插件包 `WorktreeManager`
上的同名方法一致。三端同名、同字段、同签名：React `useWorktrees()`（渲染快照）、Angular `useWorktrees()`（`Signal`）。
入口绑定 `setup()` 时注入的库：`provideAiaoRx()` 的源换了库，这里仍指着旧库——要跟着换，给用它的组件加 `:key`
随库重建（React 版在 Provider 换库时自己回到初态）。

打开得到的视图把 `view.rx` 交给 `provideAiaoRx()`，现有的组合函数照用；查询要用 `view.entityOf()` 换过的类。

`mounted` 是本实例此刻挂的那套表（`rx.worktreeTableSet$`，换挂收尾、实体缓存清空之后才变）：`mounted.value.isMain` 即挂在主检出位，
可写检出位的登记行里 `tableSetSuffix === mounted.value.suffix` 的那一行就是挂着的；当前分支是 `activeKey === mounted.value.holderKey`
的那条。换挂之后 `useWorkingTree()` 的各格不会自己重读，要跟着换的组件 `watch(mounted)` 再重读。

## Properties

### add \{#add\}

```ts
readonly add: (branchId, options?) => Promise<Worktree>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L67)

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
readonly addState: ComputedRef<WorkingTreeCommandState<Worktree>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L45)

上一次 `add()` 的相位：建好的可写检出位的登记行

---

### attach \{#attach\}

```ts
readonly attach: (id) => Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L63)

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
readonly attachState: ComputedRef<WorkingTreeCommandState<WorktreeView>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L41)

上一次 `attach()` 的相位；**没有 empty**

---

### list \{#list\}

```ts
readonly list: () => Promise<readonly Worktree[]>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L59)

读登记着的检出位。

#### Returns

`Promise`&lt;readonly [`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)[]&gt;

---

### listState \{#liststate\}

```ts
readonly listState: ComputedRef<WorkingTreeQueryState<readonly Worktree[]>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L37)

上一次 `list()` 的相位；没有登记着的检出位是 `empty`

---

### mount \{#mount\}

```ts
readonly mount: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L69)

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
readonly mounted: ComputedRef<WorktreeTableSet>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L57)

本实例此刻挂的那套表；换挂收尾之后才变，重建之后是同后缀的新实例

---

### mountMain \{#mountmain\}

```ts
readonly mountMain: () => Promise<void>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L71)

让主实例挂回主检出位。

#### Returns

`Promise`&lt;`void`&gt;

---

### mountMainState \{#mountmainstate\}

```ts
readonly mountMainState: ComputedRef<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L49)

上一次 `mountMain()` 的相位

---

### mountState \{#mountstate\}

```ts
readonly mountState: ComputedRef<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L47)

上一次 `mount()` 的相位

---

### open \{#open\}

```ts
readonly open: (target, options?) => Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L61)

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
readonly openState: ComputedRef<WorkingTreeCommandState<WorktreeView>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L39)

上一次 `open()` 的相位；**没有 empty**

---

### prune \{#prune\}

```ts
readonly prune: () => Promise<readonly string[]>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L65)

回收没人在用的检出位（含没有登记行的孤儿表集）；之后自动重读登记表。

#### Returns

`Promise`&lt;readonly `string`[]&gt;

---

### pruneState \{#prunestate\}

```ts
readonly pruneState: ComputedRef<WorkingTreeCommandState<readonly string[]>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L43)

上一次 `prune()` 的相位；回收零个也是结果

---

### release \{#release\}

```ts
readonly release: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L73)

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
readonly releaseState: ComputedRef<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L51)

上一次 `release()` 的相位

---

### remove \{#remove\}

```ts
readonly remove: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L75)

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
readonly removeState: ComputedRef<WorkingTreeCommandState<void>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L53)

上一次 `remove()` 的相位

---

### rename \{#rename\}

```ts
readonly rename: (id, name) => Promise<Worktree>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L77)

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
readonly renameState: ComputedRef<WorkingTreeCommandState<Worktree>>;
```

Defined in: [rx-plugin-working-tree-vue/src/use-worktrees.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree-vue/src/use-worktrees.ts#L55)

上一次 `rename()` 的相位：改名之后的登记行
