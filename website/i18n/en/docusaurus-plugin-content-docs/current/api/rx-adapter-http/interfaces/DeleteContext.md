# DeleteContext

Defined in: [rx-adapter-http/src/http.interface.ts:170](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L170)

`delete` 写入口的上下文。

## Remarks

`ids` 恒为数组：core 的 duck 签名是 `delete(entityName, ids: string | string[])`，
单值那一支由适配器在边界归一，handler 只需处理数组。

## Properties

### entityName \{#entityname\}

```ts
entityName: string;
```

Defined in: [rx-adapter-http/src/http.interface.ts:171](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L171)

---

### ids \{#ids\}

```ts
ids: string[];
```

Defined in: [rx-adapter-http/src/http.interface.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L172)
