# DevToolsProtocolHelloPayload

Defined in: [rx-devtools/src/v2/wire.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L109)

`PROTOCOL_HELLO` 载荷。

## Properties

### supportedVersions \{#supportedversions\}

```ts
readonly supportedVersions: readonly number[];
```

Defined in: [rx-devtools/src/v2/wire.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/wire.ts#L111)

非空、严格降序、去重、≤ 8 项，每项 1–255。
