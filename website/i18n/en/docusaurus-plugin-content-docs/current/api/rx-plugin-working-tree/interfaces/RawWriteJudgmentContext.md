# RawWriteJudgmentContext

Defined in: [rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts#L53)

一次 raw 调用的判定上下文

## Remarks

`domain` 是注入的——判定不自带清单。自带一份就是 spec.md 明令禁止的第二份真相，而这一份恰好是
「哪些表受保护」的定义，漂移的代价是静默放行。

**与核心的 `RawWriteContext` 不是一回事，所以不同名。** 那一个是适配器与核心之间的**接缝**
（能力位 + 一个转交入口），这一个是判定的**输入**（域）。同名会让「适配器交出来的
那份能不能直接喂给判定」变成要逐字段回忆的问题，而两者恰好都有 `capabilityEnabled`——
结构类型于是会在某些方向上悄悄放行。

## Properties

### capabilityEnabled \{#capabilityenabled\}

```ts
readonly capabilityEnabled: boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts#L55)

这个数据库启用提交能力了吗；未启用即第 1 步放行

---

### domain \{#domain\}

```ts
readonly domain: VersionedDomainView;
```

Defined in: [rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/raw-write-judgment.ts#L58)

版本化域视图，来自 `buildVersionedDomain()` 的同一份清单
