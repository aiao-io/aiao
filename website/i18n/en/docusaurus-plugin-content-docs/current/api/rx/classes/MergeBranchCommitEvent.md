# MergeBranchCommitEvent

Defined in: [rx/src/rx-events.ts:466](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L466)

分支合并提交事件

## Extends

- [`MergeBranchEventBase`](/api/rx/classes/MergeBranchEventBase.md)

## Constructors

### Constructor

```ts
new MergeBranchCommitEvent(sourceBranch, targetBranch): MergeBranchCommitEvent;
```

Defined in: [rx/src/rx-events.ts:452](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L452)

#### Parameters

| Parameter      | Type     | Description  |
| -------------- | -------- | ------------ |
| `sourceBranch` | `string` | 源分支名称   |
| `targetBranch` | `string` | 目标分支名称 |

#### Returns

`MergeBranchCommitEvent`

#### Inherited from

[`MergeBranchEventBase`](/api/rx/classes/MergeBranchEventBase.md).[`constructor`](/api/rx/classes/MergeBranchEventBase.md#constructor)

## Properties

### sourceBranch \{#sourcebranch\}

```ts
readonly sourceBranch: string;
```

Defined in: [rx/src/rx-events.ts:454](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L454)

源分支名称

#### Inherited from

[`MergeBranchEventBase`](/api/rx/classes/MergeBranchEventBase.md).[`sourceBranch`](/api/rx/classes/MergeBranchEventBase.md#sourcebranch)

---

### targetBranch \{#targetbranch\}

```ts
readonly targetBranch: string;
```

Defined in: [rx/src/rx-events.ts:456](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L456)

目标分支名称

#### Inherited from

[`MergeBranchEventBase`](/api/rx/classes/MergeBranchEventBase.md).[`targetBranch`](/api/rx/classes/MergeBranchEventBase.md#targetbranch)

---

### type \{#type\}

```ts
readonly type: "MERGE_BRANCH_COMMIT" = MERGE_BRANCH_COMMIT;
```

Defined in: [rx/src/rx-events.ts:467](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-events.ts#L467)
