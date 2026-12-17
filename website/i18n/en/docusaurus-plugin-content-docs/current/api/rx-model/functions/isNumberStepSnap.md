# isNumberStepSnap()

```ts
function isNumberStepSnap(next, typed, step?): boolean;
```

Defined in: [rx-model/src/number-input.utils.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/number-input.utils.ts#L19)

判断一次数字提交是否只是把输入值吸附到步长格上。

## Parameters

| Parameter | Type               | Default value | Description                                   |
| --------- | ------------------ | ------------- | --------------------------------------------- |
| `next`    | `number` \| `null` | `undefined`   | 提交后的值                                    |
| `typed`   | `number` \| `null` | `undefined`   | 提交前输入的值（控件当前的值）                |
| `step?`   | `number`           | `1`           | 步长，缺省 1（ui-sdk NumberInput 的缺省步长） |

## Returns

`boolean`

两端都有值、不相等且相差不到一个步长时为 `true`
