# WorktreeAsyncStates

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L28)

检出位入口的各格异步状态。

## Properties

### addState \{#addstate\}

```ts
readonly addState: WorkingTreeCommandState<Worktree>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L38)

`add()` 的状态：建好的可写检出位的登记行

---

### attachState \{#attachstate\}

```ts
readonly attachState: WorkingTreeCommandState<WorktreeView>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L34)

`attach()` 的状态；**没有 empty**

---

### listState \{#liststate\}

```ts
readonly listState: WorkingTreeQueryState<readonly Worktree[]>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L30)

`list()` 的状态；空即「没有登记着的检出位」

---

### mountMainState \{#mountmainstate\}

```ts
readonly mountMainState: WorkingTreeCommandState<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L42)

`mountMain()` 的状态

---

### mountState \{#mountstate\}

```ts
readonly mountState: WorkingTreeCommandState<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L40)

`mount()` 的状态

---

### openState \{#openstate\}

```ts
readonly openState: WorkingTreeCommandState<WorktreeView>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L32)

`open()` 的状态；**没有 empty**

---

### pruneState \{#prunestate\}

```ts
readonly pruneState: WorkingTreeCommandState<readonly string[]>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L36)

`prune()` 的状态；回收零个也是结果，不是 empty

---

### releaseState \{#releasestate\}

```ts
readonly releaseState: WorkingTreeCommandState<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:44](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L44)

`release()` 的状态

---

### removeState \{#removestate\}

```ts
readonly removeState: WorkingTreeCommandState<void>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L46)

`remove()` 的状态

---

### renameState \{#renamestate\}

```ts
readonly renameState: WorkingTreeCommandState<Worktree>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-commands.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-commands.ts#L48)

`rename()` 的状态：改名之后的登记行
