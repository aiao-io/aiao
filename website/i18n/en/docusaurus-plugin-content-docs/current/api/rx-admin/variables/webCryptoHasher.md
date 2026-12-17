# webCryptoHasher

```ts
const webCryptoHasher: PasswordHasher;
```

Defined in: [rx-admin/src/widgets/lock.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L24)

基于 Web Crypto 的 PBKDF2-SHA256 哈希。

## Returns

哈希器。

## Throws

调用时环境没有 `crypto.subtle`（非 HTTPS 且非 localhost）则抛错，不做弱哈希退让。
