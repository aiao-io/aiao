# AiaoRxPluginWorkingTree

Defined in: [rx-plugin-working-tree/src/plugin.ts:221](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/plugin.ts#L221)

把工作树与提交历史装到单个 AiaoRx 实例上的插件生命周期对象。

## Remarks

与 `@aiao/rx-plugin-storage` 那类插件的形状差别，全部来自**时点**：storage 的服务是连接期
资源（它握着 OPFS 句柄），所以三件事都登记在作用域里、断连时逆序退回；本插件挂的入口是
进程内库版本的属性，贡献的表要赶在建表那一刻之前就位——两者都早于 `install()`，也都没有
对称的拆卸义务。真正落在作用域里的只有那个跨连接的能力启用监听器（见 [AiaoRxPluginWorkingTree.install](#install)）。

## Extends

- [`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md)

## Implements

- [`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md)

## Constructors

### Constructor

```ts
new AiaoRxPluginWorkingTree(rx, options?): AiaoRxPluginWorkingTree;
```

Defined in: [rx-plugin-working-tree/src/plugin.ts:265](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/plugin.ts#L265)

建插件对象，并把 `rx.workingTree` 挂上去。

#### Parameters

| Parameter  | Type                                                                                                         | Description                          |
| ---------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------ |
| `rx`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                                        | 宿主实例                             |
| `options?` | [`AiaoRxPluginWorkingTreeOptions`](/api/rx-plugin-working-tree/interfaces/AiaoRxPluginWorkingTreeOptions.md) | 插件选项；`worktrees` 给只读检出位用 |

#### Returns

`AiaoRxPluginWorkingTree`

#### Remarks

挂载放在**构造器**而不是 `install()`：`use()` 里插件工厂是同步求值的，于是入口从 `use()`
那一刻起就在，早于 `init()` / `connect()`。`install()` 跑在 `init()` 内部，用它挂就会让
「入口存不存在」变成连接纪元的函数——而 contracts/core-api.md §1 要它是**进程内库版本**
的属性。[WorkingTreeManager](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md) 自己不持有任何纪元资源（适配器每次调用现取），
连接期不拆卸入口；检出位认领锁由 `instanceLifecycle` 在实例销毁时统一归还。

`configurable: false` / `writable: false`：`status$()` 一类订阅依赖入口的**稳定身份**，
可重定义的属性允许第二个插件实例在订阅者背后把它换掉。同一实例上已经挂过就直接返回，
谁装的就是谁的——与 storage 插件的 `hasOwnProperty` 守卫同一条理由。

#### Overrides

[`AiaoRxPluginBase`](/api/rx/classes/AiaoRxPluginBase.md).[`constructor`](/api/rx/classes/AiaoRxPluginBase.md#constructor)

## Properties

### instanceLifecycle \{#instancelifecycle\}

```ts
readonly instanceLifecycle: object;
```

Defined in: [rx-plugin-working-tree/src/plugin.ts:232](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/plugin.ts#L232)

认领锁跨连接保留，实例销毁时等本地事务退出后归还。

#### dispose

```ts
dispose: () => Promise<void>;
```

##### Returns

`Promise`&lt;`void`&gt;

#### stop

```ts
stop: () => void;
```

##### Returns

`void`

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`instanceLifecycle`](/api/rx/interfaces/IAiaoRxPlugin.md#instancelifecycle)

---

### lifecycle \{#lifecycle\}

```ts
readonly lifecycle: "scoped";
```

Defined in: [rx-plugin-working-tree/src/plugin.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/plugin.ts#L229)

已迁移到作用域拆卸，宿主不再调用 `destroy()`。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`lifecycle`](/api/rx/interfaces/IAiaoRxPlugin.md#lifecycle)

---

### name \{#name\}

```ts
readonly name: "workingTree" = WORKING_TREE_CAPABILITY;
```

Defined in: [rx-plugin-working-tree/src/plugin.ts:238](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/plugin.ts#L238)

AiaoRx 插件唯一名称。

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
readonly system: AiaoRxSystemContribution;
```

Defined in: [rx-plugin-working-tree/src/plugin.ts:241](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/plugin.ts#L241)

系统层贡献；宿主在 `use()` 里**同步读**这个字段，见 [AiaoRxSystemContribution](/api/rx/interfaces/AiaoRxSystemContribution.md)。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`system`](/api/rx/interfaces/IAiaoRxPlugin.md#system)

## Methods

### install() \{#install\}

```ts
install(scope): void;
```

Defined in: [rx-plugin-working-tree/src/plugin.ts:299](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/plugin.ts#L299)

只登记一件事：跨连接的能力启用通知（FR-037）。

#### Parameters

| Parameter | Type                                                     | Description              |
| --------- | -------------------------------------------------------- | ------------------------ |
| `scope`   | [`LifecycleScope`](/api/utils/classes/LifecycleScope.md) | 本次连接纪元的激活作用域 |

#### Returns

`void`

#### Remarks

另外三件事都**不**在这里，各有自己的时点：

- `rx.workingTree` 在**构造时**挂上（见构造器），必须早于 `init()`；
- 12 张表、初始行与引导迁移经 [AiaoRxPluginWorkingTree.system](#system) 声明，由宿主在建表
  那一刻编排——走 `install()` 的贡献永远赶不上自己的表（见 [AiaoRxSystemContribution](/api/rx/interfaces/AiaoRxSystemContribution.md)）；
- 本连接自己的接通由 `bootstrapExisting()`（既有库读能力位）与
  [WorkingTreeManager.enable](/api/rx-plugin-working-tree/classes/WorkingTreeManager.md#enable)（本连接刚启用）完成。

留给这里的只有第四种排列：**别的连接启用了，而本连接早已连上**。它落在这里而不是
`bootstrapExisting()` 里，尽管那边手边就有 adapter——因为那个钩子**只在既有库上调**
（见 [AiaoRxSystemContribution.bootstrapExisting](/api/rx/interfaces/AiaoRxSystemContribution.md#bootstrapexisting) 的 @remarks）。把监听器挂在那里，
建库的那个客户端就一次都收不到，而「A 建库、B 连上、B 启用」正是这条通道最该救的排列。

登记在作用域里而不是裸挂：监听器指着**本纪元**的适配器解析路径，漏摘的话下一纪元会有
两个监听器，各自把钩子往自己那一代上装。

#### Implementation of

[`IAiaoRxPlugin`](/api/rx/interfaces/IAiaoRxPlugin.md).[`install`](/api/rx/interfaces/IAiaoRxPlugin.md#install)
