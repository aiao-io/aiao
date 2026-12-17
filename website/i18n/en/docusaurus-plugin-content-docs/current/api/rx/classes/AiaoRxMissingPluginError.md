# AiaoRxMissingPluginError

Defined in: [rx/src/AiaoRxError.ts:164](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L164)

声明了某个策略、却没装提供它的插件。

## Remarks

US-025 阶段 B 把 QueryCache 读引擎搬进 `@aiao/rx-plugin-querycache`，但
`SyncType.QueryCache` 这个取值留在核心（策略轴闭合，`Repository` 的分支要靠它判定）。
缺口因此是结构性的：配置写得出来，实现可能不在。

阶段 D 之后同一个实体有**两个**这样的缺口：读引擎在 querycache 插件，出站队列在
`@aiao/rx-plugin-sync`。两处各抛各的，靠 [AiaoRxMissingPluginError.subject](#subject) 区分 ——
装了一个没装另一个的人，读到的必须是还缺哪一半，而不是一句对他已经不成立的
「引擎没装」。

抛在 `connect()` 里而不是等到第一次 `find()`：配置错误要在启动时响。也**不降级为本地读**
—— 降级之后调用方看到的是「远端没有数据」，与 [AiaoRxQueryCacheCapabilityError](/api/rx/classes/AiaoRxQueryCacheCapabilityError.md)
拒绝降级是同一条理由。

## Example

```typescript
import { aiaoRxPluginQueryCache } from '@aiao/rx-plugin-querycache';

rx.use(aiaoRxPluginQueryCache);
await rx.connect('sqlite');
```

## Extends

- [`AiaoRxError`](/api/rx/classes/AiaoRxError.md)

## Constructors

### Constructor

```ts
new AiaoRxMissingPluginError(
   entity,
   capability,
   packageName,
   registration,
   subject?
): AiaoRxMissingPluginError;
```

Defined in: [rx/src/AiaoRxError.ts:167](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L167)

#### Parameters

| Parameter      | Type     | Default value | Description                                           |
| -------------- | -------- | ------------- | ----------------------------------------------------- |
| `entity`       | `string` | `undefined`   | 触发这条错误的实体名（元数据里的 `name`）             |
| `capability`   | `string` | `undefined`   | 该实体声明的、需要插件支撑的能力                      |
| `packageName`  | `string` | `undefined`   | 要安装的包名                                          |
| `registration` | `string` | `undefined`   | 装上之后的注册写法                                    |
| `subject?`     | `string` | `'engine'`    | 缺的那一半叫什么，嵌进 `no ${subject} is installed`。 |

#### Returns

`AiaoRxMissingPluginError`

#### Overrides

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`constructor`](/api/rx/classes/AiaoRxError.md#constructor)

## Properties

### capability \{#capability\}

```ts
readonly capability: string;
```

Defined in: [rx/src/AiaoRxError.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L171)

该实体声明的、需要插件支撑的能力

---

### cause? \{#cause\}

```ts
cause?: unknown;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es2022.error.d.ts:24

#### Inherited from

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`cause`](/api/rx/classes/AiaoRxError.md#cause)

---

### code \{#code\}

```ts
readonly code: "RX_PLUGIN_MISSING";
```

Defined in: [rx/src/AiaoRxError.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L165)

---

### entity \{#entity\}

```ts
readonly entity: string;
```

Defined in: [rx/src/AiaoRxError.ts:169](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L169)

触发这条错误的实体名（元数据里的 `name`）

---

### message \{#message\}

```ts
message: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1075

#### Inherited from

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`message`](/api/rx/classes/AiaoRxError.md#message)

---

### name \{#name\}

```ts
name: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1074

#### Inherited from

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`name`](/api/rx/classes/AiaoRxError.md#name)

---

### packageName \{#packagename\}

```ts
readonly packageName: string;
```

Defined in: [rx/src/AiaoRxError.ts:173](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L173)

要安装的包名

---

### registration \{#registration\}

```ts
readonly registration: string;
```

Defined in: [rx/src/AiaoRxError.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L175)

装上之后的注册写法

---

### stack? \{#stack\}

```ts
stack?: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1076

#### Inherited from

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`stack`](/api/rx/classes/AiaoRxError.md#stack)

---

### subject \{#subject\}

```ts
readonly subject: string = 'engine';
```

Defined in: [rx/src/AiaoRxError.ts:181](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L181)

缺的那一半叫什么，嵌进 `no ${subject} is installed`。

#### Default Value

`'engine'`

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

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`stackTraceLimit`](/api/rx/classes/AiaoRxError.md#stacktracelimit)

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

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`captureStackTrace`](/api/rx/classes/AiaoRxError.md#capturestacktrace)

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

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`prepareStackTrace`](/api/rx/classes/AiaoRxError.md#preparestacktrace)
