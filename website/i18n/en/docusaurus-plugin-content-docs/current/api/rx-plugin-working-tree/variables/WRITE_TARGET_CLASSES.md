# WRITE_TARGET_CLASSES

```ts
const WRITE_TARGET_CLASSES: readonly ['versioned', 'untracked', 'system'];
```

Defined in: [rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/write-entry-matrix.ts#L34)

一次写所针对的表类别

## Remarks

三类穷尽了库里的表，且**只有 `versioned` 需要保护**：`untracked` 是版本化域判为未版本化的业务表
（QueryCache 实体的内容可从远端重建；关闭变更日志的实体本就在分支与历史之外），`system` 是库自己的簿记。
判定因此可以在看入口之前先按目标类短路两类，剩下的分支全是「谁在写这张版本化业务表」。
