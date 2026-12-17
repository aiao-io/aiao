# MSTime

```ts
type MSTime = `${number}` | `${number}${MSUnitAnyCase}` | `${number} ${MSUnitAnyCase}`;
```

Defined in: [utils/src/date/msTimeToMilliseconds.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/utils/src/date/msTimeToMilliseconds.ts#L91)

`ms` 时间字符串。

结构上与 `ms@3` 回合的 `ms.StringValue` 等价，但不引用 `ms` 包的类型导出：
ms@2.1.3 不随包自带声明，utils 的 package.json 也没把 `@types/ms` 列为依赖，
工作区里能编译只是因为根目录的同名 devDependency 全局兜底。一旦把 `ms.StringValue`
原样写进公开类型，发布的 `.d.ts` 就会要求独立消费者自己装 `@types/ms`，
strict + skipLibCheck=false 时报 TS7016（RV-078）。这里自建同形状类型打断这条依赖，
字面量集合覆盖的输入与原类型、与 `ms()` 实际能解析的字符串保持一致，
对现有调用方是透明替换。
