# DesktopHostMuteRequest

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:153

暂停 / 恢复会话的变更事件采集（协议 v2）。

## Remarks

恢复整库时静音：恢复写进去的系统表行不是新变更，不能被当成事件派发。静音必须落在 host 侧：
只在 renderer 丢弃的话，host 仍要为每一行攒 rowId、把整批搬过 IPC，这部分开销随库的大小线性增长，
越不过 US-217 AC#9 的内存预算。静音期间 host 不入批也不派发，与 wasm 客户端的同名方法同义。

## Properties

### kind \{#kind\}

```ts
readonly kind: "mute";
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:154

---

### muted \{#muted\}

```ts
readonly muted: boolean;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:156

---

### sessionId \{#sessionid\}

```ts
readonly sessionId: string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:155
