---
sidebar_label: 'Result⟨T, ErrorDataType⟩'
---

# Result`<T, ErrorDataType>`

```ts
type Result<T, ErrorDataType> = XOR<SuccessResult<T>, ErrorResult<ErrorDataType>>;
```

Defined in: [utils/src/type-definition/result-types.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/type-definition/result-types.ts#L14)

成功数据与错误数据互斥的结果类型。

## Type Parameters

| Type Parameter                                            | Default type |
| --------------------------------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T`                         | `unknown`    |
| <a id="type-parameter-errordatatype"></a> `ErrorDataType` | `unknown`    |
