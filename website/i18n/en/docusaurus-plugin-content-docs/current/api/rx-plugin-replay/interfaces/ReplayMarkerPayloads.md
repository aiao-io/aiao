# ReplayMarkerPayloads

Defined in: [rx-plugin-replay/src/markers.ts:27](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/markers.ts#L27)

各标记 tag 对应的 payload 形状。

## Properties

### rx-replay:commit \{#rx-replaycommit\}

```ts
readonly "rx-replay:commit": object;
```

Defined in: [rx-plugin-replay/src/markers.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/markers.ts#L28)

#### branchId

```ts
readonly branchId: string;
```

#### commitId

```ts
readonly commitId: string;
```

---

### rx-replay:gap \{#rx-replaygap\}

```ts
readonly "rx-replay:gap": object;
```

Defined in: [rx-plugin-replay/src/markers.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/markers.ts#L30)

#### reason

```ts
readonly reason: "stash_unavailable";
```

---

### rx-replay:truncated \{#rx-replaytruncated\}

```ts
readonly "rx-replay:truncated": object;
```

Defined in: [rx-plugin-replay/src/markers.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay/src/markers.ts#L29)

#### code

```ts
readonly code: ReplayTruncatedCode;
```

#### limitBytes

```ts
readonly limitBytes: number;
```
