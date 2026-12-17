# CommitCapabilityInfo

Defined in: [rx-plugin-working-tree/src/commit/commit-capability.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-capability.ts#L46)

库里那一行能力状态的只读视图。

## Extends

- [`CommitCapabilityVersions`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityVersions.md)

## Properties

### codecVersion \{#codecversion\}

```ts
readonly codecVersion: number;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-capability.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-capability.ts#L42)

patch 编解码版本

#### Inherited from

[`CommitCapabilityVersions`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityVersions.md).[`codecVersion`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityVersions.md#codecversion)

---

### enabled \{#enabled\}

```ts
readonly enabled: boolean;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-capability.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-capability.ts#L48)

是否已启用提交能力

---

### enabledAt \{#enabledat\}

```ts
readonly enabledAt: Date | null;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-capability.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-capability.ts#L50)

启用时刻；未启用时为 `null`

---

### protocolVersion \{#protocolversion\}

```ts
readonly protocolVersion: number;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-capability.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-capability.ts#L38)

命令层协议版本

#### Inherited from

[`CommitCapabilityVersions`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityVersions.md).[`protocolVersion`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityVersions.md#protocolversion)

---

### schemaVersion \{#schemaversion\}

```ts
readonly schemaVersion: number;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-capability.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-capability.ts#L40)

提交图物理形状版本

#### Inherited from

[`CommitCapabilityVersions`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityVersions.md).[`schemaVersion`](/api/rx-plugin-working-tree/interfaces/CommitCapabilityVersions.md#schemaversion)
