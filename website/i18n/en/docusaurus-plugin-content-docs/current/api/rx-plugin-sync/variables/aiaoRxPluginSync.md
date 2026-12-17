# aiaoRxPluginSync

```ts
const aiaoRxPluginSync: Plugin<AiaoRxPluginSyncOptions>;
```

Defined in: [rx-plugin-sync/src/plugin.ts:198](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/plugin.ts#L198)

同步插件工厂。

## Param

**db**

宿主实例

## Example

```ts
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';

// 顺序随意：宿主按 `inject` 拓扑排序，历史插件一定先装完。
rx.use(aiaoRxPluginSync);
rx.use(aiaoRxPluginHistory);
```
