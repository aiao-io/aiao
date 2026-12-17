# P2PSessionRegistry

Defined in: [rx-plugin-p2p/src/session/registry.ts:28](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/registry.ts#L28)

已就绪会话的登记处：一个对端（用户 + 设备 + 实例）只留一条会话。

## Remarks

落选的会话以 `duplicate` 关闭并告知对端；会话结束（任何原因）后自动从登记处摘除。

## Constructors

### Constructor

```ts
new P2PSessionRegistry(): P2PSessionRegistry;
```

#### Returns

`P2PSessionRegistry`

## Properties

### sessions$ \{#sessions\}

```ts
readonly sessions$: Observable<readonly P2PPeerSession[]>;
```

Defined in: [rx-plugin-p2p/src/session/registry.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/registry.ts#L32)

当前会话列表：订阅时先给出当前值，之后每次增删推送一次。

## Accessors

### sessions \{#sessions-1\}

#### Get Signature

```ts
get sessions(): readonly P2PPeerSession[];
```

Defined in: [rx-plugin-p2p/src/session/registry.ts:35](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/registry.ts#L35)

当前会话列表的快照。

##### Returns

readonly [`P2PPeerSession`](/api/rx-plugin-p2p/interfaces/P2PPeerSession.md)[]

## Methods

### add() \{#add\}

```ts
add(session): Promise<P2PPeerSession>;
```

Defined in: [rx-plugin-p2p/src/session/registry.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/registry.ts#L45)

登记一条会话：等它就绪后按对端身份去重。

#### Parameters

| Parameter | Type                                                                |
| --------- | ------------------------------------------------------------------- |
| `session` | [`P2PPeerSession`](/api/rx-plugin-p2p/interfaces/P2PPeerSession.md) |

#### Returns

`Promise`&lt;[`P2PPeerSession`](/api/rx-plugin-p2p/interfaces/P2PPeerSession.md)&gt;

登记处为该对端保留的会话：可能是传入的这条，也可能是已有的那条

#### Throws

P2PSessionClosedError 会话在就绪前结束

---

### close() \{#close\}

```ts
close(): Promise<void>;
```

Defined in: [rx-plugin-p2p/src/session/registry.ts:67](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/registry.ts#L67)

关闭全部登记的会话。

#### Returns

`Promise`&lt;`void`&gt;

---

### get() \{#get\}

```ts
get(peer): P2PPeerSession | undefined;
```

Defined in: [rx-plugin-p2p/src/session/registry.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-p2p/src/session/registry.ts#L62)

某个对端当前登记的会话。

#### Parameters

| Parameter | Type                                                                  |
| --------- | --------------------------------------------------------------------- |
| `peer`    | [`P2PPeerIdentity`](/api/rx-plugin-p2p/interfaces/P2PPeerIdentity.md) |

#### Returns

[`P2PPeerSession`](/api/rx-plugin-p2p/interfaces/P2PPeerSession.md) \| `undefined`
