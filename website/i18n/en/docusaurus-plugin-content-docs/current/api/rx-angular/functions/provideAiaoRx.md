# provideAiaoRx()

```ts
function provideAiaoRx(source): EnvironmentProviders;
```

Defined in: [rx-angular/src/rx.provider.ts:128](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/rx.provider.ts#L128)

配置 Angular 注入器使用的 AiaoRx 实例。

## Parameters

| Parameter | Type                                                           | Description                               |
| --------- | -------------------------------------------------------------- | ----------------------------------------- |
| `source`  | [`AiaoRxSource`](/api/rx-angular/type-aliases/AiaoRxSource.md) | 数据库实例、Promise，或返回二者之一的工厂 |

## Returns

`EnvironmentProviders`

Angular 环境 providers

## Remarks

同步的 source（实例或返回实例的工厂）解析后 `inject(AiaoRx)` 立即可用，与改动前一致。
异步的 source 由本函数一并注册的 `provideAppInitializer` 在 **bootstrap 之前**等完，
因此根注入器下 `inject(AiaoRx)` 依旧是同步的 —— 调用方不必自己写 initializer。

注意 `provideAppInitializer` 只在**根**环境注入器生效。把本函数用在路由级 providers 上时，
异步 source 不会有人替你等，`inject(AiaoRx)` 会抛 NOT\_READY\_MESSAGE；
这种场景请改用 [useAiaoRxOptional](/api/rx-angular/functions/useAiaoRxOptional.md) 并自行处理 loading。

生命周期见 createHolder 的「所有权规则」。

## Example

```typescript
// 同步工厂（最常见）
provideAiaoRx(setup_rx);

// 动态 import：桌面分支不进 web bundle
provideAiaoRx(async () => (await import('./setup_rx_desktop')).default());
```
