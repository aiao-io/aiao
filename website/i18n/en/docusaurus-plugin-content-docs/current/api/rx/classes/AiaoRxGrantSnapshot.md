# AiaoRxGrantSnapshot

Defined in: [rx/src/grants/grant-snapshot.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L112)

授权快照：不可变的值

## Remarks

只有两种取得方式：[AiaoRxGrantSnapshot.UNKNOWN](#unknown)，或经 [AiaoRxGrantSnapshot.known](#known) 校验并规范化。
两份快照「状态、来源、授权」都相同即 [AiaoRxGrantSnapshot.equals](#equals)，不比取得时间：同样的授权再刷新一次不算变化。

## Example

```typescript
const snapshot = rx.grants.snapshot;
if (snapshot.has(`tenant:${item.tenantId}`, 'edit')) showEditButton();
```

## Properties

### grants \{#grants\}

```ts
readonly grants: readonly AiaoRxGrant[];
```

Defined in: [rx/src/grants/grant-snapshot.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L128)

规范化后的授权：按作用域排序，每个作用域的权限名排序去重；未取到时为空

---

### source \{#source\}

```ts
readonly source: AiaoRxGrantSource | undefined;
```

Defined in: [rx/src/grants/grant-snapshot.ts:130](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L130)

来源；未取到时为 `undefined`

---

### status \{#status\}

```ts
readonly status: AiaoRxGrantStatus;
```

Defined in: [rx/src/grants/grant-snapshot.ts:126](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L126)

快照状态

---

### updatedAt \{#updatedat\}

```ts
readonly updatedAt: Date | undefined;
```

Defined in: [rx/src/grants/grant-snapshot.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L132)

取得时间；未取到时为 `undefined`

---

### UNKNOWN \{#unknown\}

```ts
readonly static UNKNOWN: AiaoRxGrantSnapshot;
```

Defined in: [rx/src/grants/grant-snapshot.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L117)

还没取到：判定一律拒绝

## Methods

### equals() \{#equals\}

```ts
equals(other): boolean;
```

Defined in: [rx/src/grants/grant-snapshot.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L170)

两份快照的内容是否相同：状态、来源与授权都相同（不比取得时间）

#### Parameters

| Parameter | Type                  | Description |
| --------- | --------------------- | ----------- |
| `other`   | `AiaoRxGrantSnapshot` | 另一份快照  |

#### Returns

`boolean`

---

### has() \{#has\}

```ts
has(scope, permission): boolean;
```

Defined in: [rx/src/grants/grant-snapshot.ts:161](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L161)

调用者在这个作用域上有没有这项权限

#### Parameters

| Parameter    | Type     | Description             |
| ------------ | -------- | ----------------------- |
| `scope`      | `string` | 作用域键，如 `tenant:a` |
| `permission` | `string` | 权限名，如 `edit`       |

#### Returns

`boolean`

未取到时恒为 `false`

---

### known() \{#known\}

```ts
static known(
   grants,
   source,
   updatedAt
): AiaoRxGrantSnapshot;
```

Defined in: [rx/src/grants/grant-snapshot.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-snapshot.ts#L145)

已取到的快照

#### Parameters

| Parameter   | Type                                                             | Description              |
| ----------- | ---------------------------------------------------------------- | ------------------------ |
| `grants`    | readonly [`AiaoRxGrant`](/api/rx/interfaces/AiaoRxGrant.md)[]    | 调用者在各作用域上的权限 |
| `source`    | [`AiaoRxGrantSource`](/api/rx/type-aliases/AiaoRxGrantSource.md) | 来源                     |
| `updatedAt` | `Date`                                                           | 取得时间                 |

#### Returns

`AiaoRxGrantSnapshot`

#### Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 授权形状不对、来源不认识
