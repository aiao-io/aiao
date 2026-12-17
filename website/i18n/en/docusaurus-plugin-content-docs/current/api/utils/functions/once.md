# once()

```ts
function once<F>(func): F;
```

Defined in: [utils/src/function/once.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/function/once.ts#L29)

创建一个只执行一次的函数，后续调用将返回第一次执行的结果
适用于初始化函数、资源加载等只需要执行一次的场景

## Type Parameters

| Type Parameter                                              | Description                        |
| ----------------------------------------------------------- | ---------------------------------- |
| <a id="type-parameter-f"></a> `F` _extends_ () => `unknown` | 被包装的函数类型，必须是无参数函数 |

## Parameters

| Parameter | Type | Description              |
| --------- | ---- | ------------------------ |
| `func`    | `F`  | 需要限制只执行一次的函数 |

## Returns

`F`

包装后的函数，与原函数类型相同

## Examples

```ts
// 基础用法
const initialize = once(() => {
  console.log('初始化');
  return '完成';
});
initialize(); // 输出 '初始化' 并返回 '完成'
initialize(); // 直接返回 '完成'，不执行函数体
```

```ts
// 带返回值的场景
const getConfig = once(() => {
  return fetch('/config').then(res => res.json());
});
// 多次调用只会发起一次请求
getConfig();
getConfig();
**注意：** 该实现仅支持无参数函数，如需处理带参数的函数，请使用其他实现
**注意：** 第一次执行的结果会被缓存，后续调用返回相同结果
**注意：** 函数执行期间被同步重入时不会再执行，重入调用返回 `undefined`（结果尚未产生）；
函数同步抛错时不缓存，下一次调用重新执行
```
