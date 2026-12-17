# ImportResult

```ts
type ImportResult =
  | {
      ok: true;
    }
  | {
      ok: false;
      reason: 'invalid-json' | 'not-object';
    };
```

Defined in: [rx-admin/src/preferences/store.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/store.ts#L66)

[PreferencesStore.importJson](/api/rx-admin/classes/PreferencesStore.md#importjson) 的结果。
