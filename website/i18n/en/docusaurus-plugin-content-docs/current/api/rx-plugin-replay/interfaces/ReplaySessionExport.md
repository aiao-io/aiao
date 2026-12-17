# ReplaySessionExport

Defined in: [rx-plugin-replay/src/types.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L72)

`exportSession()` 的结果：会话概要 + 按 `seq` 排好的全部事件。

## Properties

### events \{#events\}

```ts
readonly events: readonly eventWithTime[];
```

Defined in: [rx-plugin-replay/src/types.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L76)

---

### format \{#format\}

```ts
readonly format: "aiao-rx-replay-session";
```

Defined in: [rx-plugin-replay/src/types.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L73)

---

### session \{#session\}

```ts
readonly session: ReplaySessionInfo;
```

Defined in: [rx-plugin-replay/src/types.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L75)

---

### version \{#version\}

```ts
readonly version: 1;
```

Defined in: [rx-plugin-replay/src/types.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/types.ts#L74)
