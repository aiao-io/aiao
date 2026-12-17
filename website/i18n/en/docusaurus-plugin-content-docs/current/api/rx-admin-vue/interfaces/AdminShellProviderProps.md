# AdminShellProviderProps

Defined in: [rx-admin-vue/src/types.ts:5](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L5)

[AdminShellProvider](/api/rx-admin-vue/variables/AdminShellProvider.md) 的属性。

## Properties

### shell \{#shell\}

```ts
readonly shell: AdminShell<Component>;
```

Defined in: [rx-admin-vue/src/types.ts:11](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin-vue/src/types.ts#L11)

由 `createAdminShell` 创建的外壳，图标类型为 Vue 组件。
挂载期间不可替换（需要替换时给 Provider 加 `key` 重建）；外壳内部是带 `#private` 字段的类实例，
不要放进 `ref()` / `reactive()`（深层代理读不到私有字段），需要响应式持有时用 `shallowRef` 或 `markRaw`。
