# isNumberStepSnap()

```ts
function isNumberStepSnap(next, typed, step?): boolean;
```

Defined in: packages/rx-model/dist/number-input.utils.d.ts:18

判断一次数字提交是否只是把输入值吸附到步长格上。

## Parameters

| Parameter | Type               | Description                                   |
| --------- | ------------------ | --------------------------------------------- |
| `next`    | `number` \| `null` | 提交后的值                                    |
| `typed`   | `number` \| `null` | 提交前输入的值（控件当前的值）                |
| `step?`   | `number`           | 步长，缺省 1（ui-sdk NumberInput 的缺省步长） |

## Returns

`boolean`

两端都有值、不相等且相差不到一个步长时为 `true`
