# BoardHostContext

Defined in: packages/rx-plugin-board/dist/host-context.d.ts:10

看板宿主上下文（US-534 技术笔记「恢复中」是共同写门禁）。

## Remarks

宿主注入当前板与「是否正处于恢复」；状态由宿主注入而不是服务自持，
服务层用例不依赖 UI 即可验收（US-534 AC#10）。单人版没有只读宿主，
只读、登录与成员资格由 US-541 加入同一判定。

## Properties

### boardId \{#boardid\}

```ts
readonly boardId: `${string}-${string}-${string}-${string}-${string}` | null;
```

Defined in: packages/rx-plugin-board/dist/host-context.d.ts:12

当前板 id；尚未选板（启动选择阶段）为 `null`。

---

### restoring \{#restoring\}

```ts
readonly restoring: boolean;
```

Defined in: packages/rx-plugin-board/dist/host-context.d.ts:14

任一页面开始恢复即进入；恢复失败解除后恢复可写。
