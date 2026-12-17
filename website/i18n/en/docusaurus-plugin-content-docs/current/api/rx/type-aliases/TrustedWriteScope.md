# TrustedWriteScope

```ts
type TrustedWriteScope = object;
```

Defined in: [rx/src/trusted-write/trusted-write-scope.ts:69](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/trusted-write/trusted-write-scope.ts#L69)

作用域对象：适配器实例或事务执行器。

## Remarks

故意宽到 `object`：核心包不该为了一个 WeakMap 的键去 import 适配器类型，那会把
`rx-adapter.ts → working-tree → rx-adapter.ts` 的环从「类型擦除后消失」变成真环。
