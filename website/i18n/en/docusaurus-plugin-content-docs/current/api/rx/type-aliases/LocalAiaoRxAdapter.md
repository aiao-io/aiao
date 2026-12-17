# LocalAiaoRxAdapter

```ts
type LocalAiaoRxAdapter = IAiaoRxAdapter & AiaoRxAdapterLocalBase;
```

Defined in: [rx/src/rx-adapter.ts:366](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-adapter.ts#L366)

本地适配器的完整形态：接口契约 + 本地基类能力。

## Remarks

`localAdapter$` 这一支发出的对象同时满足两者，调用方也总是两边的成员混着用，
因此「交集」才是这条链上的真实类型，而不是某一半。

给它一个名字而不是在每处签名里重抄 `IAiaoRxAdapter & AiaoRxAdapterLocalBase`，除了少抄
二十遍，还有一条编译期的硬理由：这个交集会经**推断**出来的返回类型跨包传播，而匿名
交集在下游包做声明发射时没法经 `@aiao/rx` 命名——`@aiao/source` 条件把裸说明符解析
到 `src/index.ts`，发射器于是退回一条指向 `packages/rx/src/` 的相对路径，把核心包源码
拽进下游的编译程序（ng-packagr 给每个入口点强制 `rootDir`，当场判 TS6059）。具名别名
让发射器有一个可经 barrel 命名的符号，逃逸不再发生。
