# AiaoRxGrants

Defined in: [rx/src/grants/grants.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L99)

本实例的授权快照：调用者在各作用域上有哪些成员权限

## Remarks

规则形式的写权限（`permissions: { update: { requires: 'edit' } }`）按这份快照判定。

- **来源**：有实体声明了作用域（`access`）、且远端适配器报告授权（`AiaoRxAdapterRemoteBase.callerGrants()`，
  Supabase 读 `rx_caller_grants()`）时，快照来自远端：远端连接时、同步每一轮进门时与 [AiaoRxGrants.refresh](#refresh)
  各问一次，[AiaoRxGrants.set](#set) 被拒。否则快照由应用经 [AiaoRxGrants.set](#set) 设入。一个实例只认一个来源。
- **落库**：快照写进本实例的本地库（`rx_grant_state`）。本地库按身份分库（US-035），换身份就是换库，
  快照不跨库；离线关库重开，`connect()` 读回上次的快照，照样按它判定。远端在本地库之前连上时，那一次只发布、
  不落库，下一次刷新再落库。
- **离线**：远端连接时连不上远端，沿用上次的快照；远端没部署授权函数这类配置错误让连接失败。
- **先后**：每次设入或刷新在开始时取一个取得时间，本实例里严格递增，且晚于已采用的快照；交错的两次按它定先后，
  晚到的旧结果内存与本地库都不采用。比较在落库的事务里做：共享同一个本地库的另一个实例刚写下更新的一行时，
  不改写它，内存采用库里那一份。
- **事件**：[AiaoRxGrants.snapshot$](#snapshot) 只在内容变化时发出，同样的授权再设入一次不发；
  [AiaoRxGrants.snapshot](#snapshot-1) 的取得时间照样推进。
- **多标签页**：快照是每个实例自己的，一个标签页设入不会推到别的标签页；各标签页各自设入或刷新。

判定只是快速失败，不是安全边界：远端刚发生的降权，本机在下一次刷新之前感知不到，那期间的写由远端在推送时拒绝。

## Example

```typescript
await rx.connect('wa-sqlite');
await rx.grants.set([
  { scope: 'tenant:xinghe', permissions: ['read', 'edit', 'manage'] },
  `{ scope: 'tenant:jiguang', permissions: ['read'] }`
]);
rx.grants.snapshot$.subscribe(snapshot => render(snapshot));
```

## Constructors

### Constructor

```ts
new AiaoRxGrants(rx): AiaoRxGrants;
```

Defined in: [rx/src/grants/grants.ts:132](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L132)

#### Parameters

| Parameter | Type                                  | Description |
| --------- | ------------------------------------- | ----------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 所属实例    |

#### Returns

`AiaoRxGrants`

## Properties

### snapshot$ \{#snapshot\}

```ts
readonly snapshot$: Observable<AiaoRxGrantSnapshot>;
```

Defined in: [rx/src/grants/grants.ts:109](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L109)

当前快照：订阅时先交出当前值，之后只在内容变化时发出

## Accessors

### databaseScope \{#databasescope\}

#### Get Signature

```ts
get databaseScope(): string | undefined;
```

Defined in: [rx/src/grants/grants.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L125)

本库所属的作用域键（`AiaoRxOptions.access.scope`，US-039）；实例没给时为 `undefined`

##### Remarks

实体声明 `access: { scope: 'database' }` 时，写判定与界面派生（`@aiao/rx-model` 的
`EntityCapabilityContext.databaseScope`）都按这个键查快照。构造实例时就定下，不随运行时改变。

##### Returns

`string` \| `undefined`

---

### snapshot \{#snapshot-1\}

#### Get Signature

```ts
get snapshot(): AiaoRxGrantSnapshot;
```

Defined in: [rx/src/grants/grants.ts:114](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L114)

当前快照，同步读取

##### Returns

[`AiaoRxGrantSnapshot`](/api/rx/classes/AiaoRxGrantSnapshot.md)

## Methods

### load() \{#load\}

```ts
load(adapter): Promise<void>;
```

Defined in: [rx/src/grants/grants.ts:177](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L177)

**`Internal`**

从本地库读回上次的快照（`connect()` 打开既有库时调用）

#### Parameters

| Parameter | Type                                                                                                          | Description          |
| --------- | ------------------------------------------------------------------------------------------------------------- | -------------------- |
| `adapter` | `Pick`&lt;[`AiaoRxAdapterLocalBase`](/api/rx/classes/AiaoRxAdapterLocalBase.md), `"bootstrapTransaction"`&gt; | 正在引导的本地适配器 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

走引导期事务：此刻还在 `connect()` 里，普通查询的就绪门等的正是这一次 `connect()`，排进去就是等自己。

---

### refresh() \{#refresh\}

```ts
refresh(): Promise<void>;
```

Defined in: [rx/src/grants/grants.ts:195](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L195)

从远端重读授权快照（来源 `'remote'`）：先核对调用者身份，再问远端，本地库已连上就写进去，然后发布

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

`AiaoRxIdentityMismatchError` 远端会话是别的身份；什么都不问、快照不变

#### Throws

远端报的错原样抛出（离线、服务端没部署授权函数等），快照不变

#### Remarks

没有实体声明作用域、或远端适配器不报告授权时什么都不做：快照由应用设入，这里没有可重读的来源。
同步插件在每一轮进门时调它，应用在知道权限刚改过（如管理员调整了成员权限）时也可以调。

---

### refreshOnConnect() \{#refreshonconnect\}

```ts
refreshOnConnect(remote): Promise<void>;
```

Defined in: [rx/src/grants/grants.ts:211](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L211)

**`Internal`**

远端连接时刷新一次（`connect()` 调用）

#### Parameters

| Parameter | Type      | Description        |
| --------- | --------- | ------------------ |
| `remote`  | `unknown` | 刚连上的远端适配器 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

远端没部署授权函数、交回的形状不对、会话是别的身份：连接失败

#### Remarks

连不上远端（离线）不算失败：沿用上次的快照，下一次刷新再问。

---

### set() \{#set\}

```ts
set(grants): Promise<void>;
```

Defined in: [rx/src/grants/grants.ts:147](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grants.ts#L147)

由应用设入授权快照（来源 `'app'`）：先写进本地库，再发布

#### Parameters

| Parameter | Type                                                          | Description                                        |
| --------- | ------------------------------------------------------------- | -------------------------------------------------- |
| `grants`  | readonly [`AiaoRxGrant`](/api/rx/interfaces/AiaoRxGrant.md)[] | 调用者在各作用域上的权限；同一作用域出现多次时合并 |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

[AiaoRxReadOnlyError](/api/rx/classes/AiaoRxReadOnlyError.md) 只读实例

#### Throws

[AiaoRxError](/api/rx/classes/AiaoRxError.md) 授权形状不对；本实例没有配置本地适配器；快照来自远端（见 [AiaoRxGrants.refresh](#refresh)）

#### Remarks

写库失败时快照不变，错误原样抛出：快照与本地库里的那一行不能分叉，否则关库重开会回到另一份授权。
交错的两次设入后开始的那次胜出（见类说明的「先后」）。在 `connect()` 之后调用。
