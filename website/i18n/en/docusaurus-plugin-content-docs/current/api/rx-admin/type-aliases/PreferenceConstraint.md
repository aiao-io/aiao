# PreferenceConstraint

```ts
type PreferenceConstraint =
  | {
      kind: 'enum';
      nullable?: boolean;
      values: readonly string[];
    }
  | {
      kind: 'number';
      max?: number;
      min?: number;
      nullable?: boolean;
    }
  | {
      kind: 'pattern';
      normalize?: (value) => string | undefined;
      pattern: RegExp;
    };
```

Defined in: [rx-admin/src/preferences/merge.ts:7](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/merge.ts#L7)

叶子取值约束，由偏好 schema 派生。
