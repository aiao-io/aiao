# ScopedSyncIdentitySource

Defined in: [rx-plugin-sync/src/scoped-sync.ts:23](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L23)

能报告「本地库该绑定给谁」的远端适配器

## Remarks

实现了它的适配器，同步插件在第一次与远端交换数据时把本地库绑定到它报告的身份，之后身份变了就停止同步。
必须与适配器的 `callerIdentity()` 同一编码：同一个令牌只能有一个身份。

## Methods

### syncIdentity() \{#syncidentity\}

```ts
syncIdentity(): Promise<AiaoRxIdentity>;
```

Defined in: [rx-plugin-sync/src/scoped-sync.ts:25](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-sync/src/scoped-sync.ts#L25)

当前调用者的身份；只读本地已有的会话状态

#### Returns

`Promise`&lt;[`AiaoRxIdentity`](/api/rx/interfaces/AiaoRxIdentity.md)&gt;
