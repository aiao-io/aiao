# AiaoRxBranchSwitchFailureContext

Defined in: [rx/src/rx-plugin-system.ts:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L190)

[AiaoRxSystemContribution.settleBranchSwitchFailure](/api/rx/interfaces/AiaoRxSystemContribution.md#settlebranchswitchfailure) 拿到的上下文

## Properties

### currentBranchId \{#currentbranchid\}

```ts
readonly currentBranchId: string | null;
```

Defined in: [rx/src/rx-plugin-system.ts:192](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L192)

当前分支 id；这次失败没有切走，它仍然是 active 的那一条

---

### error \{#error\}

```ts
readonly error: unknown;
```

Defined in: [rx/src/rx-plugin-system.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L198)

让这次切换失败的那个错误；贡献方按自己认识的类型去认，认不出就什么都不做

---

### targetBranchId \{#targetbranchid\}

```ts
readonly targetBranchId: string;
```

Defined in: [rx/src/rx-plugin-system.ts:195](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L195)

这次没切成的目标分支 id
