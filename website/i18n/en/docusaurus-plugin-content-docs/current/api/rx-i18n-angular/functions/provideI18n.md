# provideI18n()

```ts
function provideI18n(runtime): Provider;
```

Defined in: [rx-i18n-angular/src/use-i18n.ts:24](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n-angular/src/use-i18n.ts#L24)

在当前注入器中提供运行时，销毁责任归调用方。

## Parameters

| Parameter | Type                                                                                        | Description                    |
| --------- | ------------------------------------------------------------------------------------------- | ------------------------------ |
| `runtime` | \| [`I18n`](/api/rx-i18n/classes/I18n.md) \| (() => [`I18n`](/api/rx-i18n/classes/I18n.md)) | 已创建的运行时或同步构造工厂。 |

## Returns

`Provider`

Angular provider。
