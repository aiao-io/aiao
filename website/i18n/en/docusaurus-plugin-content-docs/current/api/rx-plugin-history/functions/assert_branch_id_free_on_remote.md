# assert_branch_id_free_on_remote()

```ts
function assert_branch_id_free_on_remote(version, branchId): Promise<void>;
```

Defined in: [rx-plugin-history/src/create-branch.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/create-branch.ts#L90)

**`Internal`**

远端已有同名分支就拒绝。

## Parameters

| Parameter  | Type                                                                    | Description          |
| ---------- | ----------------------------------------------------------------------- | -------------------- |
| `version`  | [`VersionManager`](/api/rx-plugin-history/interfaces/VersionManager.md) | 取远端配置与远端仓库 |
| `branchId` | `string`                                                                | 要建的分支 id        |

## Returns

`Promise`&lt;`void`&gt;

## Throws

AiaoRxError 远端已有同名分支时

## Remarks

没配远端、远端还没连上（离线打开、连接失败）或远端适配器不支持查询时不查：这是一次尽力而为的预检，真正的互斥由本地
主键约束兜底。远端没连上时 `getRemoteRepositories()` 会一直等它连上，所以先看连接状态，不等。
它是网络往返，调用方必须在事务**外**调它，理由见 create\_branch。
