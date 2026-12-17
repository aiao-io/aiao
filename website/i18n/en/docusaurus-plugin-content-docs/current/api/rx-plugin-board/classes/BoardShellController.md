# BoardShellController

Defined in: [rx-plugin-board/src/board-shell.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L188)

看板宿主外壳编排（US-537 状态流的宿主半边）。

- 启动选择：没有活动位置记录时停在 `startup`，选择前不连接、不建表、不装种子；
- 新建 / 装载演示数据 / 重置为演示数据：都在新库名上建库，成功才写活动位置；
- 恢复：已有看板先确认；恢复到新库名 → 写待切换记录 → 整页重载 → 读回成功才写活动位置，失败保留原库；
- 跨页面：恢复中标记让其他页面的看板视图暂停写入；活动位置被别的页面改写时本页重载。

## Remarks

恢复、启动读回与残留清理在 [BOARD\_RESTORE\_LOCK](/api/rx-plugin-board/variables/BOARD_RESTORE_LOCK.md) 下串行；用户动作拿不到锁立即报错，启动读回等锁。
[BoardShellController.destroy](#destroy) 之后到达的连接一律断开、状态不再变化（React StrictMode 的双挂载）。

## Constructors

### Constructor

```ts
new BoardShellController(options): BoardShellController;
```

Defined in: [rx-plugin-board/src/board-shell.ts:208](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L208)

#### Parameters

| Parameter | Type                                                                        | Description                                          |
| --------- | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| `options` | [`BoardShellOptions`](/api/rx-plugin-board/interfaces/BoardShellOptions.md) | 宿主配置：实例工厂、适配器名、可选的演示数据与运行时 |

#### Returns

`BoardShellController`

## Properties

### state$ \{#state\}

```ts
readonly state$: Observable<BoardShellState>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L198)

外壳状态流（立即发出当前快照）。

## Accessors

### state \{#state-1\}

#### Get Signature

```ts
get state(): BoardShellState;
```

Defined in: [rx-plugin-board/src/board-shell.ts:201](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L201)

当前状态快照。

##### Returns

[`BoardShellState`](/api/rx-plugin-board/interfaces/BoardShellState.md)

## Methods

### destroy() \{#destroy\}

```ts
destroy(): Promise<void>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:316](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L316)

拆除：退订存储事件、取消待确认的操作、断开当前看板连接；之后的状态变化一律忽略。

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

断开失败时抛出原错误（由组件记录）

---

### downloadBackup() \{#downloadbackup\}

```ts
downloadBackup(): Promise<void>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:298](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L298)

导出当前看板：归档完整生成后才交给浏览器下载（看板视图的导出回调）。

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

Error 没有打开的看板；适配器不支持备份

---

### resetDemo() \{#resetdemo\}

```ts
resetDemo(): Promise<void>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L249)

工具菜单「重置为演示数据」：确认后在新库名上装载种子并切过去，当前看板留在原库。

#### Returns

`Promise`&lt;`void`&gt;

---

### restoreFromFile() \{#restorefromfile\}

```ts
restoreFromFile(archive): Promise<void>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L263)

从备份恢复：已有看板先确认；恢复到新库名后整页重载，读回成功才切换（US-537）。

#### Parameters

| Parameter | Type   | Description           |
| --------- | ------ | --------------------- |
| `archive` | `Blob` | 用户选择的 `.rx` 归档 |

#### Returns

`Promise`&lt;`void`&gt;

---

### settleConfirm() \{#settleconfirm\}

```ts
settleConfirm(confirmed): void;
```

Defined in: [rx-plugin-board/src/board-shell.ts:286](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L286)

回应确认对话框。

#### Parameters

| Parameter   | Type      | Description                                 |
| ----------- | --------- | ------------------------------------------- |
| `confirmed` | `boolean` | 用户点了确认为 `true`，取消或关闭为 `false` |

#### Returns

`void`

---

### start() \{#start\}

```ts
start(): Promise<void>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L227)

启动：订阅活动位置变更，按记录完成待切换、清理中断的恢复、打开活动库或停在启动选择。

#### Returns

`Promise`&lt;`void`&gt;

启动流程结束（失败已写进 [BoardShellState.error](/api/rx-plugin-board/interfaces/BoardShellState.md#error)，不抛出）

---

### startEmpty() \{#startempty\}

```ts
startEmpty(): Promise<void>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:239](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L239)

启动选择「新建空看板」：在新库名上建库并打开。

#### Returns

`Promise`&lt;`void`&gt;

---

### startSeed() \{#startseed\}

```ts
startSeed(): Promise<void>;
```

Defined in: [rx-plugin-board/src/board-shell.ts:244](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/board-shell.ts#L244)

启动选择「装载演示数据」：在新库名上建库、装载种子并打开。

#### Returns

`Promise`&lt;`void`&gt;
