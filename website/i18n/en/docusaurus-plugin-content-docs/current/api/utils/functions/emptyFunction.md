# emptyFunction()

```ts
function emptyFunction(): void;
```

Defined in: [utils/src/function/emptyFunction.ts:20](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/function/emptyFunction.ts#L20)

空函数，不执行任何操作
常用作默认回调函数或占位符函数

## Returns

`void`

## Examples

```ts
// 用作默认回调函数
function processData(data, callback = emptyFunction) {
  // 处理数据...
  callback();
}
```

```ts
// 用作占位符
const config = {
  onSuccess: emptyFunction,
  onError: emptyFunction
};
```
