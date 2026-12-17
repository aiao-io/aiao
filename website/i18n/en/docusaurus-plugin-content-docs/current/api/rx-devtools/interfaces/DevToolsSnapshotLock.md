# DevToolsSnapshotLock

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:47](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L47)

storage 全局独占锁。

## Methods

### run() \{#run\}

```ts
run<TValue>(signal, task): Promise<DevToolsSnapshotLockResult<TValue>>;
```

Defined in: [rx-devtools/src/native/native-snapshot-source.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/native/native-snapshot-source.ts#L60)

取得独占锁并在锁内运行 `task`。

#### Type Parameters

| Type Parameter                              |
| ------------------------------------------- |
| <a id="type-parameter-tvalue"></a> `TValue` |

#### Parameters

| Parameter | Type                            | Description      |
| --------- | ------------------------------- | ---------------- |
| `signal`  | `AbortSignal`                   | 中止信号。       |
| `task`    | () => `Promise`&lt;`TValue`&gt; | 锁内执行的物化。 |

#### Returns

`Promise`&lt;[`DevToolsSnapshotLockResult`](/api/rx-devtools/type-aliases/DevToolsSnapshotLockResult.md)&lt;`TValue`&gt;&gt;

锁内结果、锁归属丢失，或等锁/锁内被中止。

#### Remarks

`lost` 与 `aborted` 分开报，是因为它们对宿主的含义不同（前者要放弃租约，后者要停止等待），
尽管两者对本模块都归结为「这个时点不成立」。等锁必须响应 `signal`：15 秒 deadline
与显式取消都只能通过它中断。
