# P2PManifestStore

Defined in: [rx-plugin-p2p/src/manifest.ts:163](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L163)

本地清单仓库；同步适配器可把 upsert/revoke 调用映射到 AiaoRx repository。

## Constructors

### Constructor

```ts
new P2PManifestStore(): P2PManifestStore;
```

#### Returns

`P2PManifestStore`

## Accessors

### size \{#size\}

#### Get Signature

```ts
get size(): number;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:168](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L168)

当前登记的持有声明条数。

##### Returns

`number`

## Methods

### findHolders() \{#findholders\}

```ts
findHolders(contentHash): readonly P2PManifestRecord[];
```

Defined in: [rx-plugin-p2p/src/manifest.ts:224](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L224)

某内容的全部持有声明（副本），按 `updatedAt` 倒序；不因时间流逝删除任何声明。

#### Parameters

| Parameter     | Type     |
| ------------- | -------- |
| `contentHash` | `string` |

#### Returns

readonly [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md)[]

---

### revoke() \{#revoke\}

```ts
revoke(
   contentHash,
   holderId,
   revokedAt?
): boolean;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:210](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L210)

撤回持有声明，并记下墓碑挡住同步晚到的旧版本。

#### Parameters

| Parameter     | Type     | Description                                        |
| ------------- | -------- | -------------------------------------------------- |
| `contentHash` | `string` | -                                                  |
| `holderId`    | `string` | -                                                  |
| `revokedAt?`  | `number` | 持有方时钟上的撤回时刻；省略时撤回本地当前这条声明 |

#### Returns

`boolean`

本地确有这条声明并已删除时为 true

#### Remarks

只删除不新于撤回时刻的声明（同刻算撤回，与 [P2PManifestStore.upsert](#upsert) 挡同刻重放一致）：
晚到的旧撤回删不掉持有方此后重新登记的声明。墓碑按 ID 只升不降，取已有墓碑与本次撤回版本中
较大者，不用本机时钟；乱序或重复的撤回都不会让更旧的声明复活。

---

### upsert() \{#upsert\}

```ts
upsert(record): void;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:180](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L180)

写入已由同步服务认证过的记录。

应用本地发布清单必须调用 [P2PManifestStore.upsertForSubject](#upsertforsubject)，
以便在进入同步仓库前校验 holderId。旧于墓碑或已有版本的写入被忽略。

#### Parameters

| Parameter | Type                                                                      |
| --------- | ------------------------------------------------------------------------- |
| `record`  | [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md) |

#### Returns

`void`

#### Throws

TypeError 记录不符合内容寻址规则

---

### upsertForSubject() \{#upsertforsubject\}

```ts
upsertForSubject(record, principal): void;
```

Defined in: [rx-plugin-p2p/src/manifest.ts:194](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/manifest.ts#L194)

认证主体写入自己的持有声明，禁止伪造其它 holderId。

#### Parameters

| Parameter   | Type                                                                      |
| ----------- | ------------------------------------------------------------------------- |
| `record`    | [`P2PManifestRecord`](/api/rx-plugin-p2p/interfaces/P2PManifestRecord.md) |
| `principal` | [`P2PPrincipal`](/api/rx-plugin-p2p/interfaces/P2PPrincipal.md)           |

#### Returns

`void`

#### Throws

Error 记录的 holderId 不是由该主体与设备派生的
