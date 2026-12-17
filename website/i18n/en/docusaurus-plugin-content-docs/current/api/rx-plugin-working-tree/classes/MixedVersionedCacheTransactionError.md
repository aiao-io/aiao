# MixedVersionedCacheTransactionError

Defined in: [rx-plugin-working-tree/src/working-tree/versioned-domain.ts:258](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/versioned-domain.ts#L258)

QueryCache 实体与其余实体混进了同一个事务单元

## Remarks

继承既有的 [AiaoRxMixedVersionedCacheTransactionError](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md) 而不是另起一个类：spec.md 指定
承载者就是它，既有的 `catch` 分支与 `instanceof` 判断因此继续命中，`cacheEntities` /
`versionedEntities` 两个数组照常可读。这里加的是**流式守卫才知道的东西**——撞上的是哪两个
实体。父类的数组形态服务于「整批扫一遍再报」的批量路径，那条路径上没有「第几次操作撞的」
这个概念。两个字段沿用父类的两边命名：「versioned」一边是 QueryCache 之外的全部实体，
与核心 `isQueryCacheBatch` 的分法一致。

抛出即回滚整个事务：两者写语义不可调和（其余实体写本地事务，QueryCache 实体
先写远端再落可丢弃缓存），同批只会得到「一半进了本地事务、一半先去了远端」。回滚由适配器保证
（throw ⇒ rollback），不由本类负责。

## Extends

- [`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md)

## Constructors

### Constructor

```ts
new MixedVersionedCacheTransactionError(versionedEntityName, cacheEntityName): MixedVersionedCacheTransactionError;
```

Defined in: [rx-plugin-working-tree/src/working-tree/versioned-domain.ts:267](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/versioned-domain.ts#L267)

只由 `createTransactionGuard()` 在**另一边的实体刚出现**的那一刻构造。

#### Parameters

| Parameter             | Type     | Description                          |
| --------------------- | -------- | ------------------------------------ |
| `versionedEntityName` | `string` | 本事务内先撞上的非 QueryCache 实体名 |
| `cacheEntityName`     | `string` | 本事务内先撞上的 QueryCache 实体名   |

#### Returns

`MixedVersionedCacheTransactionError`

#### Remarks

两个参数取的是各自**先撞上的那一个**，不是全集（理由见 `createTransactionGuard`）。
转交父类时各自包成单元素数组：父类那两个数组的形状服务于「整批扫一遍再报」的批量路径，
而流式守卫这边根本没有全集可交。

#### Overrides

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`constructor`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#constructor)

## Properties

### cacheEntities \{#cacheentities\}

```ts
readonly cacheEntities: readonly string[];
```

Defined in: packages/rx/dist/AiaoRxError.d.ts:196

本批中走 QueryCache 的实体名

#### Inherited from

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`cacheEntities`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#cacheentities)

---

### cacheEntityName \{#cacheentityname\}

```ts
readonly cacheEntityName: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/versioned-domain.ts:271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/versioned-domain.ts#L271)

本事务内先撞上的 QueryCache 实体名

---

### cause? \{#cause\}

```ts
cause?: unknown;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es2022.error.d.ts:24

#### Inherited from

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`cause`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#cause)

---

### code \{#code\}

```ts
readonly code: "mixed_versioned_cache_transaction" = "mixed_versioned_cache_transaction";
```

Defined in: packages/rx/dist/AiaoRxError.d.ts:200

US-306 FR-046 指定的稳定错误码；写字面量而非取自码表的理由见本类

#### Remarks

#### Inherited from

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`code`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#code)

---

### message \{#message\}

```ts
message: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1075

#### Inherited from

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`message`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#message)

---

### name \{#name\}

```ts
name: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1074

#### Inherited from

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`name`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#name)

---

### stack? \{#stack\}

```ts
stack?: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1076

#### Inherited from

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`stack`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#stack)

---

### versionedEntities \{#versionedentities\}

```ts
readonly versionedEntities: readonly string[];
```

Defined in: packages/rx/dist/AiaoRxError.d.ts:198

本批中走版本化同步的实体名

#### Inherited from

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`versionedEntities`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#versionedentities)

---

### versionedEntityName \{#versionedentityname\}

```ts
readonly versionedEntityName: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/versioned-domain.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/versioned-domain.ts#L269)

本事务内先撞上的非 QueryCache 实体名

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

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`stackTraceLimit`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#stacktracelimit)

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

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`captureStackTrace`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#capturestacktrace)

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

[`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md).[`prepareStackTrace`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md#preparestacktrace)
