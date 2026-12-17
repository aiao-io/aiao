# ResolvedControl

```ts
type ResolvedControl =
  | {
      kind: 'switch';
    }
  | {
      kind: 'select';
      options: ResolvedOption[];
    }
  | {
      kind: 'segmented';
      options: ResolvedOption[];
    }
  | {
      kind: 'cards';
      options: ResolvedOption[];
      preview: PreferencePreview;
    }
  | {
      kind: 'number';
      max: number;
      min: number;
      nullable: boolean;
      step: number;
      unit?: string;
    }
  | {
      kind: 'text';
      placeholder?: string;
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

Defined in: [rx-admin/src/preferences/drawer-model.ts:22](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/drawer-model.ts#L22)

已解析选项文案的控件，三端按 `kind` 渲染。
