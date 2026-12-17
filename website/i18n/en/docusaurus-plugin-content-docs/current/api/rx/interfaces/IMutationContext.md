# IMutationContext

Defined in: [rx/src/repository/query.interface.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query.interface.ts#L167)

操作上下文

## Extends

- [`AiaoRxContext`](/api/rx/interfaces/AiaoRxContext.md)

## Extended by

- [`InsertSqlOptions`](/api/rx-adapter-sqlite-core/interfaces/InsertSqlOptions.md)

## Properties

### clientId? \{#clientid\}

```ts
clientId?: string;
```

Defined in: [rx/src/rx.interface.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L75)

客户端唯一 ID

#### Remarks

**强烈不建议业务方手动写入**：`AiaoRx.init()` 在 `clientId` 缺省时
自动生成 UUID 并固化为单例生命周期的一部分。手动赋值的字符串若与他
tab 冲突，pull/push 的"自己消息过滤"会失效，导致本 tab 把自己刚推送
的变更误判成他人变更再拉回来。

#### Inherited from

[`AiaoRxContext`](/api/rx/interfaces/AiaoRxContext.md).[`clientId`](/api/rx/interfaces/AiaoRxContext.md#clientid)

---

### createdAt? \{#createdat\}

```ts
createdAt?: Date;
```

Defined in: [rx/src/repository/query.interface.ts:178](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query.interface.ts#L178)

---

### returning? \{#returning\}

```ts
returning?: false;
```

Defined in: [rx/src/repository/query.interface.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query.interface.ts#L171)

是否返回数据

---

### updatedAt? \{#updatedat\}

```ts
updatedAt?: Date;
```

Defined in: [rx/src/repository/query.interface.ts:176](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/query.interface.ts#L176)

自定义更新时间

---

### userId? \{#userid\}

```ts
userId?: string;
```

Defined in: [rx/src/rx.interface.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L64)

当前登录用户 ID

适配器写实体行时用它填 `createdBy` / `updatedBy` 审计字段（实体声明了这两列才写）。
同步不按它做行级过滤；只同步一部分行要用 `SyncType.Filter` 的 `remote.filter()`。

#### Inherited from

[`AiaoRxContext`](/api/rx/interfaces/AiaoRxContext.md).[`userId`](/api/rx/interfaces/AiaoRxContext.md#userid)
