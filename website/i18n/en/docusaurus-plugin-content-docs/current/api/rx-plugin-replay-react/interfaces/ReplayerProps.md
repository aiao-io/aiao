# ReplayerProps

Defined in: [rx-plugin-replay-react/src/replayer.tsx:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-react/src/replayer.tsx#L10)

[Replayer](/api/rx-plugin-replay-react/variables/Replayer.md) 的 props：输入与 `mountReplayer` 同名，两个回调对应核心视图的 `onTimeChange` / `onCommitRestore`。

## Properties

### initialTime? \{#initialtime\}

```ts
readonly initialTime?: number;
```

Defined in: [rx-plugin-replay-react/src/replayer.tsx:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-react/src/replayer.tsx#L16)

加载完成后落到的时刻（相对会话起点的 ms，默认 0）；之后再改等价于 `seek()`。

---

### onCommitRestore? \{#oncommitrestore\}

```ts
readonly onCommitRestore?: (event) => void;
```

Defined in: [rx-plugin-replay-react/src/replayer.tsx:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-react/src/replayer.tsx#L20)

点 commit 标记后的恢复结果（成功、四种拒绝或抛错）。

#### Parameters

| Parameter | Type                                                                                                 |
| --------- | ---------------------------------------------------------------------------------------------------- |
| `event`   | [`ReplayerCommitRestoreEvent`](/api/rx-plugin-replay-react/interfaces/ReplayerCommitRestoreEvent.md) |

#### Returns

`void`

---

### onTimeChange? \{#ontimechange\}

```ts
readonly onTimeChange?: (timeMs) => void;
```

Defined in: [rx-plugin-replay-react/src/replayer.tsx:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-react/src/replayer.tsx#L18)

播放 / 跳转导致回放时刻变化。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `timeMs`  | `number` |

#### Returns

`void`

---

### replay \{#replay\}

```ts
readonly replay: ReplayManager;
```

Defined in: [rx-plugin-replay-react/src/replayer.tsx:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-react/src/replayer.tsx#L12)

录制门面（`rx.replay`）。换实例会重新加载。

---

### sessionId \{#sessionid\}

```ts
readonly sessionId: string;
```

Defined in: [rx-plugin-replay-react/src/replayer.tsx:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-react/src/replayer.tsx#L14)

要回放的会话。换会话会重新加载，不重建组件。
