# ReachabilityOptions

Defined in: [rx/src/network/reachability.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/network/reachability.ts#L41)

[ReachabilityMonitor](/api/rx/classes/ReachabilityMonitor.md) 的构造选项

## Properties

### addEventListener? \{#addeventlistener\}

```ts
readonly addEventListener?: (type, listener) => void;
```

Defined in: [rx/src/network/reachability.ts:57](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/network/reachability.ts#L57)

注册 `online` / `offline` 监听；不传时自动探测全局 `addEventListener`

#### Parameters

| Parameter  | Type                      |
| ---------- | ------------------------- |
| `type`     | `"online"` \| `"offline"` |
| `listener` | () => `void`              |

#### Returns

`void`

---

### baseDelayMs? \{#basedelayms\}

```ts
readonly baseDelayMs?: number;
```

Defined in: [rx/src/network/reachability.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/network/reachability.ts#L43)

退避起始间隔，默认 1000ms

---

### maxDelayMs? \{#maxdelayms\}

```ts
readonly maxDelayMs?: number;
```

Defined in: [rx/src/network/reachability.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/network/reachability.ts#L46)

退避封顶间隔，默认 30000ms

---

### navigatorOnLine? \{#navigatoronline\}

```ts
readonly navigatorOnLine?: () => boolean;
```

Defined in: [rx/src/network/reachability.ts:54](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/network/reachability.ts#L54)

读取 `navigator.onLine`

#### Returns

`boolean`

#### Remarks

不传时自动探测全局 `navigator`；显式传 `undefined` 之外的值可用于测试与非浏览器宿主。

---

### removeEventListener? \{#removeeventlistener\}

```ts
readonly removeEventListener?: (type, listener) => void;
```

Defined in: [rx/src/network/reachability.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/network/reachability.ts#L60)

注销监听，需与 [ReachabilityOptions.addEventListener](#addeventlistener) 成对提供

#### Parameters

| Parameter  | Type                      |
| ---------- | ------------------------- |
| `type`     | `"online"` \| `"offline"` |
| `listener` | () => `void`              |

#### Returns

`void`
