# CommitImportBatchProblem

```ts
type CommitImportBatchProblem =
  | 'empty_batch'
  | 'invalid_commit_id'
  | 'duplicate_commit'
  | 'invalid_kind'
  | 'invalid_parents'
  | 'invalid_message'
  | 'invalid_author'
  | 'invalid_created_at'
  | 'invalid_units'
  | 'invalid_unit'
  | 'not_topological'
  | 'unreachable_from_head';
```

Defined in: [rx-plugin-working-tree/src/working-tree/import-batch.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/import-batch.ts#L41)

批次形状上的毛病（`invalid_batch` 的 `problem`）。

## Remarks

一种毛病一个取值，而不是一句文案：首个使用方的服务端要据此定位是哪一侧的协议写错了，文案会被改，枚举不会。

- `empty_batch`：一个提交都没有
- `invalid_commit_id`：记录不是对象，或 `commitId` 不是非空字符串
- `duplicate_commit`：同一个 `commitId` 在批次里出现两次
- `invalid_kind`：`kind` 不是四种之一
- `invalid_parents`：`parentIds` 不是非空字符串数组、有重复、含自己，或个数不合种类（普通至多一个、合并至少两个、系统根节点零个）
- `invalid_message`：`message` 不是 trim 后非空的字符串
- `invalid_author`：普通与合并提交缺作者（trim 后非空的字符串），或系统根节点带了作者
- `invalid_created_at`：`createdAt` 不是有效的 `Date`
- `invalid_units`：`units` 不是数组，或个数不合种类（普通至少一个、系统根节点零个）
- `invalid_unit`：某个单元的九列不合形状：`unitId` / `namespace` / `entity` / `entityId` 要非空字符串，`transactionId` 要 uuid 或 `null`，
  `operation` / `origin` 要在取值域里，两份补丁按操作区分有无（插入只有 `patch`、删除只有 `inversePatch`、修改两份都有，有的必须是普通对象）
- `not_topological`：某个提交的父在批次里排在它后面
- `unreachable_from_head`：某个提交不是最后一个提交的祖先
