# AiaoRxSystemActivationContext

Defined in: [rx/src/rx-plugin-system.ts:48](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L48)

既有库引导跑完、连接交还给调用方之前的上下文

## Remarks

只带适配器一件东西，因为贡献方在这个时点**已经能拿到别的一切**：它握着造它的那个 `AiaoRx`
实例，`entityManager` / `config` 都是公开成员。适配器拿不到——它是本次 `connect()` 现场
解析出来的那一个实例，而同一个库可以有多个适配器，问 `AiaoRx` 要会问出另一个。

## Properties

### adapter \{#adapter\}

```ts
readonly adapter: AiaoRxAdapterLocalBase;
```

Defined in: [rx/src/rx-plugin-system.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-plugin-system.ts#L50)

本次引导的本地适配器；已建表、已迁移、已 `completeBootstrap()`
