# BoardHostContext

Defined in: [rx-plugin-board/src/host-context.ts:13](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/host-context.ts#L13)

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

Defined in: [rx-plugin-board/src/host-context.ts:15](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/host-context.ts#L15)

当前板 id；尚未选板（启动选择阶段）为 `null`。

---

### restoring \{#restoring\}

```ts
readonly restoring: boolean;
```

Defined in: [rx-plugin-board/src/host-context.ts:17](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/host-context.ts#L17)

任一页面开始恢复即进入；恢复失败解除后恢复可写。
