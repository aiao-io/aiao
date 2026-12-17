# LeaderElection

Defined in: [utils/src/@browser/leader-election.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/leader-election.ts#L41)

基于 Web Locks API 的 Leader Election 实现（带 BroadcastChannel 降级）
用于在多个浏览器 tab/window 之间选举唯一的 leader

主路径使用 Web Locks API（tab 关闭时自动释放锁，比心跳更可靠）
降级路径使用 BroadcastChannel + timestamp 竞争选举（Safari Private Browsing 等环境）

## Example

```ts
const leader = new LeaderElection('my-app');

const unsubscribe = leader.elect(isLeader => {
  if (isLeader) {
    console.log('当前 tab 成为 leader');
    // 执行只有 leader 才能做的事情，如：
    // - 与服务器建立 WebSocket 连接
    // - 执行定时同步任务
  }
});

// 同步检查是否为 leader
console.log(leader.isLeader);

// 取消订阅
unsubscribe();

// 页面关闭时自动释放，也可手动调用
leader.dispose();
```

## Constructors

### Constructor

```ts
new LeaderElection(name): LeaderElection;
```

Defined in: [utils/src/@browser/leader-election.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/leader-election.ts#L68)

#### Parameters

| Parameter | Type     | Description                                  |
| --------- | -------- | -------------------------------------------- |
| `name`    | `string` | 锁名称，相同名称的实例竞争同一个 leader 位置 |

#### Returns

`LeaderElection`

## Accessors

### isLeader \{#isleader\}

#### Get Signature

```ts
get isLeader(): boolean;
```

Defined in: [utils/src/@browser/leader-election.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/leader-election.ts#L61)

当前是否为 leader

##### Returns

`boolean`

## Methods

### dispose() \{#dispose\}

```ts
dispose(): void;
```

Defined in: [utils/src/@browser/leader-election.ts:100](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/leader-election.ts#L100)

释放 leader 身份并清理资源

#### Returns

`void`

---

### elect() \{#elect\}

```ts
elect(callback): () => boolean;
```

Defined in: [utils/src/@browser/leader-election.ts:81](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/%40browser/leader-election.ts#L81)

参与 leader 选举

#### Parameters

| Parameter  | Type                   | Description                       |
| ---------- | ---------------------- | --------------------------------- |
| `callback` | (`isLeader`) => `void` | 成为 leader 时回调，参数为 `true` |

#### Returns

取消订阅函数

() => `boolean`
