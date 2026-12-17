# KeyringRow

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L7)

持久化在 `rx_db_keyring` 表中的那一行。

## Properties

### createdAt \{#createdat\}

```ts
createdAt: number;
```

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:10](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L10)

行创建时的 Unix 毫秒时间戳。

---

### id \{#id\}

```ts
id: 'singleton';
```

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L8)

---

### kdf \{#kdf\}

```ts
kdf: 'pbkdf2-sha256-600000';
```

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:12](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L12)

密钥派生函数标识，当前固定不变。

---

### kid \{#kid\}

```ts
kid: string;
```

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L16)

Base64url 编码的 8 字节随机数。

---

### salt \{#salt\}

```ts
salt: string;
```

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L14)

Base64url 编码的 16 字节随机数。

---

### verifier \{#verifier\}

```ts
verifier: string;
```

Defined in: [rx-adapter-encrypted/src/keyring-storage.ts:18](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring-storage.ts#L18)

信封形态的加密 verifier —— unlock 时用来检测密钥错误。
