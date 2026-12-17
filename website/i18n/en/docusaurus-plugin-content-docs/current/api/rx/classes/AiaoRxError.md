# AiaoRxError

Defined in: [rx/src/AiaoRxError.ts:1](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L1)

## Extends

- `Error`

## Extended by

- [`AiaoRxBackupError`](/api/rx/classes/AiaoRxBackupError.md)
- [`EntityRelationResolutionError`](/api/rx/classes/EntityRelationResolutionError.md)
- [`AiaoRxPartialSyncError`](/api/rx/classes/AiaoRxPartialSyncError.md)
- [`AiaoRxQueryCacheCapabilityError`](/api/rx/classes/AiaoRxQueryCacheCapabilityError.md)
- [`AiaoRxLocalAdapterCapabilityError`](/api/rx/classes/AiaoRxLocalAdapterCapabilityError.md)
- [`AiaoRxMissingPluginError`](/api/rx/classes/AiaoRxMissingPluginError.md)
- [`AiaoRxMixedVersionedCacheTransactionError`](/api/rx/classes/AiaoRxMixedVersionedCacheTransactionError.md)
- [`AiaoRxReadOnlyError`](/api/rx/classes/AiaoRxReadOnlyError.md)
- [`NetworkOfflineError`](/api/rx/classes/NetworkOfflineError.md)
- [`AiaoRxPluginDependencyCycleError`](/api/rx/classes/AiaoRxPluginDependencyCycleError.md)
- [`AiaoRxCheckViolationError`](/api/rx/classes/AiaoRxCheckViolationError.md)
- [`AiaoRxUniqueViolationError`](/api/rx/classes/AiaoRxUniqueViolationError.md)
- [`AiaoRxExclusionViolationError`](/api/rx/classes/AiaoRxExclusionViolationError.md)
- [`AiaoRxConstraintDriftError`](/api/rx/classes/AiaoRxConstraintDriftError.md)
- [`AiaoRxPluginAmbiguousDependencyError`](/api/rx/classes/AiaoRxPluginAmbiguousDependencyError.md)
- [`InvalidBranchIdError`](/api/rx/classes/InvalidBranchIdError.md)
- [`AmbiguousActiveBranchError`](/api/rx/classes/AmbiguousActiveBranchError.md)
- [`NoActiveBranchError`](/api/rx/classes/NoActiveBranchError.md)
- [`WorktreeBranchHeldError`](/api/rx/classes/WorktreeBranchHeldError.md)
- [`WorktreeTableSetMismatchError`](/api/rx/classes/WorktreeTableSetMismatchError.md)
- [`PermissionDeniedError`](/api/rx/classes/PermissionDeniedError.md)
- [`AiaoRxMissingPrimaryAdapterError`](/api/rx/classes/AiaoRxMissingPrimaryAdapterError.md)
- [`AiaoRxMixedPrimaryAdapterError`](/api/rx/classes/AiaoRxMixedPrimaryAdapterError.md)
- [`AiaoRxSyncOverrideError`](/api/rx/classes/AiaoRxSyncOverrideError.md)
- [`SortOrderError`](/api/rx/classes/SortOrderError.md)
- [`AiaoRxIdentityMismatchError`](/api/rx/classes/AiaoRxIdentityMismatchError.md)
- [`AiaoRxDependencyFailedError`](/api/rx/classes/AiaoRxDependencyFailedError.md)
- [`BranchNotMaterializedError`](/api/rx-plugin-working-tree/classes/BranchNotMaterializedError.md)
- [`ColdReplayMismatchError`](/api/rx-plugin-working-tree/classes/ColdReplayMismatchError.md)
- [`CommitEncryptedAtRestError`](/api/rx-plugin-working-tree/classes/CommitEncryptedAtRestError.md)
- [`CommitValidationError`](/api/rx-plugin-working-tree/classes/CommitValidationError.md)
- [`StaleActiveBranchError`](/api/rx-plugin-working-tree/classes/StaleActiveBranchError.md)
- [`WorkingTreeCapabilityDisabledError`](/api/rx-plugin-working-tree/classes/WorkingTreeCapabilityDisabledError.md)
- [`WorkingTreeDirtyError`](/api/rx-plugin-working-tree/classes/WorkingTreeDirtyError.md)
- [`WorkingTreeEntryCountMismatchError`](/api/rx-plugin-working-tree/classes/WorkingTreeEntryCountMismatchError.md)
- [`WorkingTreeRecordBaselineChangedError`](/api/rx-plugin-working-tree/classes/WorkingTreeRecordBaselineChangedError.md)
- [`WorkingTreeReplayCorruptionError`](/api/rx-plugin-working-tree/classes/WorkingTreeReplayCorruptionError.md)
- [`WorkingTreeWriteRejectedError`](/api/rx-plugin-working-tree/classes/WorkingTreeWriteRejectedError.md)
- [`WorktreeUnavailableError`](/api/rx-plugin-working-tree/classes/WorktreeUnavailableError.md)
- [`AiaoRxCrossScopeTransactionError`](/api/rx-plugin-history/classes/AiaoRxCrossScopeTransactionError.md)
- [`BranchSwitchInterruptedError`](/api/rx-plugin-history/classes/BranchSwitchInterruptedError.md)
- [`AiaoRxBucketCleanupBlockedError`](/api/rx-plugin-sync/classes/AiaoRxBucketCleanupBlockedError.md)
- [`AiaoRxForeignKeyCycleError`](/api/rx-plugin-sync/classes/AiaoRxForeignKeyCycleError.md)
- [`RemoteBackendMismatchError`](/api/rx-plugin-sync/classes/RemoteBackendMismatchError.md)

## Constructors

### Constructor

```ts
new AiaoRxError(message, options?): AiaoRxError;
```

Defined in: [rx/src/AiaoRxError.ts:2](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/AiaoRxError.ts#L2)

#### Parameters

| Parameter  | Type           |
| ---------- | -------------- |
| `message`  | `string`       |
| `options?` | `ErrorOptions` |

#### Returns

`AiaoRxError`

#### Overrides

`Error.constructor`

## Properties

### cause? \{#cause\}

```ts
cause?: unknown;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es2022.error.d.ts:24

#### Inherited from

`Error.cause`

---

### message \{#message\}

```ts
message: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1075

#### Inherited from

`Error.message`

---

### name \{#name\}

```ts
name: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1074

#### Inherited from

`Error.name`

---

### stack? \{#stack\}

```ts
stack?: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1076

#### Inherited from

`Error.stack`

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

`Error.stackTraceLimit`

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

`Error.captureStackTrace`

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

`Error.prepareStackTrace`
