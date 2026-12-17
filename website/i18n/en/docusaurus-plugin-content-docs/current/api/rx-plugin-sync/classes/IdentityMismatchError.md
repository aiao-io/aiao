# IdentityMismatchError

Defined in: [rx-plugin-sync/src/scoped-sync.ts:284](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L284)

本地库绑定的身份与当前会话的身份对不上

## Remarks

是核心 `AiaoRxIdentityMismatchError`（`source: 'database'`）的子类：库绑定在声明的身份上时，
会话对不上由核心先拦下、抛核心的类；没有声明身份时由本插件按第一次同步时的会话绑定，对不上抛这个子类。
第一次按会话绑定时库已由核心绑定给别的身份（曾以别的身份声明打开），抛的同样是核心的类。
应用按核心的类 catch 就能接住两种情况；需要区分 anon 与登录用户时读这里多出的两个种类字段。
同步停在原地，不发远端请求，本地数据不动。

## Extends

- [`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md)

## Constructors

### Constructor

```ts
new IdentityMismatchError(
   boundIdentityKind,
   currentIdentityKind,
   boundFingerprint,
   currentFingerprint
): IdentityMismatchError;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:285](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L285)

#### Parameters

| Parameter             | Type                                                                           | Description          |
| --------------------- | ------------------------------------------------------------------------------ | -------------------- |
| `boundIdentityKind`   | [`ScopedIdentityKind`](/api/rx-plugin-sync/type-aliases/ScopedIdentityKind.md) | 本地库绑定的身份种类 |
| `currentIdentityKind` | [`ScopedIdentityKind`](/api/rx-plugin-sync/type-aliases/ScopedIdentityKind.md) | 当前会话的身份种类   |
| `boundFingerprint`    | `string`                                                                       | 本地库绑定的身份指纹 |
| `currentFingerprint`  | `string`                                                                       | 当前会话的身份指纹   |

#### Returns

`IdentityMismatchError`

#### Overrides

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`constructor`](/api/rx/classes/AiaoRxIdentityMismatchError.md#constructor)

## Properties

### boundFingerprint \{#boundfingerprint\}

```ts
readonly boundFingerprint: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:291](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L291)

本地库绑定的身份指纹

---

### boundIdentityKind \{#boundidentitykind\}

```ts
readonly boundIdentityKind: ScopedIdentityKind;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:287](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L287)

本地库绑定的身份种类

---

### cause? \{#cause\}

```ts
cause?: unknown;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es2022.error.d.ts:24

#### Inherited from

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`cause`](/api/rx/classes/AiaoRxIdentityMismatchError.md#cause)

---

### clientKey \{#clientkey\}

```ts
readonly clientKey: string;
```

Defined in: packages/rx/dist/system/identity-binding.d.ts:110

本客户端声明的身份键

#### Inherited from

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`clientKey`](/api/rx/classes/AiaoRxIdentityMismatchError.md#clientkey)

---

### currentFingerprint \{#currentfingerprint\}

```ts
readonly currentFingerprint: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:293](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L293)

当前会话的身份指纹

---

### currentIdentityKind \{#currentidentitykind\}

```ts
readonly currentIdentityKind: ScopedIdentityKind;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:289](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L289)

当前会话的身份种类

---

### foundKeys \{#foundkeys\}

```ts
readonly foundKeys: readonly string[];
```

Defined in: packages/rx/dist/system/identity-binding.d.ts:112

另一边的身份键：库里绑定的（可能不止一个），或远端会话报告的

#### Inherited from

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`foundKeys`](/api/rx/classes/AiaoRxIdentityMismatchError.md#foundkeys)

---

### message \{#message\}

```ts
message: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1075

#### Inherited from

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`message`](/api/rx/classes/AiaoRxIdentityMismatchError.md#message)

---

### name \{#name\}

```ts
name: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1074

#### Inherited from

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`name`](/api/rx/classes/AiaoRxIdentityMismatchError.md#name)

---

### scopes? \{#scopes\}

```ts
readonly scopes?: object;
```

Defined in: packages/rx/dist/system/identity-binding.d.ts:117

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

#### Inherited from

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`scopes`](/api/rx/classes/AiaoRxIdentityMismatchError.md#scopes)

---

### source \{#source\}

```ts
readonly source: "remote" | "database";
```

Defined in: packages/rx/dist/system/identity-binding.d.ts:108

在哪一处发现对不上

#### Inherited from

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`source`](/api/rx/classes/AiaoRxIdentityMismatchError.md#source)

---

### stack? \{#stack\}

```ts
stack?: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1076

#### Inherited from

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`stack`](/api/rx/classes/AiaoRxIdentityMismatchError.md#stack)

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

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`stackTraceLimit`](/api/rx/classes/AiaoRxIdentityMismatchError.md#stacktracelimit)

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

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`captureStackTrace`](/api/rx/classes/AiaoRxIdentityMismatchError.md#capturestacktrace)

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

[`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md).[`prepareStackTrace`](/api/rx/classes/AiaoRxIdentityMismatchError.md#preparestacktrace)
