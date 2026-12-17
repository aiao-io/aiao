# Keyring

Defined in: [rx-adapter-encrypted/src/keyring.ts:190](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L190)

数据库级 AES-GCM-256 密钥生命周期与单元格信封加解密器。

keyring 初始为锁定态；`unlock()` 会校验或初始化持久化 verifier。`lock()` 是完成屏障：
它会取消更早启动但尚未完成的 unlock/encrypt/decrypt，解密出的临时明文会先清零再拒绝。
新写入固定生成 v2 信封；v1 默认拒绝，仅可通过 `legacyEnvelopePolicy: 'migration'` 临时读取。

## Constructors

### Constructor

```ts
new Keyring(opts): Keyring;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L233)

#### Parameters

| Parameter | Type                   |
| --------- | ---------------------- |
| `opts`    | `CreateKeyringOptions` |

#### Returns

`Keyring`

## Properties

### namespace \{#namespace\}

```ts
readonly namespace: string;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:216](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L216)

参与所有 v2 AAD 的数据库认证域。

## Accessors

### isLocked \{#islocked\}

#### Get Signature

```ts
get isLocked(): boolean;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:219](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L219)

当前是否没有可用内存密钥。

##### Returns

`boolean`

---

### kid \{#kid\}

#### Get Signature

```ts
get kid(): string | null;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L224)

当前已解锁密钥的持久化 ID；锁定时为 `null`。

##### Returns

`string` \| `null`

---

### lockChange$ \{#lockchange\}

#### Get Signature

```ts
get lockChange$(): Observable<boolean>;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L229)

锁定状态流；初始值为 `true`。

##### Returns

`Observable`&lt;`boolean`&gt;

## Methods

### decrypt() \{#decrypt\}

```ts
decrypt(args): Promise<Uint8Array<ArrayBufferLike>>;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:299](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L299)

校验信封、kid 与 AAD 后返回明文字节。

#### Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `args`    | [`DecryptArgs`](/api/rx-adapter-encrypted/interfaces/DecryptArgs.md) |

#### Returns

`Promise`&lt;`Uint8Array`&lt;`ArrayBufferLike`&gt;&gt;

#### Throws

[EncryptedLockedError](/api/rx-adapter-encrypted/classes/EncryptedLockedError.md) 调用时已锁定，或操作完成前密钥被清掉（`lock()` 或重新 `unlock()`）

#### Throws

[EncryptedDecryptError](/api/rx-adapter-encrypted/classes/EncryptedDecryptError.md) 信封损坏、kid/AAD 不匹配、鉴权失败或旧版读取未获授权

---

### encrypt() \{#encrypt\}

```ts
encrypt(args): Promise<string>;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L271)

用随机 96 位 IV 和绑定数据库、实体、表、列、类型化主键及 kid 的 v2 AAD 加密。

#### Parameters

| Parameter | Type                                                                 |
| --------- | -------------------------------------------------------------------- |
| `args`    | [`EncryptArgs`](/api/rx-adapter-encrypted/interfaces/EncryptArgs.md) |

#### Returns

`Promise`&lt;`string`&gt;

#### Throws

[EncryptedLockedError](/api/rx-adapter-encrypted/classes/EncryptedLockedError.md) 调用时已锁定，或操作完成前密钥被清掉（`lock()` 或重新 `unlock()`）

---

### isInitialized() \{#isinitialized\}

```ts
isInitialized(): Promise<boolean>;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:239](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L239)

keyring 单例行是否已经初始化。此检查不会解锁或校验 verifier。

#### Returns

`Promise`&lt;`boolean`&gt;

---

### lock() \{#lock\}

```ts
lock(): void;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:260](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L260)

清除内存密钥、取消空闲计时器，并取消此前启动但尚未完成的敏感操作。

#### Returns

`void`

---

### touch() \{#touch\}

```ts
touch(): void;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:368](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L368)

重新触发空闲自动锁定计时器。
在每次成功的 encrypt/decrypt 内部调用。
对外暴露供测试或高级调用方在不做加解密操作的前提下延长空闲窗口。

#### Returns

`void`

---

### unlock() \{#unlock\}

```ts
unlock(opts): Promise<void>;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:250](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L250)

串行执行解锁并校验持久化 verifier。

#### Parameters

| Parameter | Type                                                                       |
| --------- | -------------------------------------------------------------------------- |
| `opts`    | [`UnlockOptions`](/api/rx-adapter-encrypted/type-aliases/UnlockOptions.md) |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[EncryptedConfigurationError](/api/rx-adapter-encrypted/classes/EncryptedConfigurationError.md) 参数形态、密钥或持久化 KDF 不受支持

#### Throws

[EncryptedUnlockError](/api/rx-adapter-encrypted/classes/EncryptedUnlockError.md) verifier 不匹配（含持久化的 salt / verifier 损坏到解不出来）、provider 失败或在途解锁被 `lock()` 取消
