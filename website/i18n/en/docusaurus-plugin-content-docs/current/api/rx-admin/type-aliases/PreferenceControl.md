# PreferenceControl

```ts
type PreferenceControl =
  | {
      kind: 'switch';
    }
  | {
      kind: 'select';
      options: PreferenceOptions;
    }
  | {
      kind: 'segmented';
      nullable?: boolean;
      options: readonly PreferenceOption[];
    }
  | {
      kind: 'cards';
      options: readonly PreferenceOption[];
      preview: PreferencePreview;
    }
  | {
      kind: 'number';
      max: number;
      min: number;
      nullable?: boolean;
      step: number;
      unit?: string;
    }
  | {
      kind: 'text';
      placeholderKey?: string;
    }
  | {
      kind: 'color';
      presets: readonly string[];
    }
  | {
      kind: 'themes';
    }
  | {
      kind: 'widgets';
    }
  | {
      kind: 'shortcuts';
    };
```

Defined in: [rx-admin/src/preferences/schema/types.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/schema/types.ts#L29)

控件。通用控件按种类渲染；`themes` / `widgets` / `shortcuts` 是由外壳数据驱动的专用控件。
