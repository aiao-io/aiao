# aiaoRxPluginWorkspace

```ts
const aiaoRxPluginWorkspace: (db, options?) => AiaoRxPluginWorkspace;
```

Defined in: [rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts:1154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts#L1154)

安装或取得已安装的 workspace 插件。

## Parameters

| Parameter  | Type                                                                                                  | Description                        |
| ---------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `db`       | [`AiaoRx`](/api/rx/classes/AiaoRx.md)                                                                 | AiaoRx 实例                        |
| `options?` | [`AiaoRxPluginWorkspaceOptions`](/api/rx-plugin-workspace/interfaces/AiaoRxPluginWorkspaceOptions.md) | 首次安装时使用的配置；已安装时忽略 |

## Returns

`AiaoRxPluginWorkspace`

`db.workspace` 上的唯一插件实例

## Throws

`workspace` 属性被不兼容实例占用，或底层资源初始化失败
