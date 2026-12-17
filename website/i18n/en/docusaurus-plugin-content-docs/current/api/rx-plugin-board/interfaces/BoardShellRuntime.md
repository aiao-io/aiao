# BoardShellRuntime

Defined in: [rx-plugin-board/src/board-shell.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L75)

外壳依赖的浏览器能力；默认 [browserBoardShellRuntime](/api/rx-plugin-board/functions/browserBoardShellRuntime.md)，测试注入内存实现。

## Properties

### storage \{#storage\}

```ts
readonly storage: BoardStorage;
```

Defined in: [rx-plugin-board/src/board-shell.ts:77](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L77)

活动位置 / 待切换 / 恢复目标 / 恢复中标记的存储（浏览器为 `localStorage`）。

## Methods

### download() \{#download\}

```ts
download(archive, fileName): void;
```

Defined in: [rx-plugin-board/src/board-shell.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L90)

把归档交给浏览器下载。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `archive`  | `Blob`   |
| `fileName` | `string` |

#### Returns

`void`

---

### listDatabases() \{#listdatabases\}

```ts
listDatabases(): Promise<readonly string[]>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:84](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L84)

现存库的逻辑库名：新库名避让、恢复目标是否存在。

#### Returns

`Promise`&lt;readonly `string`[]&gt;

---

### reload() \{#reload\}

```ts
reload(): void;
```

Defined in: [rx-plugin-board/src/board-shell.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L88)

整页重载（切库只走整页重载，US-537 技术笔记）。

#### Returns

`void`

---

### watchStorage() \{#watchstorage\}

```ts
watchStorage(listener): () => void;
```

Defined in: [rx-plugin-board/src/board-shell.ts:86](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L86)

其他页面改写存储时回调（浏览器 `storage` 事件）；返回退订函数。

#### Parameters

| Parameter  | Type                       |
| ---------- | -------------------------- |
| `listener` | (`key`, `value`) => `void` |

#### Returns

() => `void`

---

### withLock() \{#withlock\}

```ts
withLock<T>(operation, wait): Promise<T>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L82)

跨页面互斥：恢复、启动读回与残留清理共用一把锁。
`wait` 为 `false` 时拿不到锁立即报错（另一页面正在准备或恢复）。

#### Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

#### Parameters

| Parameter   | Type                       |
| ----------- | -------------------------- |
| `operation` | () => `Promise`&lt;`T`&gt; |
| `wait`      | `boolean`                  |

#### Returns

`Promise`&lt;`T`&gt;
