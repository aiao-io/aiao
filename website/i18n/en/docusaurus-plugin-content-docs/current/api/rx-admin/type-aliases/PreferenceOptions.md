# PreferenceOptions

```ts
type PreferenceOptions =
  | readonly PreferenceOption[]
  | {
      source: PreferenceOptionSource;
    };
```

Defined in: [rx-admin/src/preferences/schema/types.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L23)

选项：静态列表，或指向运行时来源。
