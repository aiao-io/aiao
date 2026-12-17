# AiaoRxEntityChangeDirective

Defined in: [rx-angular/src/rx-change-detector.directive.ts:61](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/rx-change-detector.directive.ts#L61)

AiaoRx 实体变化指令
如果你使用了 `changeDetection: ChangeDetectionStrategy.OnPush`
那么正在输入的变化不会触发 angular 渲染机制，使用这个指令可以实现实时渲染

## Example

当修改实体时，需要在多个地方预览修改变化时，可以使用这个指令

```html
<!-- 每次 patch 都立即重渲染 -->
<div [rxChangeDetector]="todo">{{ todo.title }}</div>

<!-- 输入停止 200ms 后才重渲染 -->
<div [debounceTime]="200" [rxChangeDetector]="todo">{{ todo.title }}</div>
```

## Remarks

`debounceTime` 与 `auditTime` 单位均为毫秒，默认 `0`；
两者同时设置时**串联**生效，顺序为 `debounceTime → auditTime`（RAN-015）。

只有**正有限值**才会挂入管道：`0`（默认）、负值、`NaN`、`Infinity` 一律视为
禁用对应 operator。两个窗口都禁用时 patch 同步透传，OnPush 视图能在当前
变更周期内完成 `markForCheck`（RAN-011）。

## Constructors

### Constructor

```ts
new AiaoRxEntityChangeDirective(): AiaoRxEntityChangeDirective;
```

Defined in: [rx-angular/src/rx-change-detector.directive.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/rx-change-detector.directive.ts#L92)

#### Returns

`AiaoRxEntityChangeDirective`

## Properties

### auditTime \{#audittime\}

```ts
readonly auditTime: InputSignal<number>;
```

Defined in: [rx-angular/src/rx-change-detector.directive.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/rx-change-detector.directive.ts#L90)

采样窗口，**单位毫秒**。默认 `0` 表示不采样。

#### Remarks

语义同 RxJS `auditTime`：窗口内只放行最后一个值，可为持续输入提供稳定的刷新节流。
与 [debounceTime](#debouncetime) 同时设置时两者**串联**，管道顺序为 `debounceTime → auditTime`。

仅正有限值生效；`0`、负值、`NaN`、`Infinity` 表示不挂入该 operator（RAN-011）。

---

### debounceTime \{#debouncetime\}

```ts
readonly debounceTime: InputSignal<number>;
```

Defined in: [rx-angular/src/rx-change-detector.directive.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/rx-change-detector.directive.ts#L79)

防抖窗口，**单位毫秒**。默认 `0` 表示不防抖（每次 patch 都同步触发一次变更检测）。

#### Remarks

语义同 RxJS `debounceTime`：安静满该时长才放行，持续输入期间不触发渲染。
与 [auditTime](#audittime) 同时设置时两者**串联**（先 debounce 再 audit），不是二选一。

仅正有限值生效；`0`、负值、`NaN`、`Infinity` 表示不挂入该 operator（RAN-011）。

---

### rxChangeDetector \{#rxchangedetector\}

```ts
readonly rxChangeDetector: InputSignal<any>;
```

Defined in: [rx-angular/src/rx-change-detector.directive.ts:68](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-angular/src/rx-change-detector.directive.ts#L68)

要监听的实体实例。为 `undefined` 时不建立订阅（可安全地绑定尚未加载的实体）。
