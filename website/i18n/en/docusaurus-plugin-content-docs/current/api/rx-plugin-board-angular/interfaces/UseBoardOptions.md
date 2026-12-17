# UseBoardOptions

Defined in: [rx-plugin-board-angular/src/use-board.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L68)

[useBoard](/api/rx-plugin-board-angular/functions/useBoard.md) 的可选参数。

## Properties

### search? \{#search\}

```ts
readonly search?: object;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L72)

板内搜索（US-539 阶段 B）：注入上游全文源（搜索插件实例）。不传则无搜索能力。

#### upstream

```ts
readonly upstream: BoardSearchUpstream;
```

---

### searchUnavailableReason? \{#searchunavailablereason\}

```ts
readonly searchUnavailableReason?: BoardSearchUnavailableReason;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:74](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L74)

搜索不可用时由宿主说明原因。

---

### storage? \{#storage\}

```ts
readonly storage?: UseBoardStorage;
```

Defined in: [rx-plugin-board-angular/src/use-board.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board-angular/src/use-board.ts#L70)

本地记录存储（默认 localStorage；测试注入内存表）。
