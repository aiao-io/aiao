# ExternalNotifyGateRequest

Defined in: [rx-plugin-working-tree/src/working-tree/external-notify-gate.ts:29](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/external-notify-gate.ts#L29)

一次外部更新通知的判定输入

## Remarks

**没有列集**：通知说的是「这张表被外部改了」，改了哪几列本来就无从得知。矩阵对
`notify_external_update` 也不看列——行 11 在版本化目标上是无条件拒绝，
[gateExternalNotify](/api/rx-plugin-working-tree/functions/gateExternalNotify.md) 因此只需要凑一个合法值送进去。

## Properties

### capabilityEnabled \{#capabilityenabled\}

```ts
readonly capabilityEnabled: boolean;
```

Defined in: [rx-plugin-working-tree/src/working-tree/external-notify-gate.ts:37](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/external-notify-gate.ts#L37)

这个数据库启用提交能力了吗

---

### entityName \{#entityname\}

```ts
readonly entityName: string;
```

Defined in: [rx-plugin-working-tree/src/working-tree/external-notify-gate.ts:31](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/external-notify-gate.ts#L31)

被通知的实体名；出现在拒绝信息里

---

### targetClass \{#targetclass\}

```ts
readonly targetClass: "system" | "versioned" | "untracked";
```

Defined in: [rx-plugin-working-tree/src/working-tree/external-notify-gate.ts:34](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/external-notify-gate.ts#L34)

该实体所属的表类别
