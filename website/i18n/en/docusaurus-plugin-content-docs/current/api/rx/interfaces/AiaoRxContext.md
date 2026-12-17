# AiaoRxContext

Defined in: [rx/src/rx.interface.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L57)

AiaoRx 环境上下文

用于把"全局环境变量"在 AiaoRx 单例内共享；字段都是**可选**的——
没填的字段同步代码会以 `undefined` 跳过（典型场景：未登录状态下没有 `userId`）。

## Extended by

- [`IMutationContext`](/api/rx/interfaces/IMutationContext.md)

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

---

### userId? \{#userid\}

```ts
userId?: string;
```

Defined in: [rx/src/rx.interface.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx.interface.ts#L64)

当前登录用户 ID

适配器写实体行时用它填 `createdBy` / `updatedBy` 审计字段（实体声明了这两列才写）。
同步不按它做行级过滤；只同步一部分行要用 `SyncType.Filter` 的 `remote.filter()`。
