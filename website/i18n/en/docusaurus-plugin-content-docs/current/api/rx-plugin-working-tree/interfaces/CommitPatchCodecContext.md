# CommitPatchCodecContext

Defined in: [rx-plugin-working-tree/src/commit/commit-codec.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-codec.ts#L94)

commit 侧 patch 编解码与 at-rest 校验所需的上下文。

## Remarks

在 [WorkingTreePatchCodecContext](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md) 上只加一项
[CommitPatchCodecContext.isEncryptedAtRest](#isencryptedatrest)；两个元数据解析器的分工不变，见那边的说明。

## Extends

- [`WorkingTreePatchCodecContext`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md)

## Properties

### isEncryptedAtRest? \{#isencryptedatrest\}

```ts
readonly isEncryptedAtRest?: CommitEncryptedAtRestRecognizer;
```

Defined in: [rx-plugin-working-tree/src/commit/commit-codec.ts:102](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/commit/commit-codec.ts#L102)

at-rest 形态判定器；**缺省不等于放行**。

#### Remarks

只有「这一批 patch 里压根没有加密列的值要判」时才可以不给。一旦有值要判而它缺席，
[assertCommitUnitsEncryptedAtRest](/api/rx-plugin-working-tree/functions/assertCommitUnitsEncryptedAtRest.md) 抛 [CommitEncryptedAtRestError](/api/rx-plugin-working-tree/classes/CommitEncryptedAtRestError.md)。

---

### resolveEntityMetadata? \{#resolveentitymetadata\}

```ts
readonly resolveEntityMetadata?: AiaoRxChangeEntityMetadataResolver;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts:65](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts#L65)

外键列反查对端实体元数据；缺省时外键列按本实体已声明的类型处理

#### Inherited from

[`WorkingTreePatchCodecContext`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md).[`resolveEntityMetadata`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md#resolveentitymetadata)

---

### resolveTargetMetadata \{#resolvetargetmetadata\}

```ts
readonly resolveTargetMetadata: (entity, namespace) =>
  | Readonly<EntityMetadataType>
  | undefined;
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-patch-codec.ts#L63)

按 `(entity, namespace)` 解析 patch 所属实体的元数据

#### Parameters

| Parameter   | Type     |
| ----------- | -------- |
| `entity`    | `string` |
| `namespace` | `string` |

#### Returns

\| `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;
\| `undefined`

#### Inherited from

[`WorkingTreePatchCodecContext`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md).[`resolveTargetMetadata`](/api/rx-plugin-working-tree/interfaces/WorkingTreePatchCodecContext.md#resolvetargetmetadata)
