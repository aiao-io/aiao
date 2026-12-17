---
sidebar_label: 'DevToolsMessage⟨T⟩'
---

# DevToolsMessage`<T>`

Defined in: [rx-devtools/src/types.ts:89](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L89)

基础消息结构。

## Extended by

- [`BranchesMessage`](/api/rx-devtools/interfaces/BranchesMessage.md)
- [`ClearMessage`](/api/rx-devtools/interfaces/ClearMessage.md)
- [`CreateBranchMessage`](/api/rx-devtools/interfaces/CreateBranchMessage.md)
- [`DbInfoMessage`](/api/rx-devtools/interfaces/DbInfoMessage.md)
- [`DbModelInfoMessage`](/api/rx-devtools/interfaces/DbModelInfoMessage.md)
- [`DeleteBranchMessage`](/api/rx-devtools/interfaces/DeleteBranchMessage.md)
- [`DisconnectAiaoRxMessage`](/api/rx-devtools/interfaces/DisconnectAiaoRxMessage.md)
- [`DisconnectAiaoRxResultMessage`](/api/rx-devtools/interfaces/DisconnectAiaoRxResultMessage.md)
- [`EntityDataMessage`](/api/rx-devtools/interfaces/EntityDataMessage.md)
- [`EventMessage`](/api/rx-devtools/interfaces/EventMessage.md)
- [`GetBranchesMessage`](/api/rx-devtools/interfaces/GetBranchesMessage.md)
- [`HandshakeAckMessage`](/api/rx-devtools/interfaces/HandshakeAckMessage.md)
- [`HandshakeMessage`](/api/rx-devtools/interfaces/HandshakeMessage.md)
- [`InspectDbMessage`](/api/rx-devtools/interfaces/InspectDbMessage.md)
- [`PingMessage`](/api/rx-devtools/interfaces/PingMessage.md)
- [`QueryEntityMessage`](/api/rx-devtools/interfaces/QueryEntityMessage.md)
- [`SwitchBranchMessage`](/api/rx-devtools/interfaces/SwitchBranchMessage.md)

## Type Parameters

| Type Parameter                    | Default type |
| --------------------------------- | ------------ |
| <a id="type-parameter-t"></a> `T` | `unknown`    |

## Properties

### direction \{#direction\}

```ts
direction: MessageDirection;
```

Defined in: [rx-devtools/src/types.ts:91](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L91)

---

### payload \{#payload\}

```ts
payload: T;
```

Defined in: [rx-devtools/src/types.ts:93](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L93)

---

### sequence \{#sequence\}

```ts
sequence: number;
```

Defined in: [rx-devtools/src/types.ts:95](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L95)

---

### source \{#source\}

```ts
source: '@aiao/rx-devtools';
```

Defined in: [rx-devtools/src/types.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L90)

---

### tabId? \{#tabid\}

```ts
tabId?: number;
```

Defined in: [rx-devtools/src/types.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L96)

---

### timestamp \{#timestamp\}

```ts
timestamp: number;
```

Defined in: [rx-devtools/src/types.ts:94](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L94)

---

### type \{#type\}

```ts
type: MessageType;
```

Defined in: [rx-devtools/src/types.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/types.ts#L92)
