# numberStep()

```ts
function numberStep(value, step): number;
```

Defined in: [utils/src/number/numberStep.ts:30](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/number/numberStep.ts#L30)

将数值向上取整到最接近的步长倍数
常用于表单控件、网格布局等需要按固定间隔取值的场景

## Parameters

| Parameter | Type     | Description              |
| --------- | -------- | ------------------------ |
| `value`   | `number` | 需要取整的数值           |
| `step`    | `number` | 步长间隔，必须为正有限数 |

## Returns

`number`

向上取整后的数值，是step的整数倍

## Throws

step 不是正有限数

## Examples

```ts
numberStep(7, 5); // 返回 10（5的2倍）
```

```ts
numberStep(5, 5); // 返回 5（5的1倍）
```

```ts
numberStep(3.2, 2); // 返回 4（2的2倍）
```

```ts
numberStep(0.28, 0.01); // 返回 0.28（已对齐，不因 0.28 / 0.01 的二进制误差多进一步）
**注意：** value 与 step 按各自的最短十进制写法（`String(n)`）在整数域里计算，
结果与十进制心算一致、不带浮点尾巴；负数同样向上取整（`numberStep(-7, 3)` → -6）；
value 为 NaN / ±Infinity 时原样返回
```
