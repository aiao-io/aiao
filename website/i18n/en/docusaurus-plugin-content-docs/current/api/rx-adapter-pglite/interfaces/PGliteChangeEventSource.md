# PGliteChangeEventSource

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:355](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L355)

变更事件源：能挂/摘 [PGliteChangeType](/api/rx-adapter-pglite/enumerations/PGliteChangeType.md) 监听的客户端。

## Remarks

与 [IPGliteClient](/api/rx-adapter-pglite/interfaces/IPGliteClient.md) 分开声明，是因为**能不能推变更**和**能不能执行 SQL** 是两件事：
只读或纯查询用途的客户端可以只满足后者。适配器按这个契约结构化判定，而不是按具体类，
否则代理实现（US-208 的桌面客户端）会被 `instanceof` 判为不支持——症状是变更事件全丢，
而且 `disconnect()` 也不会去解绑它。

## Methods

### addEventListener() \{#addeventlistener\}

```ts
addEventListener<T>(type, listener): void;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:356](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L356)

#### Type Parameters

| Type Parameter                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t"></a> `T` _extends_ keyof [`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md) |

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `type`     | `T`                 |
| `listener` | (`event`) => `void` |

#### Returns

`void`

---

### removeEventListener() \{#removeeventlistener\}

```ts
removeEventListener<T>(type, listener): void;
```

Defined in: [rx-adapter-pglite/src/PGliteClient.ts:357](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/PGliteClient.ts#L357)

#### Type Parameters

| Type Parameter                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------- |
| <a id="type-parameter-t-1"></a> `T` _extends_ keyof [`PGliteClientEvents`](/api/rx-adapter-pglite/interfaces/PGliteClientEvents.md) |

#### Parameters

| Parameter  | Type                |
| ---------- | ------------------- |
| `type`     | `T`                 |
| `listener` | (`event`) => `void` |

#### Returns

`void`
