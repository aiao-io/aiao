# WorktreeCommands

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L74)

三端入口对外暴露的检出位命令；签名与 [WorktreeManager](/api/rx-plugin-working-tree/classes/WorktreeManager.md) 上的同名方法一致。

## Properties

### add \{#add\}

```ts
readonly add: (branchId, options?) => Promise<Worktree>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L84)

开一个可写检出位：登记、持有分支、建表、播种；建好不挂，本上下文认领它

#### Parameters

| Parameter  | Type                                                                                 |
| ---------- | ------------------------------------------------------------------------------------ |
| `branchId` | `string`                                                                             |
| `options?` | [`WorktreeAddOptions`](/api/rx-plugin-working-tree/interfaces/WorktreeAddOptions.md) |

#### Returns

`Promise`&lt;[`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)&gt;

---

### attach \{#attach\}

```ts
readonly attach: (id) => Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L80)

再打开一个持久归属的检出位

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`Promise`&lt;[`WorktreeView`](/api/rx-plugin-working-tree/interfaces/WorktreeView.md)&gt;

---

### list \{#list\}

```ts
readonly list: () => Promise<readonly Worktree[]>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L76)

登记着的检出位；成功打开、再打开、关闭、放开、回收之后都会顺带重读

#### Returns

`Promise`&lt;readonly [`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)[]&gt;

---

### mount \{#mount\}

```ts
readonly mount: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L86)

让主实例挂上一个可写检出位；指纹不符时在挂载的那笔事务里重建

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### mountMain \{#mountmain\}

```ts
readonly mountMain: () => Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L88)

让主实例挂回主检出位

#### Returns

`Promise`&lt;`void`&gt;

---

### open \{#open\}

```ts
readonly open: (target, options?) => Promise<WorktreeView>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:78](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L78)

打开一个只读检出位；交回的视图的 `close()` / `release()` / `refresh()` 之后同样重读登记表

#### Parameters

| Parameter  | Type                                                                                   |
| ---------- | -------------------------------------------------------------------------------------- |
| `target`   | [`WorktreeTarget`](/api/rx-plugin-working-tree/type-aliases/WorktreeTarget.md)         |
| `options?` | [`WorktreeOpenOptions`](/api/rx-plugin-working-tree/interfaces/WorktreeOpenOptions.md) |

#### Returns

`Promise`&lt;[`WorktreeView`](/api/rx-plugin-working-tree/interfaces/WorktreeView.md)&gt;

---

### prune \{#prune\}

```ts
readonly prune: () => Promise<readonly string[]>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L82)

回收没人在用的检出位（含没有登记行的孤儿表集）

#### Returns

`Promise`&lt;readonly `string`[]&gt;

---

### release \{#release\}

```ts
readonly release: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L90)

交出对一个可写检出位的认领

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### remove \{#remove\}

```ts
readonly remove: (id) => Promise<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L92)

删掉一个可写检出位；未提交的改动留在它持有的分支上

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |

#### Returns

`Promise`&lt;`void`&gt;

---

### rename \{#rename\}

```ts
readonly rename: (id, name) => Promise<Worktree>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L94)

给一个可写检出位改名

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `id`      | `string` |
| `name`    | `string` |

#### Returns

`Promise`&lt;[`Worktree`](/api/rx-plugin-working-tree/classes/Worktree.md)&gt;
