# WorkspaceCacheEntry

Defined in: [rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts:150](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts#L150)

AiaoRxPluginWorkspace.list 返回的草稿深快照。

## Properties

### cacheId \{#cacheid\}

```ts
cacheId: `${string}:${string}:${string}-${string}-${string}-${string}-${string}`;
```

Defined in: [rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts:152](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts#L152)

草稿的持久化主键。

---

### data \{#data\}

```ts
data: Record<string, unknown>;
```

Defined in: [rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts:160](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts#L160)

与插件内部状态无共享引用的草稿深快照。

---

### entity \{#entity\}

```ts
entity: string;
```

Defined in: [rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts:156](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts#L156)

实体名。

---

### id \{#id\}

```ts
id: `${string}-${string}-${string}-${string}-${string}`;
```

Defined in: [rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts:158](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts#L158)

实体 UUID。

---

### namespace \{#namespace\}

```ts
namespace: string;
```

Defined in: [rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts:154](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-workspace/src/AiaoRxPluginWorkspace.ts#L154)

实体 namespace。
