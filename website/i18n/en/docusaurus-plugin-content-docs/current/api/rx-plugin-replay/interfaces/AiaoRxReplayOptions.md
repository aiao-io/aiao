# AiaoRxReplayOptions

Defined in: [rx-plugin-replay/src/options.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/options.ts#L32)

`rx.use(aiaoRxPluginReplay, options)` 的选项。

## Properties

### createRecordingDb \{#createrecordingdb\}

```ts
readonly createRecordingDb: ReplayRecordingDbFactory;
```

Defined in: [rx-plugin-replay/src/options.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/options.ts#L34)

录制库工厂，必填。见 [ReplayRecordingDbFactory](/api/rx-plugin-replay/type-aliases/ReplayRecordingDbFactory.md)。

---

### flush? \{#flush\}

```ts
readonly flush?: object;
```

Defined in: [rx-plugin-replay/src/options.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/options.ts#L43)

事件落库节奏：先到哪个条件就冲刷一次。

#### intervalMs?

```ts
readonly intervalMs?: number;
```

最长缓冲时间。@defaultValue 1000

#### maxEvents?

```ts
readonly maxEvents?: number;
```

最多缓冲条数。@defaultValue 200

---

### limits? \{#limits\}

```ts
readonly limits?: object;
```

Defined in: [rx-plugin-replay/src/options.ts:36](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/options.ts#L36)

体积上限，按 `JSON.stringify` 后的 UTF-8 字节计。超限绝不自动删除旧数据。

#### sessionBytes?

```ts
readonly sessionBytes?: number;
```

单会话上限；超出时该会话停止录制并标为 `truncated`。@defaultValue 16 MiB

#### storeBytes?

```ts
readonly storeBytes?: number;
```

录制库总量上限；达到后拒绝开始新会话。必须 ≥ `sessionBytes`。@defaultValue 128 MiB

---

### record? \{#record\}

```ts
readonly record?: AiaoRxReplayRecordOptions;
```

Defined in: [rx-plugin-replay/src/options.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/options.ts#L50)

脱敏 / 屏蔽选项，`maskAllInputs` 默认 `true`。
