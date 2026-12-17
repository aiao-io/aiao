# UnlockOptions

```ts
type UnlockOptions =
  PassphraseUnlockOptions | CryptoKeyUnlockOptions | KeyBytesUnlockOptions | KeyProviderUnlockOptions;
```

Defined in: [rx-adapter-encrypted/src/keyring.ts:88](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-encrypted/src/keyring.ts#L88)

四种互斥密钥来源之一，可附带空闲锁定与旧信封迁移策略。
