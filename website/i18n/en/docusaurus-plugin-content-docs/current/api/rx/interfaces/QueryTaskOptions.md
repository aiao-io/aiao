---
sidebar_label: 'QueryTaskOptions⟨T, RT⟩'
---

# QueryTaskOptions`<T, RT>`

Defined in: [rx/src/repository/QueryTask.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L38)

查询任务选项接口

## Type Parameters

| Type Parameter                                                                                 |
| ---------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ [`EntityType`](/api/rx/type-aliases/EntityType.md) |
| <a id="type-parameter-rt"></a> `RT`                                                            |

## Properties

### autoCache? \{#autocache\}

```ts
autoCache?: boolean;
```

Defined in: [rx/src/repository/QueryTask.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L76)

是否把查询结果按实体数组自动缓存

---

### cacheKey \{#cachekey\}

```ts
cacheKey: string;
```

Defined in: [rx/src/repository/QueryTask.ts:42](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L42)

缓存键

---

### depEntityTypeMap \{#depentitytypemap\}

```ts
depEntityTypeMap: Map<EntityType, number>;
```

Defined in: [rx/src/repository/QueryTask.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L66)

依赖的实体类型映射

---

### entityType \{#entitytype\}

```ts
entityType: T;
```

Defined in: [rx/src/repository/QueryTask.ts:56](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L56)

实体类型

---

### getFingerprint \{#getfingerprint\}

```ts
getFingerprint: (result) => Fingerprint[];
```

Defined in: [rx/src/repository/QueryTask.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L104)

结果指纹计算方法

#### Parameters

| Parameter | Type |
| --------- | ---- |
| `result`  | `RT` |

#### Returns

[`Fingerprint`](/api/rx/type-aliases/Fingerprint.md)[]

---

### onClean \{#onclean\}

```ts
onClean: (cacheKey, task) => void;
```

Defined in: [rx/src/repository/QueryTask.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L90)

清理函数

#### Parameters

| Parameter  | Type                                                         |
| ---------- | ------------------------------------------------------------ |
| `cacheKey` | `string`                                                     |
| `task`     | [`QueryTask`](/api/rx/classes/QueryTask.md)&lt;`T`, `RT`&gt; |

#### Returns

`void`

#### Remarks

第二参是被清理的任务本身：同一 `cacheKey` 下可能已经有了接替它的新任务（见 `onError`），
按键删除之前先比对身份，旧任务的清理不能摘掉新任务。

---

### onError? \{#onerror\}

```ts
onError?: (cacheKey, task) => void;
```

Defined in: [rx/src/repository/QueryTask.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L99)

一轮查询失败、错误送达观察者**之前**调用。

#### Parameters

| Parameter  | Type                                                         |
| ---------- | ------------------------------------------------------------ |
| `cacheKey` | `string`                                                     |
| `task`     | [`QueryTask`](/api/rx/classes/QueryTask.md)&lt;`T`, `RT`&gt; |

#### Returns

`void`

#### Remarks

错误会终结这一代的全部观察者；分发途中同步重订阅的（如 `retry()`）属于下一代，
宿主据此让它们解析到一个会重新执行查询的新任务，而不是挂回这个正在分发失败的旧任务。

---

### options \{#options\}

```ts
options: QueryOptions<T>;
```

Defined in: [rx/src/repository/QueryTask.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L46)

查询选项

---

### relationEntityTypes? \{#relationentitytypes\}

```ts
relationEntityTypes?: Iterable<EntityType, any, any>;
```

Defined in: [rx/src/repository/QueryTask.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L71)

查询额外依赖的实体类型

---

### runner \{#runner\}

```ts
runner: () => Observable<RT>;
```

Defined in: [rx/src/repository/QueryTask.ts:51](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L51)

查询执行函数

#### Returns

`Observable`&lt;`RT`&gt;

---

### rx \{#rx\}

```ts
rx: AiaoRx;
```

Defined in: [rx/src/repository/QueryTask.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L61)

AiaoRx 实例

---

### serialize \{#serialize\}

```ts
serialize: data => InstanceType<T>;
```

Defined in: [rx/src/repository/QueryTask.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/repository/QueryTask.ts#L81)

序列化函数

#### Parameters

| Parameter | Type                                                                                          |
| --------- | --------------------------------------------------------------------------------------------- |
| `data`    | [`AiaoRxEntityLocalEventData`](/api/rx/type-aliases/AiaoRxEntityLocalEventData.md)&lt;`T`&gt; |

#### Returns

`InstanceType`&lt;`T`&gt;
