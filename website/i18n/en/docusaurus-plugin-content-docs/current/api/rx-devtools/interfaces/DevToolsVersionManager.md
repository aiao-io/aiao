# DevToolsVersionManager

Defined in: [rx-devtools/src/connector-types.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L53)

DevTools 实际调用的分支写操作子集。

## Remarks

这里**只能**手写而不能像 [DevToolsAiaoRx](/api/rx-devtools/type-aliases/DevToolsAiaoRx.md) 那样从上游 `Pick`：
`VersionManager` 住在 `@aiao/rx-plugin-history` 里，而本包对它连 peerDependency
都不该有 —— 装不装历史插件是宿主的自由，devtools 不能替宿主决定安装拓扑。

手写带来的漂移风险由 `__tests__/rx-contract.spec.ts` 的编译期断言守住：
那里把真实 `VersionManager` 赋给本类型，上游改签名即编译失败。

返回值一律收成 `Promise<unknown>`：三个方法的真实返回类型并不一致
（`createBranch` 回 `Promise<AiaoRxBranch>`，另两个回 `Promise<void>`），
而连接器只 `await`、不读返回值。

## Methods

### createBranch() \{#createbranch\}

```ts
createBranch(name): Promise<unknown>;
```

Defined in: [rx-devtools/src/connector-types.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L57)

按名字建分支。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `name`    | `string` |

#### Returns

`Promise`&lt;`unknown`&gt;

---

### removeBranch() \{#removebranch\}

```ts
removeBranch(branchId): Promise<unknown>;
```

Defined in: [rx-devtools/src/connector-types.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L59)

删除指定分支。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `branchId` | `string` |

#### Returns

`Promise`&lt;`unknown`&gt;

---

### switchBranch() \{#switchbranch\}

```ts
switchBranch(branchId): Promise<unknown>;
```

Defined in: [rx-devtools/src/connector-types.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/connector-types.ts#L55)

切到指定分支。

#### Parameters

| Parameter  | Type     |
| ---------- | -------- |
| `branchId` | `string` |

#### Returns

`Promise`&lt;`unknown`&gt;
