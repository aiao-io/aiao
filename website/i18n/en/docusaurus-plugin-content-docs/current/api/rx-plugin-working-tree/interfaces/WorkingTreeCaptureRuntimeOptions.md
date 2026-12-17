# WorkingTreeCaptureRuntimeOptions

Defined in: [rx-plugin-working-tree/src/working-tree/capture-hook.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-hook.ts#L83)

构造捕获运行时所需的宿主能力。

## Properties

### domain \{#domain\}

```ts
readonly domain: VersionedDomain;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-hook.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-hook.ts#L88)

版本化域：实体分类固定；可用 getter 返回包含新建影子表的原始 SQL 判定域

---

### entityManager \{#entitymanager\}

```ts
readonly entityManager: EntityManager;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-hook.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-hook.ts#L85)

造工作树单元实例用

---

### newUnitId? \{#newunitid\}

```ts
readonly newUnitId?: () => string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-hook.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-hook.ts#L104)

单元 id 生成器；仅测试需要注入确定值

#### Returns

`string`

---

### systemEntityIdentities \{#systementityidentities\}

```ts
readonly systemEntityIdentities: ReadonlySet<string>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-hook.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-hook.ts#L101)

系统实体的身份集合（`namespace:name`，形如 `rx:AiaoRxBranch`）；命名空间已知时用它

---

### systemEntityNames \{#systementitynames\}

```ts
readonly systemEntityNames: ReadonlySet<string>;
```

Defined in: [rx-plugin-working-tree/src/working-tree/capture-hook.ts:98](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/capture-hook.ts#L98)

系统实体的裸名集合；只有实体名的场合（挂载点 4）用它

#### Remarks

与 [systemEntityIdentities](#systementityidentities) 是同一份登记簿的两种投影，不是两份清单。裸名判定天然
认不出命名空间，因此它只在 [domain](#domain) 不认得这个名字时才有发言权——见
[WorkingTreeCaptureRuntime.targetClassOf](/api/rx-plugin-working-tree/classes/WorkingTreeCaptureRuntime.md#targetclassof)。
