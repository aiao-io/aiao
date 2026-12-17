# CommitImportEntityProblem

```ts
type CommitImportEntityProblem = 'unregistered' | 'untracked' | 'synced';
```

Defined in: [rx-plugin-working-tree/src/working-tree/import-command.ts:122](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/import-command.ts#L122)

实体不能导入的原因（`unsupported_entity` 的 `problem`）。

- `unregistered`：本客户端没注册这个实体——认不出它的加密列，也写不了它的表（任何一个提交的任何单元都查）
- `untracked`：实体不受版本控制（QueryCache 实体、关闭了变更日志的实体）；它不该出现在提交里（只查要叠到业务表上的单元）
- `synced`：实体走通用实体同步的 changelog 推送（`needsPush()` 为真）；导入写下的变更日志会被它当成本地编辑推回去（只查要叠到业务表上的单元）
