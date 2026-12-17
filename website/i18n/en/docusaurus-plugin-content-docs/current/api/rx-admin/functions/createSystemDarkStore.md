# createSystemDarkStore()

```ts
function createSystemDarkStore(matchMedia): object;
```

Defined in: [rx-admin/src/theme/system-theme.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/theme/system-theme.ts#L11)

观察系统是否处于深色模式。

## Parameters

| Parameter    | Type                                                                    | Description                                         |
| ------------ | ----------------------------------------------------------------------- | --------------------------------------------------- |
| `matchMedia` | [`MatchMedia`](/api/rx-admin/type-aliases/MatchMedia.md) \| `undefined` | 宿主的 `matchMedia`；缺省（SSR / 测试）时恒为浅色。 |

## Returns

`object`

只读存储与停止函数。

### stop

```ts
stop: () => void;
```

#### Returns

`void`

### store

```ts
store: ReadableStore<boolean>;
```
