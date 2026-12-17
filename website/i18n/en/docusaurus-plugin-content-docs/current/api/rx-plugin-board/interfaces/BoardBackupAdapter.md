# BoardBackupAdapter

Defined in: [rx-plugin-board/src/board-shell.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L63)

支持备份 / 恢复的本地适配器（US-217 公开方法的子集；sqlite 系适配器都有）。

## Methods

### backup() \{#backup\}

```ts
backup(sink): Promise<unknown>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L65)

生成完整归档写进 `sink`；归档完整写出、输出端关闭后才返回。

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `sink`    | `WritableStream`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt; |

#### Returns

`Promise`&lt;`unknown`&gt;

---

### cleanupIncompleteRestore() \{#cleanupincompleterestore\}

```ts
cleanupIncompleteRestore(): Promise<boolean>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L69)

清理没做完的恢复；确实清理了残留时为 `true`。

#### Returns

`Promise`&lt;`boolean`&gt;

---

### dropStorage() \{#dropstorage\}

```ts
dropStorage(): Promise<void>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L71)

删除本库的持久存储（未连接时）。

#### Returns

`Promise`&lt;`void`&gt;

---

### restore() \{#restore\}

```ts
restore(source): Promise<unknown>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L67)

恢复进未连接的空目标（必须在 `rx.connect()` 之前）。

#### Parameters

| Parameter | Type                                                          |
| --------- | ------------------------------------------------------------- |
| `source`  | `ReadableStream`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt; |

#### Returns

`Promise`&lt;`unknown`&gt;
