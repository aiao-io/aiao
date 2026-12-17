# BATCH_TIMEOUT

```ts
const BATCH_TIMEOUT: object;
```

Defined in: [rx-adapter-sqlite-core/src/sqlite-client.utils.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/sqlite-client.utils.ts#L23)

变更事件批处理超时档位（毫秒）。
越短延迟越低但 CPU 唤醒越频繁；越长越省电但 UI 响应延后。

- `IMMEDIATE` (0): 同步派发，仅在测试场景使用
- `FAST` (4): 约一帧内合并
- `BALANCED` (16): 默认值，约一帧（60fps）
- `POWER_SAVE` (50): 移动端 / 后台场景

## Type Declaration

### BALANCED \{#balanced\}

```ts
readonly BALANCED: 16 = 16;
```

### FAST \{#fast\}

```ts
readonly FAST: 4 = 4;
```

### IMMEDIATE \{#immediate\}

```ts
readonly IMMEDIATE: 0 = 0;
```

### POWER\_SAVE \{#power_save\}

```ts
readonly POWER_SAVE: 50 = 50;
```
