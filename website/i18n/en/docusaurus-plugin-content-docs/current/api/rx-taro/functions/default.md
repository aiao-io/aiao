# default()

```ts
function default(ctx): void;
```

Defined in: [rx-taro/src/index.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-taro/src/index.ts#L95)

**`Experimental`**

Taro 插件：把 adapter 的构建前提（glue 去 `import.meta.url`、wasm 发进代码包、抖音绑定真实全局对象）
追加进 `compiler.vitePlugins`，组装方式同 `@aiao/rx-taro/vite` 的 `miniProgramVitePlugins`。

只经 `modifyRunnerOpts` 改配置：它在 runner 启动前被 await；`modifyViteConfig` 不被 await，排在异步插件之后会与
vite 读配置赛跑。平台不是 `weapp` / `tt`、或编译器不是 vite 时构建期直接失败。构建目标只替换 Taro 写死的 `es6`。

## Parameters

| Parameter | Type                                                                | Description           |
| --------- | ------------------------------------------------------------------- | --------------------- |
| `ctx`     | [`TaroPluginContext`](/api/rx-taro/interfaces/TaroPluginContext.md) | Taro 注入的插件上下文 |

## Returns

`void`

## Example

```ts
// config/index.ts
export default defineConfig<'vite'>({
  compiler: 'vite',
  plugins: ['@aiao/rx-taro']
});
```
