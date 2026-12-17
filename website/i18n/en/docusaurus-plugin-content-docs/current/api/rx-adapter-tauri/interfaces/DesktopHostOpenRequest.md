# DesktopHostOpenRequest

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:116

打开一个数据库会话。

## Properties

### batchTimeout? \{#batchtimeout\}

```ts
readonly batchTimeout?: number;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:126

变更事件的防抖窗口（毫秒），省略时用 host 的默认值。

#### Remarks

与 wasm 客户端的同名选项同义。批处理落在 host 侧而不是 renderer 侧：
合并发生在事件跨进程之前，省下的正是本来要一条条搬过 IPC 的那些消息。

---

### kind \{#kind\}

```ts
readonly kind: "open";
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:117

---

### storage \{#storage\}

```ts
readonly storage: DesktopSqliteFileStorage;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:118
