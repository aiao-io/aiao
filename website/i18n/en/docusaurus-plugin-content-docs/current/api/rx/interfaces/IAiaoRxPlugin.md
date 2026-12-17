# IAiaoRxPlugin

Defined in: [rx/src/rx-plugin.ts:80](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L80)

AiaoRx 插件接口

## Remarks

插件在 `install()` 里拿到一个**本次连接纪元专属**的 [LifecycleScope](/api/utils/classes/LifecycleScope.md)：
每登记一处宿主改动，就在作用域上 `acquire()` 一条撤销条目；断开连接时宿主按
逆序串行释放它们。插件因此不需要自己维护「装了什么、该拆什么」的清单，
也不需要终态标记——作用域自己有 `active / disposing / disposed` 三态。

作用域**不跨纪元复用**：`disconnectAll()` 之后重新 `connect()`，`install()`
会被传入一个全新的作用域实例。把它存到实例字段上跨纪元读，读到的是已释放的旧对象。

## Example

```ts
class MyPlugin extends AiaoRxPluginBase implements IAiaoRxPlugin {
  readonly lifecycle = 'scoped' as const;
  readonly name = 'my' as const;

  install(scope: LifecycleScope) {
    const channel = scope.acquire(() => {
      const bc = new BroadcastChannel('my');
      return () => bc.close();
    }, 'my:channel');
  }
}
```

## Properties

### inject? \{#inject\}

```ts
readonly inject?: readonly AiaoRxPluginDependency[];
```

Defined in: [rx/src/rx-plugin.ts:162](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L162)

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

---

### instanceLifecycle? \{#instancelifecycle\}

```ts
readonly instanceLifecycle?: object;
```

Defined in: [rx/src/rx-plugin.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L100)

跟随实例的资源，只在 `AiaoRx.destroy()` 时收尾，普通断连不调用。

`stop` 同步拒绝新任务；`dispose` 在全部适配器断连、在飞事务退出之后释放资源。
两步均需幂等；一处失败不阻止其余插件收尾。

#### dispose()

```ts
dispose(): void | Promise<void>;
```

适配器停止后释放实例资源。

##### Returns

`void` \| `Promise`&lt;`void`&gt;

#### stop()

```ts
stop(): void;
```

停止接收任务，不等待在飞事务。

##### Returns

`void`

---

### lifecycle? \{#lifecycle\}

```ts
readonly lifecycle?: "scoped";
```

Defined in: [rx/src/rx-plugin.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L92)

声明本插件已迁移到作用域拆卸。

#### Remarks

取值为 `'scoped'` 时宿主释放完插件作用域就收手，**不再**调用 [IAiaoRxPlugin.destroy](#destroy)。
双版本插件（既要能装进旧宿主又要能装进新宿主）两样都写：旧宿主不认识本字段、只会走
`destroy()`；新宿主认识，于是只走作用域，两边都不会清理两次。

之所以要显式标记而不是去看 `install.length` 有没有形参：转译产物、`Function.prototype.bind`
与压缩器都会改写形参个数，把它当契约会误判。

---

### name \{#name\}

```ts
name: Uncapitalize<string>;
```

Defined in: [rx/src/rx-plugin.ts:108](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L108)

插件名，用于日志与宿主侧的错误归因

---

### system? \{#system\}

```ts
readonly system?: AiaoRxSystemContribution;
```

Defined in: [rx/src/rx-plugin.ts:121](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L121)

本插件对系统层的贡献：系统实体、初始行、系统迁移与能力认领。

#### Remarks

宿主在 `use()` 里**同步读**这个字段，早于一切适配器动作——它不能走 [IAiaoRxPlugin.install](#install)，
理由见 [AiaoRxSystemContribution](/api/rx/interfaces/AiaoRxSystemContribution.md) 的 `@fileoverview`（声明了 `inject` 的插件必然跑在
建表之后，而系统表要跟建表同批出来）。

带本字段的插件必须在 `connect()` 之前 `use()`：晚了宿主会**抛错**而不是静默跳过。
静默跳过的后果是一个「装了插件、表却没建」的库，而那不产生任何编译错误。

---

### worktreeTableSet? \{#worktreetableset\}

```ts
readonly worktreeTableSet?: WorktreeTableSetHooks;
```

Defined in: [rx/src/rx-plugin.ts:129](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L129)

本插件对可写检出位那套表的贡献（US-314 B2.5），见 [WorktreeTableSetHooks](/api/rx/interfaces/WorktreeTableSetHooks.md)。

#### Remarks

只在业务表上建了附属对象（全文索引这类）的插件才需要声明。

## Methods

### ~~destroy()?~~ \{#destroy\}

```ts
destroy?(): void | Promise<void>;
```

Defined in: [rx/src/rx-plugin.ts:188](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L188)

拆卸插件。

#### Returns

`void` \| `Promise`&lt;`void`&gt;

#### Deprecated

改用 `install(scope)` 里的 `scope.acquire()` 登记撤销条目，并声明
[IAiaoRxPlugin.lifecycle](#lifecycle) 为 `'scoped'`。本方法仅为尚未迁移的插件保留：
未声明 `lifecycle` 时，宿主会在释放完插件作用域**之后**再调用它一次。

按仓库废弃周期，本成员至少保留一个次版本（1.0 后为一个主版本周期），移除放在破坏性
版本里进行，并在迁移文档记录。在此之前调用契约不变——已迁移的插件删掉它即可，
双版本插件保留它也不会被清理两次。

---

### install() \{#install\}

```ts
install(scope): void | Promise<void>;
```

Defined in: [rx/src/rx-plugin.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin.ts#L175)

安装插件。

#### Parameters

| Parameter | Type                                                     | Description                                                           |
| --------- | -------------------------------------------------------- | --------------------------------------------------------------------- |
| `scope`   | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md) | 本次连接纪元的插件激活作用域；一次 `acquire()` 只包一步可能抛错的获取 |

#### Returns

`void` \| `Promise`&lt;`void`&gt;

#### Remarks

抛错（含 `Promise` reject）视为安装失败：宿主会先把**已经登记进 `scope` 的部分**
逆序释放掉，再把原错误传播给 `connect()`。回滚期间的清理错误只记日志，不会盖掉安装错误。

实现方不写形参不破坏契约——`install()` 与 `install(scope)` 同样满足本接口。
