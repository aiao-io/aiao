# AiaoRxIdentityMismatchError

Defined in: [rx/src/system/identity-binding.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L214)

身份对不上

## Remarks

两种来源：

- `database`：本地库绑定的是别的身份。连接被拒，本地数据一行不动；
- `remote`：远端会话实际是别的身份。没有与远端交换任何数据，本地数据一行不动，待推变更留在原处。

唯一的处置是换到该身份自己的库。身份键都是不可逆摘要，文案与字段里没有用户 id 原文；
只有远端报告的 scope 与声明的不同时，两边的 scope 原文写进 [AiaoRxIdentityMismatchError.scopes](#scopes) 与文案：
scope 是后端地址、不含用户信息，写出原文才分得清是写法不一致（尾斜杠、路径段、大小写）还是真连到了别的后端。

## Extends

- [`AiaoRxError`](/api/rx/classes/AiaoRxError.md)

## Extended by

- [`IdentityMismatchError`](/api/rx-plugin-sync/classes/IdentityMismatchError.md)

## Constructors

### Constructor

```ts
new AiaoRxIdentityMismatchError(
   source,
   clientKey,
   foundKeys,
   scopes?
): AiaoRxIdentityMismatchError;
```

Defined in: [rx/src/system/identity-binding.ts:215](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L215)

#### Parameters

| Parameter       | Type                                          | Description                                                                                                                                                   |
| --------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`        | `"remote"` \| `"database"`                    | 在哪一处发现对不上                                                                                                                                            |
| `clientKey`     | `string`                                      | 本客户端声明的身份键                                                                                                                                          |
| `foundKeys`     | readonly `string`[]                           | 另一边的身份键：库里绑定的（可能不止一个），或远端会话报告的                                                                                                  |
| `scopes?`       | \{ `client`: `string`; `remote`: `string`; \} | 远端报告的 scope 与声明的不同时两边的原文：`client` 是本客户端声明的，`remote` 是远端适配器报告的。 scope 相同（只有 subject 不同）或来源是 `database` 时没有 |
| `scopes.client` | `string`                                      | -                                                                                                                                                             |
| `scopes.remote` | `string`                                      | -                                                                                                                                                             |

#### Returns

`AiaoRxIdentityMismatchError`

#### Overrides

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`constructor`](/api/rx/classes/AiaoRxError.md#constructor)

## Properties

### cause? \{#cause\}

```ts
cause?: unknown;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es2022.error.d.ts:24

#### Inherited from

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`cause`](/api/rx/classes/AiaoRxError.md#cause)

---

### clientKey \{#clientkey\}

```ts
readonly clientKey: string;
```

Defined in: [rx/src/system/identity-binding.ts:219](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L219)

本客户端声明的身份键

---

### foundKeys \{#foundkeys\}

```ts
readonly foundKeys: readonly string[];
```

Defined in: [rx/src/system/identity-binding.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L221)

另一边的身份键：库里绑定的（可能不止一个），或远端会话报告的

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

### scopes? \{#scopes\}

```ts
readonly scopes?: object;
```

Defined in: [rx/src/system/identity-binding.ts:226](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L226)

远端报告的 scope 与声明的不同时两边的原文：`client` 是本客户端声明的，`remote` 是远端适配器报告的。
scope 相同（只有 subject 不同）或来源是 `database` 时没有

#### client

```ts
readonly client: string;
```

#### remote

```ts
readonly remote: string;
```

---

### source \{#source\}

```ts
readonly source: "remote" | "database";
```

Defined in: [rx/src/system/identity-binding.ts:217](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/identity-binding.ts#L217)

在哪一处发现对不上

---

### stack? \{#stack\}

```ts
stack?: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1076

#### Inherited from

[`AiaoRxError`](/api/rx/classes/AiaoRxError.md).[`stack`](/api/rx/classes/AiaoRxError.md#stack)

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
