# get_switch_version_actions()

```ts
function get_switch_version_actions(changes, isPatch, actions?): SwitchVersionActions;
```

Defined in: [rx-plugin-history/src/switch-branch-actions.ts:255](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-history/src/switch-branch-actions.ts#L255)

**`Internal`**

把一串变更折叠成切换版本要落的增删改。

## Parameters

| Parameter  | Type                                                                 | Description                                              |
| ---------- | -------------------------------------------------------------------- | -------------------------------------------------------- |
| `changes`  | [`AiaoRxChange`](/api/rx/classes/AiaoRxChange.md)[]                  | 需要计算的变更；按 `id` 排序，正向从小到大、逆向从大到小 |
| `isPatch`  | `boolean`                                                            | `true` 正向应用 `patch`，`false` 逆向应用 `inversePatch` |
| `actions?` | [`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md) | 叠加到的已有结果；缺省新建                               |

## Returns

[`SwitchVersionActions`](/api/rx/interfaces/SwitchVersionActions.md)

折叠后的增删改

## Remarks

导出给 `@aiao/rx-plugin-working-tree` 的只读检出位：提交视图把提交里的变更单元编好号交给这里逆向折叠，
与切分支、对比用同一份规则。
