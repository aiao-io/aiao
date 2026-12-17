# sanitizePreferences()

```ts
function sanitizePreferences(raw, defaults, constraints?, pinnedWidgets?): AdminPreferences;
```

Defined in: [rx-admin/src/preferences/merge.ts:165](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/preferences/merge.ts#L165)

按默认树的形状清洗任意输入：丢弃未知键，类型不符或越界的叶子回到默认值，
数值按约束夹取，部件顺序补全为完整排列。永不抛错。旧版本的形状先升级再清洗（见 `upgradeLegacyShape`）。

## Parameters

| Parameter        | Type                                                                           | Default value    | Description                                                    |
| ---------------- | ------------------------------------------------------------------------------ | ---------------- | -------------------------------------------------------------- |
| `raw`            | `unknown`                                                                      | `undefined`      | 待清洗的输入（来自存储、导入或补丁合并结果）。                 |
| `defaults`       | [`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)             | `undefined`      | 默认树，决定形状与回退值；其部件顺序里的自定义部件视为已登记。 |
| `constraints?`   | [`PreferenceConstraints`](/api/rx-admin/type-aliases/PreferenceConstraints.md) | `{}`             | 叶子约束。                                                     |
| `pinnedWidgets?` | readonly `string`[]                                                            | `PINNED_WIDGETS` | 不可隐藏的部件，缺省只有设置入口。                             |

## Returns

[`AdminPreferences`](/api/rx-admin/interfaces/AdminPreferences.md)

完整合法的偏好树。
