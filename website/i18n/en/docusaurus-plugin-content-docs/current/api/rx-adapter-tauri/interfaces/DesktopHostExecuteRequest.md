# DesktopHostExecuteRequest

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:129

在已打开的会话上执行 SQL。

## Properties

### bindings \{#bindings\}

```ts
readonly bindings: readonly SQLiteCompatibleType[];
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:133

---

### kind \{#kind\}

```ts
readonly kind: "execute";
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:130

---

### sessionId \{#sessionid\}

```ts
readonly sessionId: string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:131

---

### sql \{#sql\}

```ts
readonly sql: string;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:132
