# EncryptedError

Defined in: [rx-adapter-encrypted/src/errors.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/errors.ts#L58)

`@aiao/rx-adapter-encrypted` 抛出的所有错误的抽象基类。

携带可选的结构化字段（`entity`、`property`、`hint`、`cause`）
以及由各具体子类定义的稳定 `code` 字面量。

## Extends

- `Error`

## Extended by

- [`EncryptedConfigurationError`](/api/rx-adapter-encrypted/classes/EncryptedConfigurationError.md)
- [`EncryptedDecryptError`](/api/rx-adapter-encrypted/classes/EncryptedDecryptError.md)
- [`EncryptedLockedError`](/api/rx-adapter-encrypted/classes/EncryptedLockedError.md)
- [`EncryptedQueryError`](/api/rx-adapter-encrypted/classes/EncryptedQueryError.md)
- [`EncryptedUnlockError`](/api/rx-adapter-encrypted/classes/EncryptedUnlockError.md)

## Constructors

### Constructor

```ts
protected new EncryptedError(name, init?): EncryptedError;
```

Defined in: [rx-adapter-encrypted/src/errors.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/errors.ts#L74)

#### Parameters

| Parameter | Type                                                                               | Description                                                                                                                                                                                                                                                                            |
| --------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`    | `string`                                                                           | 该错误类的稳定公开标识，**必须**是字面量。 这里不能写 `new.target.name`：那读的是构造函数身份，minify 一过就退化成 `"n"` / `"r"` 这种单字母。源码单测对此免疫（源码不会被 mangle）， 退化只在装进用户项目的产物里才现形——所以字面量是唯一的防线，改这里务必手工 在打包产物上复核一次。 |
| `init?`   | [`EncryptedErrorInit`](/api/rx-adapter-encrypted/interfaces/EncryptedErrorInit.md) | 结构化上下文                                                                                                                                                                                                                                                                           |

#### Returns

`EncryptedError`

#### Overrides

`Error.constructor`

## Properties

### cause? \{#cause\}

```ts
readonly cause?: unknown;
```

Defined in: [rx-adapter-encrypted/src/errors.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/errors.ts#L63)

#### Overrides

`Error.cause`

---

### code \{#code\}

```ts
abstract readonly code: EncryptedErrorCode;
```

Defined in: [rx-adapter-encrypted/src/errors.ts:59](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/errors.ts#L59)

---

### entity? \{#entity\}

```ts
readonly entity?: string;
```

Defined in: [rx-adapter-encrypted/src/errors.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/errors.ts#L60)

---

### hint? \{#hint\}

```ts
readonly hint?: string;
```

Defined in: [rx-adapter-encrypted/src/errors.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/errors.ts#L62)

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

### property? \{#property\}

```ts
readonly property?: string;
```

Defined in: [rx-adapter-encrypted/src/errors.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/errors.ts#L61)

---

### stack? \{#stack\}

```ts
stack?: string;
```

Defined in: node\_modules/.pnpm/typescript@6.0.3\_patch\_hash=ef3c2292deb88eb14130359d5acc1febc0226af46b7b945db6c7250c6cb4efbb/node\_modules/typescript/lib/lib.es5.d.ts:1076

#### Inherited from

`Error.stack`
