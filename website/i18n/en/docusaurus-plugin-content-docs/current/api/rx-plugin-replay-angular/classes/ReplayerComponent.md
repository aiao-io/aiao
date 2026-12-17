# ReplayerComponent

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:50](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L50)

会话回放组件：在组件内的一个 `div` 上挂核心的 `mountReplayer`，输入变化走 `update()`，销毁时 `destroy()`。

## Remarks

与 React / Vue 的 `Replayer` 同一组输入 / 输出 / 命令（contracts/replayer-component.md §3），由 parity 用例保证。
只在浏览器渲染后挂载（`afterNextRender`），SSR 下不碰 DOM；`rrweb` 在核心视图里按需 `import()`，挂载之前不进包。

## Example

```html
<ao-replayer (aoCommitRestore)="onRestore($event)" [replay]="rx.replay" [sessionId]="sessionId" #replayer />
<button (click)="replayer.play()">播放</button>
```

## Constructors

### Constructor

```ts
new ReplayerComponent(): ReplayerComponent;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L75)

#### Returns

`ReplayerComponent`

## Properties

### aoCommitRestore \{#aocommitrestore\}

```ts
readonly aoCommitRestore: OutputEmitterRef<ReplayerCommitRestoreEvent>;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:73](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L73)

点 commit 标记后的恢复结果（成功、四种拒绝或抛错）。

---

### aoTimeChange \{#aotimechange\}

```ts
readonly aoTimeChange: OutputEmitterRef<number>;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:71](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L71)

播放 / 跳转导致回放时刻变化（ms）。

---

### initialTime \{#initialtime\}

```ts
readonly initialTime: InputSignal<number | undefined>;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L68)

加载完成后落到的时刻（相对会话起点的 ms，默认 0）；之后再改等价于 `seek()`。

---

### replay \{#replay\}

```ts
readonly replay: InputSignal<ReplayManager>;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:64](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L64)

录制门面（`rx.replay`）。换实例会重新加载。

---

### sessionId \{#sessionid\}

```ts
readonly sessionId: InputSignal<string>;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L66)

要回放的会话。换会话会重新加载，不重建组件。

## Methods

### pause() \{#pause\}

```ts
pause(): void;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:112](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L112)

暂停；加载完成前调用是空操作。

#### Returns

`void`

---

### play() \{#play\}

```ts
play(): void;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:107](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L107)

播放；加载完成前调用是空操作。

#### Returns

`void`

---

### seek() \{#seek\}

```ts
seek(timeMs): void;
```

Defined in: [rx-plugin-replay-angular/src/replayer.component.ts:117](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-replay-angular/src/replayer.component.ts#L117)

跳到相对会话起点的 `timeMs`；加载完成前调用会记下目标时刻。

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `timeMs`  | `number` |

#### Returns

`void`
