# WorkingTreeEnableIfEmptyResult

```ts
type WorkingTreeEnableIfEmptyResult =
  | {
      capability: CommitCapabilityInfo;
      kind: 'enabled';
    }
  | {
      capability: CommitCapabilityInfo;
      kind: 'already_enabled';
    }
  | {
      kind: 'not_empty';
    };
```

Defined in: [rx-plugin-working-tree/src/working-tree/working-tree-facade.ts:144](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/working-tree-facade.ts#L144)

[WorkingTreeManager.enableIfEmpty](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md#enableifempty) 的三种结局。

## Union Members

### Type Literal

```ts
{
  capability: CommitCapabilityInfo;
  kind: 'enabled';
}
```

#### capability

```ts
readonly capability: CommitCapabilityInfo;
```

启用后的能力信息

#### kind

```ts
readonly kind: "enabled";
```

判别位：本次调用完成了启用

---

### Type Literal

```ts
{
  capability: CommitCapabilityInfo;
  kind: 'already_enabled';
}
```

#### capability

```ts
readonly capability: CommitCapabilityInfo;
```

现状的能力信息

#### kind

```ts
readonly kind: "already_enabled";
```

判别位：库本来就已启用，本次调用什么都没改

---

### Type Literal

```ts
{
  kind: 'not_empty';
}
```

#### kind

```ts
readonly kind: "not_empty";
```

判别位：库里已有内容，按规则不自动启用；手动 `enable()` 仍可用

## Remarks

做成判别联合而不是 `{ enabled: boolean; … }`：三种结局各有各的载荷——`enabled` 与
`already_enabled` 带能力信息，`not_empty` 什么都没有。拍平成一个对象就要给「没发生的
那次启用」编造一份能力信息（或可空字段），调用方被迫处理四种组合，其中两种是假的。
