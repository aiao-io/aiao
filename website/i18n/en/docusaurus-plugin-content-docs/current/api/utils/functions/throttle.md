# throttle()

```ts
function throttle<Func>(func, timeFrame): (this, ...args) => void;
```

Defined in: [utils/src/function/throttle.ts:32](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/function/throttle.ts#L32)

创建一个节流函数，确保函数在指定时间间隔内最多执行一次
与防抖不同，节流会定期执行函数，而非等待最后一次调用后执行，适用于限制高频事件（如滚动、调整大小）的触发频率

## Type Parameters

| Type Parameter                                                                                            | Description      |
| --------------------------------------------------------------------------------------------------------- | ---------------- |
| <a id="type-parameter-func"></a> `Func` _extends_ [`AnyFunction`](/api/utils/type-aliases/AnyFunction.md) | 被节流的函数类型 |

## Parameters

| Parameter   | Type     | Description                                |
| ----------- | -------- | ------------------------------------------ |
| `func`      | `Func`   | 需要节流的函数                             |
| `timeFrame` | `number` | 时间间隔（毫秒），在此期间函数最多执行一次 |

## Returns

节流后的函数

(`this`, ...`args`) => `void`

## Examples

```ts
// 基础用法
const handleScroll = throttle(() => {
  console.log('滚动位置:', window.scrollY);
}, 100);
window.addEventListener('scroll', handleScroll);
```

```ts
// 带参数和this上下文
const logger = {
  prefix: 'Log:',
  log: throttle(function(message: string) {
    console.log(this.prefix, message);
  }, 200)
};
logger.log('Hello');
logger.log('World'); // 200ms内只会执行一次
**注意：** 节流函数会忽略在时间间隔内的调用，不累积执行
**注意：** 首次调用会立即执行，之后按时间间隔限制
**注意：** 函数执行期间同步重入的调用同样被节流；函数同步抛错时不占用时间窗，下一次调用照常执行
**警告：** 确保timeFrame为正整数，否则可能导致意外行为
```
