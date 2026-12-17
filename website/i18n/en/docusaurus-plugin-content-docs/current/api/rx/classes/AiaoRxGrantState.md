# AiaoRxGrantState

Defined in: [rx/src/grants/grant-state.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-state.ts#L37)

授权快照的落库行：单行，主键恒为 RX\_GRANT\_STATE\_ID

## Remarks

「未取到」就是没有这一行；「已取到、一项授权都没有」是 `grants` 为空数组的一行，两者不能混。
一个库属于一个身份（US-035），换身份就是换库，快照不跨库。

不写变更日志（`log: false`）：它是远端授权的本机缓存，不进历史、不推送、不参与撤销。
内容的形状由 `AiaoRxGrants` 读回时校验，读不懂的行按「未取到」处理（判定 fail-closed），下一次设入或刷新覆盖它。

新库随建表建出它；本功能之前建的库由 `connect()` 的系统表补建建出，不升系统 schema 版本。

## Constructors

### Constructor

```ts
new AiaoRxGrantState(): AiaoRxGrantState;
```

#### Returns

`AiaoRxGrantState`

## Properties

### grants \{#grants\}

```ts
grants: unknown;
```

Defined in: [rx/src/grants/grant-state.ts:43](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-state.ts#L43)

规范化后的授权（`AiaoRxGrant[]`），读回时校验

---

### id \{#id\}

```ts
id: string;
```

Defined in: [rx/src/grants/grant-state.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-state.ts#L39)

恒为 RX\_GRANT\_STATE\_ID

---

### source \{#source\}

```ts
source: string;
```

Defined in: [rx/src/grants/grant-state.ts:41](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-state.ts#L41)

快照来源（`AiaoRxGrantSource`），读回时校验

---

### updatedAt \{#updatedat\}

```ts
updatedAt: Date;
```

Defined in: [rx/src/grants/grant-state.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/grants/grant-state.ts#L45)

取得时间
