# AiaoRxPluginSync

Defined in: [rx-plugin-sync/src/plugin.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/plugin.ts#L79)

推拉同步 / 冲突 / 仓库依赖序插件。

## Remarks

**声明 `inject: ['plugin:history']`**，且只声明这一条：

- 要历史插件，是因为一次往返结束时 undo 边界要作废、待拉计数要结算，而那些状态的主人
  在历史侧。[SyncManager](/api/rx-plugin-sync/interfaces/SyncManager.md) 拿的是 `rx.versionManager.syncBridge` 这张窄接口，
  没有它连构造都无从谈起。依赖缺失时宿主不装本插件、只告警一次，`rx.syncManager`
  这个槽位于是不存在——没有历史就没有同步，这正是实情。
- **不要 `adapter:remote`**：同步入口本身是按调用发起的，装配阶段一条适配器读写都不发；
  而 [SyncManager.init](/api/rx-plugin-sync/interfaces/SyncManager.md#init) 挂的 `connected$` 自动回推订阅必须在第一次连接就位之前
  就已经订阅上，声明适配器依赖会把安装推到引导链之后，第一次连接的那一跳回推就丢了。

六处宿主改动都登记在 `scope` 上，断开连接时由宿主逆序释放：

1. `rx.syncManager` 这个实例槽位 —— 释放时连同 `destroy()` 一起撤掉，不给下一个纪元
   留一个指向已拆事件总线的管理器；
2. [AiaoRx.syncState](/api/rx/classes/AiaoRx.md#syncstate) 上的「重算待拉数」跳板 —— 远端适配器在实时订阅恢复后按
   `syncState.requestPullableRefresh()` 发信号，它不认识 [SyncManager](/api/rx-plugin-sync/interfaces/SyncManager.md)，接住这一跳
   是本插件的活（US-025 阶段 D 之前这条绑定在历史插件上，随 `refreshPullableCount` 一起
   搬过来）。没装插件时那个请求发进空里，正是「待拉数无人维护」的实情。
3. [AiaoRx.queryCacheOutbox](/api/rx/classes/AiaoRx.md#querycacheoutbox) 这个出站队列槽 —— QueryCache 实体的读引擎要靠它把
   「远端没返回」和「本地离线写过」区分开。这一条**没有**缺席形态：槽空着时核心在
   `connect()` 就抛 `AiaoRxMissingPluginError`，因为「当空集」等于把每条离线写都当孤儿删掉。
4. 宿主的 `online` / `offline` 监听 —— `ReachabilityMonitor` 只在有人 `watch()` 时才往
   `globalThis` 上挂，而这两个事件唯一的消费者是本包的同步监听器（`wakeup$` 驱动回推
   重试）。不同步的库不该因为 `new AiaoRx()` 就永久多一对活过实例的监听器（US-025 D2）。
5. [AiaoRx.branchMaterializationSource](/api/rx/classes/AiaoRx.md#branchmaterializationsource) 这个分支物化来源槽 —— `syncBranches()` 拉下来的
   分支只有元数据，工作树插件第一次切过去之前要按来源交出的分页快照物化。远端是本插件的，
   来源于是也只能由本插件交；槽空着时那次切换稳定抛 `branch_not_materialized`，
   不存在「没装同步也能物化」的形态。槽位至多一个来源，本插件登记即占住。

## Extends

- [`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md)

## Implements

- [`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md)

## Constructors

### Constructor

```ts
new AiaoRxPluginSync(rx): AiaoRxPluginSync;
```

Defined in: packages/rx/dist/rx-plugin.d.ts:184

#### Parameters

| Parameter | Type                                  |
| --------- | ------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) |

#### Returns

`AiaoRxPluginSync`

#### Inherited from

[`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md).[`constructor`](/api/rx/classes/AiaoRxPluginBase.md#constructor)

## Properties

### inject \{#inject\}

```ts
readonly inject: readonly ["plugin:history"];
```

Defined in: [rx-plugin-sync/src/plugin.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/plugin.ts#L81)

声明本插件需要哪些依赖就绪之后才能安装。

#### Remarks

不声明（或声明空数组）= 无依赖，`init()` 时立即安装，行为与本字段引入之前完全一致。

声明之后由宿主负责时序，插件**不要**在 `install()` 里再自己等一遍：宿主的
`connect()` 本身就在等插件安装，插件反过来等 `connect()` 会自等死锁。这正是本字段
存在的理由——在它之前，搜索插件只能靠「`adapterConnected$` 在插件安装之前置位」
这条脆弱的时序约定绕开死锁。

依赖不满足时：该插件**不安装**、不产生作用域、不进入宿主的安装等待集合，因此
`connect()` 照常 resolve 而不是挂起；宿主另有一次 `console.warn` 列出缺失项，不静默。

依赖按**实例引用**记账而不是按名字或布尔位。同名适配器换了新实例（中途从未变为空）
同样算一次纪元变化：旧作用域被释放，插件以新实例重装并拿到全新的子作用域。
反过来，同一纪元内安装失败**不会**自动重试——重试只发生在纪元真的变了的时候。

阶段 A 只解析 `adapter:*`。此时声明 `plugin:*` 语法合法，但解析结果恒为「未就绪」，
插件会停在等待态并触发上述 warn，不会静默消失。

#### Example

```ts
readonly inject = ['adapter:local'] as const;

async install(scope: LifecycleScope) {
  // 到这里 adapter:local 一定已就绪，直接取用即可
  const adapter = this.rx.localAdapterSync;
}
```

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`inject`](/api/rx/interfaces/IAiaoRxPlugin.md#inject)

---

### lifecycle \{#lifecycle\}

```ts
readonly lifecycle: "scoped";
```

Defined in: [rx-plugin-sync/src/plugin.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/plugin.ts#L80)

声明本插件已迁移到作用域拆卸。

#### Remarks

取值为 `'scoped'` 时宿主释放完插件作用域就收手，**不再**调用 [IAiaoRxPlugin.destroy](/api/rx/interfaces/IAiaoRxPlugin.md#destroy)。
双版本插件（既要能装进旧宿主又要能装进新宿主）两样都写：旧宿主不认识本字段、只会走
`destroy()`；新宿主认识，于是只走作用域，两边都不会清理两次。

之所以要显式标记而不是去看 `install.length` 有没有形参：转译产物、`Function.prototype.bind`
与压缩器都会改写形参个数，把它当契约会误判。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`lifecycle`](/api/rx/interfaces/IAiaoRxPlugin.md#lifecycle)

---

### name \{#name\}

```ts
name: Uncapitalize<string> = 'sync';
```

Defined in: [rx-plugin-sync/src/plugin.ts:82](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/plugin.ts#L82)

插件名，用于日志与宿主侧的错误归因

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`name`](/api/rx/interfaces/IAiaoRxPlugin.md#name)

---

### rx \{#rx\}

```ts
protected readonly rx: AiaoRx;
```

Defined in: packages/rx/dist/rx-plugin.d.ts:183

#### Inherited from

[`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md).[`rx`](/api/rx/classes/AiaoRxPluginBase.md#rx)

---

### system \{#system\}

```ts
readonly system: AiaoRxSystemContribution = SYNC_SYSTEM_CONTRIBUTION;
```

Defined in: [rx-plugin-sync/src/plugin.ts:83](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/plugin.ts#L83)

本插件对系统层的贡献：系统实体、初始行、系统迁移与能力认领。

#### Remarks

宿主在 `use()` 里**同步读**这个字段，早于一切适配器动作——它不能走 [IAiaoRxPlugin.install](/api/rx/interfaces/IAiaoRxPlugin.md#install)，
理由见 [AiaoRxSystemContribution](/api/rx/interfaces/AiaoRxSystemContribution.md) 的 `@fileoverview`（声明了 `inject` 的插件必然跑在
建表之后，而系统表要跟建表同批出来）。

带本字段的插件必须在 `connect()` 之前 `use()`：晚了宿主会**抛错**而不是静默跳过。
静默跳过的后果是一个「装了插件、表却没建」的库，而那不产生任何编译错误。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`system`](/api/rx/interfaces/IAiaoRxPlugin.md#system)

## Methods

### install() \{#install\}

```ts
install(scope): void;
```

Defined in: [rx-plugin-sync/src/plugin.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/plugin.ts#L85)

安装插件。

#### Parameters

| Parameter | Type                                                     | Description                                                           |
| --------- | -------------------------------------------------------- | --------------------------------------------------------------------- |
| `scope`   | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md) | 本次连接纪元的插件激活作用域；一次 `acquire()` 只包一步可能抛错的获取 |

#### Returns

`void`

#### Remarks

抛错（含 `Promise` reject）视为安装失败：宿主会先把**已经登记进 `scope` 的部分**
逆序释放掉，再把原错误传播给 `connect()`。回滚期间的清理错误只记日志，不会盖掉安装错误。

实现方不写形参不破坏契约——`install()` 与 `install(scope)` 同样满足本接口。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`install`](/api/rx/interfaces/IAiaoRxPlugin.md#install)
