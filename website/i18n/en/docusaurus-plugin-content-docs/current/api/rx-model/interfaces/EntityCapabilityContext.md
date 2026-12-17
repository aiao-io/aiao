# EntityCapabilityContext

Defined in: [rx-model/src/entity-capabilities.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L38)

[deriveEntityCapabilities](/api/rx-model/functions/deriveEntityCapabilities.md) 的实例侧上下文。

## Properties

### databaseScope? \{#databasescope\}

```ts
readonly databaseScope?: string;
```

Defined in: [rx-model/src/entity-capabilities.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L59)

本库所属的作用域键（`rx.grants.databaseScope`，US-039）：取库级作用域的实体按它查快照

#### Remarks

实体级、按行与待建的行都看这一个键。没传时这类实体的规则形式按缺权限关闭；按属性取作用域的实体不看它。

---

### grants? \{#grants\}

```ts
readonly grants?: AiaoRxGrantSnapshot;
```

Defined in: [rx-model/src/entity-capabilities.ts:52](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L52)

授权快照（`rx.grants.snapshot`，US-029）：规则形式的操作按它派生

#### Remarks

没传与快照未取到一样，规则形式一律关闭。界面要随快照变化重算（订阅 `rx.grants.snapshot$`）。

---

### readOnly? \{#readonly\}

```ts
readonly readOnly?: boolean;
```

Defined in: [rx-model/src/entity-capabilities.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-capabilities.ts#L45)

实体所在的实例是只读的（`rx.readOnly`，如只读检出位，US-313）：三项全关。

#### Remarks

只读实例的公开写入口一律抛 `AiaoRxReadOnlyError`，出了写控件也只会点出一个错误。
