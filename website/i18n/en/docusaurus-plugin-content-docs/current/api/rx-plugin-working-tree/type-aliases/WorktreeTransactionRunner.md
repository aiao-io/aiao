# WorktreeTransactionRunner

```ts
type WorktreeTransactionRunner = <T>(run, signal?) => Promise<T>;
```

Defined in: [rx-plugin-working-tree/src/checkout/worktree-manager.ts:145](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts#L145)

工作树门面的受管事务：读能力位、过门禁，再把执行器与本纪元的适配器交给命令体。

## Type Parameters

| Type Parameter                          |
| --------------------------------------- |
| <a id="type-parameter-__typet"></a> `T` |

## Parameters

| Parameter | Type                                            | Description                                |
| --------- | ----------------------------------------------- | ------------------------------------------ |
| `run`     | (`executor`, `adapter`) => `Promise`&lt;`T`&gt; | 命令体                                     |
| `signal?` | `AbortSignal`                                   | 取消等待适配器；已进入事务的命令仍需执行完 |

## Returns

`Promise`&lt;`T`&gt;

命令体的返回值
