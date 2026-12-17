# HttpRequestBuildError

Defined in: [rx-adapter-http/src/errors.ts:270](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/errors.ts#L270)

请求在**发出之前**就构造失败（US-212 AC#12 / #34）。

## Remarks

存在的唯一理由是把「本地数据/配置有问题」从「网络断了」里摘出来。
`JSON.stringify` 遇 bigint 抛的是 `TypeError`，与 `fetch` 传输失败抛的**完全同型**；
若让它落进 `classify()`，就会被包成 `NetworkOfflineError`，
进而被 `offlineFallback` 静默换成陈旧缓存——脏数据与配置 bug 从此永远浮不出来。

五种成因共用一个类、由 [HttpRequestBuildError.reason](#reason) 区分，理由同
[HttpPaginationError](/api/rx-adapter-http/classes/HttpPaginationError.md)：调用侧的处置一致（修本地，别重试），
拆成五个类只会让 catch 侧多写四个 `instanceof`。

`method` 与 `url` 两条针对的是**同一个陷阱的另外两个入口**：`fetch` 对
「`GET` 带 body」与「URL 解析不了」抛的都是裸 `TypeError`，与传输失败同型，
落进 `classify()` 后同样会变成一次静默的缓存降级。它们不是理论边界——
把 `onFetchMetadata` 的方法覆盖成 `GET`（它恒带 body）就能走到第一条。

`id` 那一条是**数据**问题而不是配置问题，这正是它不归 [HttpConfigError](/api/rx-adapter-http/classes/HttpConfigError.md) 的理由：
主键为空时 `PUT /Recipe/` 会被不少路由框架读成集合端点，一次更新静默变成一次批量写；
而没有任何配置项改了能修好它，报成配置错误只会把排查方向指向一个不存在的选项。

**不带 `status`**，但也**不是**网络错误：`isNetworkError` 的 5 条判据一条都不命中，
于是既不会被降级回退，也不会被误报成远端故障。

## Extends

- [`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md)

## Constructors

### Constructor

```ts
new HttpRequestBuildError(
   reason,
   operation,
   detail
): HttpRequestBuildError;
```

Defined in: [rx-adapter-http/src/errors.ts:271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/errors.ts#L271)

#### Parameters

| Parameter   | Type                                                                                      |
| ----------- | ----------------------------------------------------------------------------------------- |
| `reason`    | [`HttpRequestBuildFailure`](/api/rx-adapter-http/type-aliases/HttpRequestBuildFailure.md) |
| `operation` | `string`                                                                                  |
| `detail`    | `string`                                                                                  |

#### Returns

`HttpRequestBuildError`

#### Overrides

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`constructor`](/api/rx-adapter-http/classes/HttpAdapterError.md#constructor)

## Properties

### cause? \{#cause\}

```ts
cause?: unknown;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es2022.error.d.ts:24

#### Inherited from

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`cause`](/api/rx-adapter-http/classes/HttpAdapterError.md#cause)

---

### code \{#code\}

```ts
readonly code: string;
```

Defined in: [rx-adapter-http/src/errors.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/errors.ts#L29)

#### Inherited from

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`code`](/api/rx-adapter-http/classes/HttpAdapterError.md#code)

---

### message \{#message\}

```ts
message: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1075

#### Inherited from

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`message`](/api/rx-adapter-http/classes/HttpAdapterError.md#message)

---

### name \{#name\}

```ts
name: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1074

#### Inherited from

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`name`](/api/rx-adapter-http/classes/HttpAdapterError.md#name)

---

### operation \{#operation\}

```ts
readonly operation: string;
```

Defined in: [rx-adapter-http/src/errors.ts:273](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/errors.ts#L273)

---

### reason \{#reason\}

```ts
readonly reason: HttpRequestBuildFailure;
```

Defined in: [rx-adapter-http/src/errors.ts:272](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/errors.ts#L272)

---

### stack? \{#stack\}

```ts
stack?: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1076

#### Inherited from

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`stack`](/api/rx-adapter-http/classes/HttpAdapterError.md#stack)

---

### stackTraceLimit \{#stacktracelimit\}

```ts
static stackTraceLimit: number;
```

Defined in: node\_modules/.pnpm/@types+node@26.6.11/node\_modules/@types/node/globals.d.ts:67

The `Error.stackTraceLimit` property specifies the number of stack frames
collected by a stack trace (whether generated by `new Error().stack` or
`Error.captureStackTrace(obj)`).

The default value is `10` but may be set to any valid JavaScript number. Changes
will affect any stack trace captured _after_ the value has been changed.

If set to a non-number value, or set to a negative number, stack traces will
not capture any frames.

#### Inherited from

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`stackTraceLimit`](/api/rx-adapter-http/classes/HttpAdapterError.md#stacktracelimit)

## Methods

### captureStackTrace() \{#capturestacktrace\}

```ts
static captureStackTrace(targetObject, constructorOpt?): void;
```

Defined in: node\_modules/.pnpm/@types+node@26.6.11/node\_modules/@types/node/globals.d.ts:51

Creates a `.stack` property on `targetObject`, which when accessed returns
a string representing the location in the code at which
`Error.captureStackTrace()` was called.

```js
const myObject = {};
Error.captureStackTrace(myObject);
myObject.stack; // Similar to `new Error().stack`
```

The first line of the trace will be prefixed with
`${myObject.name}: ${myObject.message}`.

The optional `constructorOpt` argument accepts a function. If given, all frames
above `constructorOpt`, including `constructorOpt`, will be omitted from the
generated stack trace.

The `constructorOpt` argument is useful for hiding implementation
details of error generation from the user. For instance:

```js
function a() {
  b();
}

function b() {
  c();
}

function c() {
  // Create an error without stack trace to avoid calculating the stack trace twice.
  const { stackTraceLimit } = Error;
  Error.stackTraceLimit = 0;
  const error = new Error();
  Error.stackTraceLimit = stackTraceLimit;

  // Capture the stack trace above function b
  Error.captureStackTrace(error, b); // Neither function c, nor b is included in the stack trace
  throw error;
}

a();
```

#### Parameters

| Parameter         | Type       |
| ----------------- | ---------- |
| `targetObject`    | `object`   |
| `constructorOpt?` | `Function` |

#### Returns

`void`

#### Inherited from

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`captureStackTrace`](/api/rx-adapter-http/classes/HttpAdapterError.md#capturestacktrace)

---

### prepareStackTrace() \{#preparestacktrace\}

```ts
static prepareStackTrace(err, stackTraces): any;
```

Defined in: node\_modules/.pnpm/@types+node@26.6.11/node\_modules/@types/node/globals.d.ts:55

#### Parameters

| Parameter     | Type         |
| ------------- | ------------ |
| `err`         | `Error`      |
| `stackTraces` | `CallSite`[] |

#### Returns

`any`

#### See

https://v8.dev/docs/stack-trace-api#customizing-stack-traces

#### Inherited from

[`HttpAdapterError`](/api/rx-adapter-http/classes/HttpAdapterError.md).[`prepareStackTrace`](/api/rx-adapter-http/classes/HttpAdapterError.md#preparestacktrace)
