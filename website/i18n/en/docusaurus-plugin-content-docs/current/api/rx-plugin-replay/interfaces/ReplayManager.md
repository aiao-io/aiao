# ReplayManager

Defined in: [rx-plugin-replay/src/types.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L101)

录制回放入口（`rx.replay`）。

## Remarks

除 `state$` 外，所有成员在插件未安装（`connect()` 之前）或作用域已释放时 reject
`AiaoRxReplayError('not_installed')`。

## Properties

### state$ \{#state\}

```ts
readonly state$: Observable<ReplayState>;
```

Defined in: [rx-plugin-replay/src/types.ts:103](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L103)

录制状态；新订阅者立即收到当前值。

## Methods

### deleteSession() \{#deletesession\}

```ts
deleteSession(sessionId): Promise<void>;
```

Defined in: [rx-plugin-replay/src/types.ts:138](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L138)

删除一个会话及其全部事件（同一事务）。这是释放录制库空间的唯一途径，插件从不自动删除。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `sessionId` | `string` |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

`AiaoRxReplayError`：`session_recording`（正在录制）、`session_not_found`

---

### exportSession() \{#exportsession\}

```ts
exportSession(sessionId): Promise<ReplaySessionExport>;
```

Defined in: [rx-plugin-replay/src/types.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L132)

导出整个会话（可 `JSON.stringify` 后存档或分享）。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `sessionId` | `string` |

#### Returns

`Promise`&lt;[`ReplaySessionExport`](/api/rx-plugin-replay/interfaces/ReplaySessionExport.md)&gt;

#### Throws

`AiaoRxReplayError('session_not_found')`

---

### listCommitMarkers() \{#listcommitmarkers\}

```ts
listCommitMarkers(sessionId): Promise<ReplayCommitMarker[]>;
```

Defined in: [rx-plugin-replay/src/types.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L126)

会话里的 commit 标记，`seq` 升序。

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `sessionId` | `string` |

#### Returns

`Promise`&lt;[`ReplayCommitMarker`](/api/rx-plugin-replay/interfaces/ReplayCommitMarker.md)[]&gt;

#### Throws

`AiaoRxReplayError('session_not_found')`

---

### listSessions() \{#listsessions\}

```ts
listSessions(): Promise<ReplaySessionInfo[]>;
```

Defined in: [rx-plugin-replay/src/types.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L114)

全部会话，`startedAt` 倒序。

#### Returns

`Promise`&lt;[`ReplaySessionInfo`](/api/rx-plugin-replay/interfaces/ReplaySessionInfo.md)[]&gt;

---

### readEvents() \{#readevents\}

```ts
readEvents(sessionId, range?): Promise<eventWithTime[]>;
```

Defined in: [rx-plugin-replay/src/types.ts:120](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L120)

读一个会话的事件，`seq` 升序；给了区间则只读 `timestamp` 落在区间内的。

#### Parameters

| Parameter   | Type                                                                       |
| ----------- | -------------------------------------------------------------------------- |
| `sessionId` | `string`                                                                   |
| `range?`    | [`ReplayEventRange`](/api/rx-plugin-replay/interfaces/ReplayEventRange.md) |

#### Returns

`Promise`&lt;`eventWithTime`[]&gt;

#### Throws

`AiaoRxReplayError('session_not_found')`

---

### restoreToCommit() \{#restoretocommit\}

```ts
restoreToCommit(commitId): Promise<ReplayRestoreResult>;
```

Defined in: [rx-plugin-replay/src/types.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L146)

把工作树恢复到某个 commit（取恢复前那一刻的新鲜凭据调 `workingTree.restore()`）。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `commitId` | `string` |

#### Returns

`Promise`&lt;[`ReplayRestoreResult`](/api/rx-plugin-replay/type-aliases/ReplayRestoreResult.md)&gt;

#### Throws

`AiaoRxReplayError('working_tree_unavailable')`：没装工作树插件；其余错误原样透传

---

### start() \{#start\}

```ts
start(): Promise<string>;
```

Defined in: [rx-plugin-replay/src/types.ts:110](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L110)

开始录制一个新会话。

#### Returns

`Promise`&lt;`string`&gt;

新会话 id

#### Throws

`AiaoRxReplayError`：`no_dom`、`already_recording`、`store_limit`、`recording_db_unavailable`

---

### stop() \{#stop\}

```ts
stop(): Promise<void>;
```

Defined in: [rx-plugin-replay/src/types.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L112)

停止录制并冲刷剩余事件；未在录制时直接返回。冲刷失败时抛原错误。

#### Returns

`Promise`&lt;`void`&gt;

---

### usage() \{#usage\}

```ts
usage(): Promise<ReplayUsage>;
```

Defined in: [rx-plugin-replay/src/types.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L140)

录制库当前用量与生效的上限。

#### Returns

`Promise`&lt;[`ReplayUsage`](/api/rx-plugin-replay/interfaces/ReplayUsage.md)&gt;
