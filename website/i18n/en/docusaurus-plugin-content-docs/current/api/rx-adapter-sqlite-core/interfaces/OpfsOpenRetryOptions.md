# OpfsOpenRetryOptions

Defined in: [rx-adapter-sqlite-core/src/opfs-open-retry.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/opfs-open-retry.ts#L41)

[openOpfsWithRetry](/api/rx-adapter-sqlite-core/functions/openOpfsWithRetry.md) 的选项。

## Properties

### delaysMs? \{#delaysms\}

```ts
readonly delaysMs?: readonly number[];
```

Defined in: [rx-adapter-sqlite-core/src/opfs-open-retry.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/opfs-open-retry.ts#L47)

退避时长序列，默认 50 毫秒起逐次翻倍的六档（合计约 3 秒）

---

### fileName \{#filename\}

```ts
readonly fileName: string;
```

Defined in: [rx-adapter-sqlite-core/src/opfs-open-retry.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/opfs-open-retry.ts#L43)

错误信息里点名的库文件

---

### isAccessHandleBusy \{#isaccesshandlebusy\}

```ts
readonly isAccessHandleBusy: () => Promise<boolean>;
```

Defined in: [rx-adapter-sqlite-core/src/opfs-open-retry.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/opfs-open-retry.ts#L45)

库文件的同步访问句柄此刻是否被别的上下文占用

#### Returns

`Promise`&lt;`boolean`&gt;

---

### sleep? \{#sleep\}

```ts
readonly sleep?: (ms) => Promise<void>;
```

Defined in: [rx-adapter-sqlite-core/src/opfs-open-retry.ts:49](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-sqlite-core/src/opfs-open-retry.ts#L49)

等待的实现，测试注入

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `ms`      | `number` |

#### Returns

`Promise`&lt;`void`&gt;
