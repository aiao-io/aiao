# SwitchBranchActionReaders

Defined in: [rx-plugin-history/src/switch-branch-actions.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/switch-branch-actions.ts#L28)

算切换分支所需操作要用到的最小仓库能力。

## Remarks

与 BranchChangeReader 同一个理由写成结构化接口：本地仓库与事务执行器给出的
`IRepository` 都接得住，两边的 `find` 入参本就是同一个类型。

## Properties

### branchRepository \{#branchrepository\}

```ts
readonly branchRepository: object;
```

Defined in: [rx-plugin-history/src/switch-branch-actions.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/switch-branch-actions.ts#L30)

读分支行

#### find()

```ts
find(options): Promise<AiaoRxBranch[]>;
```

按条件查分支

##### Parameters

| Parameter | Type                                                                                                                                                                                           | Description |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `options` | [`FindOptions`](/api/rx/interfaces/FindOptions.md)&lt;_typeof_ [`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md), [`AiaoRxBranchRuleGroup`](/api/rx/type-aliases/AiaoRxBranchRuleGroup.md)&gt; | 查询选项    |

##### Returns

`Promise`&lt;[`AiaoRxBranch`](/api/rx/classes/AiaoRxBranch.md)[]&gt;

命中的分支行

---

### changeRepository \{#changerepository\}

```ts
readonly changeRepository: BranchChangeReader;
```

Defined in: [rx-plugin-history/src/switch-branch-actions.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/switch-branch-actions.ts#L41)

读变更行；见 BranchChangeReader
