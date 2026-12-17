# AiaoRxCapabilityVersionKind

Defined in: [rx/src/system/migration.ts:153](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L153)

版本不匹配时报给用户的「哪个号」——**插件能力自己的**。

## Remarks

能力版本号由贡献它的插件定义，核心数不清也不该数：第三方插件同样要能报出可读的版本不匹配，
而它的号名核心不可能预先枚举。于是这里不枚举号名，只多要一样东西——**归属哪个能力**。

要它是因为号名单独拿出来没有归属：用户同时装着几个插件时，一句「commit protocol 版本不对」
指不回该升哪个包。带上能力名就和 `capability-watermark.ts` 里 `AiaoRxCapabilityClaim` 的归因、
以及「未认领能力守卫」报的那个名字对上了，三处口径一致。

## Properties

### capability \{#capability\}

```ts
readonly capability: string;
```

Defined in: [rx/src/system/migration.ts:155](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L155)

能力名，与贡献它的插件的 `IAiaoRxPlugin.name` 同值

---

### kind \{#kind\}

```ts
readonly kind: string;
```

Defined in: [rx/src/system/migration.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/system/migration.ts#L158)

该能力内部的号名，如 `'commit protocol'`；原样渲染进错误消息
