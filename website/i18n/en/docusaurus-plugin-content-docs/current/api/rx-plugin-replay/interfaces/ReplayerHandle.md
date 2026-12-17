# ReplayerHandle

Defined in: [rx-plugin-replay/src/replayer/mount-replayer.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/replayer/mount-replayer.ts#L31)

[mountReplayer](/api/rx-plugin-replay/functions/mountReplayer.md) 返回的句柄。非就绪态 `play` / `pause` / `seek` 是空操作，`destroy()` 之后一切都是空操作。

## Methods

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-plugin-replay/src/replayer/mount-replayer.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/replayer/mount-replayer.ts#L41)

停播、销毁 rrweb 回放、清空宿主元素。幂等。

#### Returns

`void`

---

### pause() \{#pause\}

```ts
pause(): void;
```

Defined in: [rx-plugin-replay/src/replayer/mount-replayer.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/replayer/mount-replayer.ts#L37)

停在当前时刻。

#### Returns

`void`

---

### play() \{#play\}

```ts
play(): void;
```

Defined in: [rx-plugin-replay/src/replayer/mount-replayer.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/replayer/mount-replayer.ts#L35)

从当前时刻播放；已在末尾则从头播。

#### Returns

`void`

---

### seek() \{#seek\}

```ts
seek(timeMs): void;
```

Defined in: [rx-plugin-replay/src/replayer/mount-replayer.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/replayer/mount-replayer.ts#L39)

跳到相对会话起点 `timeMs` 处（超出范围按边界算）；加载中调用则加载完成后落在最后一次的时刻。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `timeMs`  | `number` |

#### Returns

`void`

---

### update() \{#update\}

```ts
update(options): void;
```

Defined in: [rx-plugin-replay/src/replayer/mount-replayer.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/replayer/mount-replayer.ts#L33)

换 `replay` 或 `sessionId` 重新加载；只改 `initialTime` 等价于 `seek()`。

#### Parameters

| Parameter | Type                                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `options` | `Partial`&lt;`Pick`&lt;[`ReplayerOptions`](/api/rx-plugin-replay/interfaces/ReplayerOptions.md), `"replay"` \| `"sessionId"` \| `"initialTime"`&gt;&gt; |

#### Returns

`void`
