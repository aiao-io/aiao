# AiaoRxSyncIdentityBinding

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L147)

本地库绑定的同步身份：单行，第一次与远端交换数据时写下（US-033）

## Remarks

之后每次同步都核对，身份变了就停止同步并抛 `IdentityMismatchError`，没有改绑。
写下这一行的同一个事务里先写核心的身份水位（`AiaoRx.bindIdentity`）：应用之后改为声明身份打开同一个库，
核心的打开守卫按这个身份核对（RV-01a2118227d9715ab33e8ef2556bb4b6）。

## Constructors

### Constructor

```ts
new AiaoRxSyncIdentityBinding(): AiaoRxSyncIdentityBinding;
```

#### Returns

`AiaoRxSyncIdentityBinding`

## Properties

### createdAt \{#createdat\}

```ts
createdAt: Date;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L155)

创建时间

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:149](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L149)

固定为 `'singleton'`

---

### identityFingerprint \{#identityfingerprint\}

```ts
identityFingerprint: string;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L153)

绑定身份的指纹，见 `identityFingerprint()`

---

### identityKind \{#identitykind\}

```ts
identityKind: 'anon' | 'user';
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:151](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L151)

绑定身份的种类

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: [rx-plugin-sync/src/scoped-sync.entity.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.entity.ts#L157)

更新时间
