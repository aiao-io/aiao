# DevToolsClock

Defined in: [rx-devtools/src/v2/clock.ts:33](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/clock.ts#L33)

协议时钟端口。

## Remarks

只暴露两件事：读当前时刻、登记一次性延时回调。**刻意不提供 `setInterval`**——
协议里没有任何周期性行为，多给一个原语只会诱导实现写出难以在下游 driver 上推进的轮询。

## Methods

### now() \{#now\}

```ts
now(): number;
```

Defined in: [rx-devtools/src/v2/clock.ts:40](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/clock.ts#L40)

当前时刻，单位毫秒。

#### Returns

`number`

#### Remarks

只用于计算「已过去多久」，不得当作 wire 上的 `timestamp` 之外的身份来源。

---

### setTimeout() \{#settimeout\}

```ts
setTimeout(handler, delayMs): DevToolsCancelTimer;
```

Defined in: [rx-devtools/src/v2/clock.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/v2/clock.ts#L49)

登记一次性延时回调。

#### Parameters

| Parameter | Type         | Description                           |
| --------- | ------------ | ------------------------------------- |
| `handler` | () => `void` | 到期回调；实现不得吞掉它抛出的异常。  |
| `delayMs` | `number`     | 延时毫秒数，必须是非负 safe integer。 |

#### Returns

[`DevToolsCancelTimer`](/api/rx-devtools/type-aliases/DevToolsCancelTimer.md)

取消句柄。
