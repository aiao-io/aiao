# InsertSqlOptions

Defined in: [rx-adapter-sqlite-core/src/entity/insert\_sql.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/entity/insert_sql.ts#L24)

生成插入 SQL 时的选项。

## Extends

- [`IMutationContext`](/api/rx/interfaces/IMutationContext.md)

## Properties

### clientId? \{#clientid\}

```ts
clientId?: string;
```

Defined in: packages/rx/dist/rx.interface.d.ts:71

客户端唯一 ID

#### Remarks

**强烈不建议业务方手动写入**：`AiaoRx.init()` 在 `clientId` 缺省时
自动生成 UUID 并固化为单例生命周期的一部分。手动赋值的字符串若与他
tab 冲突，pull/push 的"自己消息过滤"会失效，导致本 tab 把自己刚推送
的变更误判成他人变更再拉回来。

#### Inherited from

[`IMutationContext`](/api/rx/interfaces/IMutationContext.md).[`clientId`](/api/rx/interfaces/IMutationContext.md#clientid)

---

### createdAt? \{#createdat\}

```ts
createdAt?: Date;
```

Defined in: packages/rx/dist/repository/query.interface.d.ts:109

#### Inherited from

[`IMutationContext`](/api/rx/interfaces/IMutationContext.md).[`createdAt`](/api/rx/interfaces/IMutationContext.md#createdat)

---

### encryption? \{#encryption\}

```ts
encryption?: EncryptionContext;
```

Defined in: [rx-adapter-sqlite-core/src/entity/insert\_sql.ts:26](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/entity/insert_sql.ts#L26)

---

### returning? \{#returning\}

```ts
returning?: false;
```

Defined in: packages/rx/dist/repository/query.interface.d.ts:104

是否返回数据

#### Inherited from

[`IMutationContext`](/api/rx/interfaces/IMutationContext.md).[`returning`](/api/rx/interfaces/IMutationContext.md#returning)

---

### updatedAt? \{#updatedat\}

```ts
updatedAt?: Date;
```

Defined in: packages/rx/dist/repository/query.interface.d.ts:108

自定义更新时间

#### Inherited from

[`IMutationContext`](/api/rx/interfaces/IMutationContext.md).[`updatedAt`](/api/rx/interfaces/IMutationContext.md#updatedat)

---

### useReplace? \{#usereplace\}

```ts
useReplace?: boolean;
```

Defined in: [rx-adapter-sqlite-core/src/entity/insert\_sql.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/entity/insert_sql.ts#L25)

---

### userId? \{#userid\}

```ts
userId?: string;
```

Defined in: packages/rx/dist/rx.interface.d.ts:61

当前登录用户 ID

适配器写实体行时用它填 `createdBy` / `updatedBy` 审计字段（实体声明了这两列才写）。
同步不按它做行级过滤；只同步一部分行要用 `SyncType.Filter` 的 `remote.filter()`。

#### Inherited from

[`IMutationContext`](/api/rx/interfaces/IMutationContext.md).[`userId`](/api/rx/interfaces/IMutationContext.md#userid)
