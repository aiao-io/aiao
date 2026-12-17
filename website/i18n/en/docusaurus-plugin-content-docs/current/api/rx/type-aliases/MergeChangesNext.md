# MergeChangesNext

```ts
type MergeChangesNext = (host, actions, localChanges?, disableTriggers?) => Promise<number | void>;
```

Defined in: [rx/src/capture/capture-interceptor.ts:104](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-interceptor.ts#L104)

可重新绑定宿主的未拦截 `mergeChanges`

## Parameters

| Parameter          | Type                                                                      |
| ------------------ | ------------------------------------------------------------------------- |
| `host`             | [`WorkingTreeWriteHost`](/api/rx/interfaces/WorkingTreeWriteHost.md)      |
| `actions`          | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)      |
| `localChanges?`    | `Omit`&lt;[`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md), `"id"`&gt;[] |
| `disableTriggers?` | `boolean`                                                                 |

## Returns

`Promise`&lt;`number` \| `void`&gt;

## Remarks

挂载点 2 唯一需要它的地方：捕获要和业务写落在**同一个事务**里，于是运行时先问宿主要一个
executor，再把业务写发到那个 executor 的门面上。`host` 形参就是这次要当 `this` 的对象，
少了它就只能用安装时绑定的真实适配器，而那条路径在事务内必然自锁。
