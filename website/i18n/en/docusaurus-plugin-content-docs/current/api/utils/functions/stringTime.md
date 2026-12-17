# stringTime()

```ts
function stringTime(key, value, config?): string;
```

Defined in: [utils/src/date/stringTime.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/date/stringTime.ts#L16)

将时间数值格式化为带单位的字符串

## Parameters

| Parameter | Type              | Description                             |
| --------- | ----------------- | --------------------------------------- |
| `key`     | keyof `ParseTime` | 时间单位键名，对应 ParseTime 接口的属性 |
| `value`   | `number`          | 时间数值                                |
| `config?` | `ParseTimeConfig` | 可选的配置对象，用于自定义单位名称      |

## Returns

`string`

格式化后的时间字符串，如 "5 天" 或 "3 hours"

## Example

```ts
stringTime('day', 5); // 返回 "5 day"
stringTime('hour', 3, { hour: '小时' }); // 返回 "3 小时"
**注意：** 如果提供 config，会使用配置中的单位名称，否则使用英文键名
**注意：** 此函数主要用于 formatPassTime 等函数的内部实现
```
