# CodeEditor

Defined in: [code-editor-angular/src/code-editor.ts:99](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L99)

CodeEditor Angular 组件

基于 CodeMirror 6 的代码编辑器 Angular 组件，支持多种语言和主题

## Example

```html
<ao-code-editor (aoChange)="onCodeChange($event)" [(ngModel)]="code" language="typescript" theme="dark" />
```

## Implements

- `OnInit`
- `ControlValueAccessor`
- `OnDestroy`
- `OnChanges`

## Constructors

### Constructor

```ts
new CodeEditor(): CodeEditor;
```

#### Returns

`CodeEditor`

## Properties

### \_ariaDisabled \{#_ariadisabled\}

```ts
protected readonly _ariaDisabled: Signal<"true" | null>;
```

Defined in: [code-editor-angular/src/code-editor.ts:202](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L202)

**`Internal`**

宿主元素上的 `aria-disabled`。

未禁用时返回 `null` 让 Angular **移除**属性，而不是写 `aria-disabled="false"`；
理由与 [buildCodeEditorContentAttributes](/api/code-editor/functions/buildCodeEditorContentAttributes.md) 一致。`protected` 是可见性下限 ——
host 绑定表达式读不到 `#` 私有字段。

---

### aoBlur \{#aoblur\}

```ts
aoBlur: OutputEmitterRef<void>;
```

Defined in: [code-editor-angular/src/code-editor.ts:276](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L276)

编辑器失去焦点，同时触发表单 touched。

---

### aoChange \{#aochange\}

```ts
aoChange: OutputEmitterRef<string>;
```

Defined in: [code-editor-angular/src/code-editor.ts:274](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L274)

文档内容变化（外部写入不触发，见 External）。

---

### aoFocus \{#aofocus\}

```ts
aoFocus: OutputEmitterRef<void>;
```

Defined in: [code-editor-angular/src/code-editor.ts:272](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L272)

编辑器获得焦点。

---

### aoLanguageError \{#aolanguageerror\}

```ts
aoLanguageError: OutputEmitterRef<CodeEditorLanguageError>;
```

Defined in: [code-editor-angular/src/code-editor.ts:286](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L286)

语言解析或加载失败。

#### Remarks

CEA-007：这条路径此前只有一条 `console.error`，宿主完全观测不到 ——
拿不到错误、没有重试或降级的机会，用户只看到高亮突然消失。
降级策略不变（清空语言扩展退回纯文本），日志也保留，本事件是**新增的**观测通道。
与 React 的 `onLanguageError` 属性、Vue 的 `language-error` 事件同载荷。

---

### autoFocus \{#autofocus\}

```ts
autoFocus: InputSignalWithTransform<boolean, unknown>;
```

Defined in: [code-editor-angular/src/code-editor.ts:206](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L206)

初始化后立即聚焦编辑器。**仅初始化生效**，后续变更被忽略。

#### Default Value

```ts
false;
```

---

### describedBy \{#describedby\}

```ts
describedBy: InputSignal<string>;
```

Defined in: [code-editor-angular/src/code-editor.ts:214](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L214)

补充说明元素的 id，写成内部 textbox 的 `aria-describedby`。可动态更新。

#### Default Value

```ts
''（空串按「未设置」处理，不产出属性）
```

#### Remarks

属性落在 CodeMirror 的 `.cm-content` 上 —— 承担 `role="textbox"` 的是它，
不是本组件的宿主元素。三端同名同义。

---

### disabled \{#disabled\}

```ts
disabled: InputSignalWithTransform<boolean, unknown>;
```

Defined in: [code-editor-angular/src/code-editor.ts:223](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L223)

禁用编辑（只读且不可聚焦）。可动态更新。

#### Default Value

```ts
false;
```

#### Remarks

与表单的 `setDisabledState()` 是**两条独立来源**，任一为真即禁用。
用 Reactive Forms 时把控件设成 `disabled` 与在模板上写 `[disabled]="true"` 效果一样，
但只解开其中一条不会恢复可编辑 —— 两条都得放开。

---

### highlightWhitespace \{#highlightwhitespace\}

```ts
highlightWhitespace: InputSignalWithTransform<boolean, unknown>;
```

Defined in: [code-editor-angular/src/code-editor.ts:225](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L225)

显示空白字符。可动态更新。

#### Default Value

```ts
false;
```

---

### indentUnit \{#indentunit\}

```ts
indentUnit: InputSignal<string>;
```

Defined in: [code-editor-angular/src/code-editor.ts:227](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L227)

一级缩进使用的字符串。可动态更新。

#### Default Value

```ts
'  '（两个空格，三端一致）
```

---

### indentWithTab \{#indentwithtab\}

```ts
indentWithTab: InputSignalWithTransform<boolean, unknown>;
```

Defined in: [code-editor-angular/src/code-editor.ts:229](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L229)

允许 Tab 键缩进（会牺牲键盘可达性）。可动态更新。

#### Default Value

```ts
false;
```

---

### label \{#label\}

```ts
label: InputSignal<string>;
```

Defined in: [code-editor-angular/src/code-editor.ts:240](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L240)

可访问名称，写成内部 textbox 的 `aria-label`。可动态更新。

#### Default Value

```ts
''（空串按「未设置」处理，不产出属性）
```

#### Remarks

落点与 [CodeEditor.describedBy](#describedby) 相同。

---

### labelledBy \{#labelledby\}

```ts
labelledBy: InputSignal<string>;
```

Defined in: [code-editor-angular/src/code-editor.ts:247](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L247)

承担标签的元素 id，写成内部 textbox 的 `aria-labelledby`。可动态更新。

#### Default Value

```ts
''（空串按「未设置」处理，不产出属性）
```

#### Remarks

落点与 [CodeEditor.describedBy](#describedby) 相同。

---

### language \{#language\}

```ts
language: InputSignal<string>;
```

Defined in: [code-editor-angular/src/code-editor.ts:231](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L231)

语法高亮语言名，取值见 [languages](#languages)；`'plaintext'` 表示不高亮。可动态更新。

#### Default Value

```ts
'sql';
```

---

### languages \{#languages\}

```ts
languages: InputSignal<readonly CodeEditorLanguageDescription[]>;
```

Defined in: [code-editor-angular/src/code-editor.ts:233](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L233)

可选语言列表。可动态更新。

#### Default Value

```ts
SUPPORT_LANGUAGES;
```

---

### lineWrapping \{#linewrapping\}

```ts
lineWrapping: InputSignalWithTransform<boolean, unknown>;
```

Defined in: [code-editor-angular/src/code-editor.ts:249](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L249)

自动换行。可动态更新。

#### Default Value

```ts
false;
```

---

### placeholder \{#placeholder\}

```ts
placeholder: InputSignal<string>;
```

Defined in: [code-editor-angular/src/code-editor.ts:251](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L251)

空文档时显示的占位文本。可动态更新。

#### Default Value

```ts
'';
```

---

### readonly \{#readonly\}

```ts
readonly: InputSignalWithTransform<boolean, unknown>;
```

Defined in: [code-editor-angular/src/code-editor.ts:253](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L253)

只读（仍可聚焦与选择）。可动态更新。

#### Default Value

```ts
false;
```

---

### root \{#root\}

```ts
root: InputSignal<Document | ShadowRoot | undefined>;
```

Defined in: [code-editor-angular/src/code-editor.ts:255](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L255)

CodeMirror 挂载的 DOM 根，用于 Shadow DOM 场景。**仅初始化生效**。

---

### setup \{#setup\}

```ts
setup: InputSignal<CodeEditorSetup>;
```

Defined in: [code-editor-angular/src/code-editor.ts:257](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L257)

预设扩展集；`null` 表示不加载任何预设。可动态更新。

#### Default Value

```ts
'basic';
```

---

### theme \{#theme\}

```ts
theme: InputSignal<CodeEditorTheme>;
```

Defined in: [code-editor-angular/src/code-editor.ts:259](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L259)

主题。可动态更新。

#### Default Value

```ts
'light';
```

---

### value \{#value\}

```ts
value: InputSignal<string>;
```

Defined in: [code-editor-angular/src/code-editor.ts:268](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L268)

文档内容。作为受控输入使用时由外部驱动；与 `ngModel`/`FormControl` 同时使用以表单为准。

#### Default Value

```ts
'';
```

#### Remarks

RV-071：一旦 [writeValue](#writevalue) 被调用过（即宿主绑了 `ngModel` 或
`formControl`），表单即接管值所有权，后续本输入的变更不再覆盖文档；
没有表单指令时仍是单向外部驱动，见 CodeEditor.#formOwnsValue。

## Accessors

### host \{#host\}

#### Get Signature

```ts
get host(): HTMLElement | null;
```

Defined in: [code-editor-angular/src/code-editor.ts:304](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L304)

CodeMirror 挂载所在的宿主元素；未初始化或已销毁时为 `null`。

##### Remarks

Angular 的宿主是 `<ao-code-editor>` 元素本身，React / Vue 是组件渲染出的 `div`——
类型不同但语义一致：「CodeMirror 挂在哪个元素里」。

##### Returns

`HTMLElement` \| `null`

---

### view \{#view\}

#### Get Signature

```ts
get view(): EditorView | null;
```

Defined in: [code-editor-angular/src/code-editor.ts:293](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L293)

底层 CodeMirror `EditorView`；未初始化或已销毁时为 `null`。

##### Remarks

三端命令式面统一为 `view` / `host` / `focus()` / `blur()`（CEA-009）。

##### Returns

`EditorView` \| `null`

## Methods

### \_dispatch\_effects() \{#_dispatch_effects\}

```ts
protected _dispatch_effects(effects): void | undefined;
```

Defined in: [code-editor-angular/src/code-editor.ts:563](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L563)

#### Parameters

| Parameter | Type                                                                           |
| --------- | ------------------------------------------------------------------------------ |
| `effects` | \| `StateEffect`&lt;`unknown`&gt; \| readonly `StateEffect`&lt;`unknown`&gt;[] |

#### Returns

`void` \| `undefined`

---

### \_get\_all\_extensions() \{#_get_all_extensions\}

```ts
protected _get_all_extensions(): Extension[];
```

Defined in: [code-editor-angular/src/code-editor.ts:541](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L541)

#### Returns

`Extension`[]

---

### blur() \{#blur\}

```ts
blur(): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:314](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L314)

移开键盘焦点。未初始化时是空操作。

#### Returns

`void`

---

### focus() \{#focus\}

```ts
focus(): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:309](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L309)

把键盘焦点交给编辑器。未初始化时是空操作。

#### Returns

`void`

---

### ngOnChanges() \{#ngonchanges\}

```ts
ngOnChanges(changes): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L352)

A callback method that is invoked immediately after the
default change detector has checked data-bound properties
if at least one has changed, and before the view and content
children are checked.

#### Parameters

| Parameter | Type                                                         | Description             |
| --------- | ------------------------------------------------------------ | ----------------------- |
| `changes` | \{ \[`propName`: `string`\]: `SimpleChange`&lt;`any`&gt;; \} | The changed properties. |

#### Returns

`void`

#### Implementation of

`OnChanges.ngOnChanges`

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:407](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L407)

A callback method that performs custom clean-up, invoked immediately
before a directive, pipe, or service instance is destroyed.

#### Returns

`void`

#### Implementation of

`OnDestroy.ngOnDestroy`

---

### ngOnInit() \{#ngoninit\}

```ts
ngOnInit(): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:318](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L318)

A callback method that is invoked immediately after the
default change detector has checked the directive's
data-bound properties for the first time,
and before any of the view or content children have been checked.
It is invoked only once when the directive is instantiated.

#### Returns

`void`

#### Implementation of

`OnInit.ngOnInit`

---

### registerOnChange() \{#registeronchange\}

```ts
registerOnChange(fn): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:444](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L444)

#### Parameters

| Parameter | Type                | Description                       |
| --------- | ------------------- | --------------------------------- |
| `fn`      | (`value`) => `void` | The callback function to register |

#### Returns

`void`

#### Description

Registers a callback function that is called when the control's value
changes in the UI.

This method is called by the forms API on initialization to update the form
model when values propagate from the view to the model.

When implementing the `registerOnChange` method in your own value accessor,
save the given function so your class calls it at the appropriate time.

#### Usage Notes

### Store the change function

The following example stores the provided function as an internal method.

```ts
registerOnChange(fn: (_: any) => void): void {
  this._onChange = fn;
}
```

When the value changes in the UI, call the registered
function to allow the forms API to update itself:

```ts
host: {
   '(change)': '_onChange($event.target.value)'
}
```

#### Implementation of

`ControlValueAccessor.registerOnChange`

---

### registerOnTouched() \{#registerontouched\}

```ts
registerOnTouched(fn): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:448](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L448)

#### Parameters

| Parameter | Type         | Description                       |
| --------- | ------------ | --------------------------------- |
| `fn`      | () => `void` | The callback function to register |

#### Returns

`void`

#### Description

Registers a callback function that is called by the forms API on initialization
to update the form model on blur.

When implementing `registerOnTouched` in your own value accessor, save the given
function so your class calls it when the control should be considered
blurred or "touched".

#### Usage Notes

### Store the callback function

The following example stores the provided function as an internal method.

```ts
registerOnTouched(fn: any): void {
  this._onTouched = fn;
}
```

On blur (or equivalent), your class should call the registered function to allow
the forms API to update itself:

```ts
host: {
   '(blur)': '_onTouched()'
}
```

#### Implementation of

`ControlValueAccessor.registerOnTouched`

---

### setDisabledState() \{#setdisabledstate\}

```ts
setDisabledState(isDisabled): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:458](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L458)

表单侧的禁用开关，由 Angular Forms 调用。

#### Parameters

| Parameter    | Type      |
| ------------ | --------- |
| `isDisabled` | `boolean` |

#### Returns

`void`

#### Remarks

只写 CodeEditor.#formDisabled 这一条来源；模板上的
`[disabled]` 输入是另一条独立来源，两者取或，见 CodeEditor.#effectiveDisabled。

#### Implementation of

`ControlValueAccessor.setDisabledState`

---

### setExtensions() \{#setextensions\}

```ts
setExtensions(value): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:475](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L475)

装入消费者自己的 CodeMirror 扩展。

#### Parameters

| Parameter | Type          | Description                                                        |
| --------- | ------------- | ------------------------------------------------------------------ |
| `value`   | `Extension`[] | 本次要生效的扩展；**整体替换**上一次传入的那批，传 `[]` 即全部撤下 |

#### Returns

`void`

#### Remarks

CEA-003：早先这里发的是全局 `StateEffect.reconfigure.of(value)`，
它替换的是**整棵扩展树** —— 一次调用就清掉 updateListener、全部 Compartment、
主题、语言与 a11y 属性，名字叫「设置扩展」，实际是「摧毁编辑器配置」。
现在只重配 CodeEditor.#userExtensionsConf 这一个专属槽，
组件自身的配置与消费者的扩展互不影响。

---

### setLanguage() \{#setlanguage\}

```ts
setLanguage(lang): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:492](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L492)

命令式地（重新）应用语言配置。

#### Parameters

| Parameter | Type     | Description                                   |
| --------- | -------- | --------------------------------------------- |
| `lang`    | `string` | 语言名或别名；空串与 `'plaintext'` 表示不高亮 |

#### Returns

`void`

#### Remarks

**无条件重新加载**，即使解析结果与当前生效的完全一致 —— 这是宿主换掉了同名描述
背后的 loader 实现时的显式重载入口，`language` 输入做不到（它走的是
CodeEditor.#syncLanguage 里的等价性判断，CEA-006，不会重复加载）。
日常切换语言应当改 `language` 输入。

解析失败时清空语言扩展退回纯文本，并经 [CodeEditor.aoLanguageError](#aolanguageerror) 报告。

---

### writeValue() \{#writevalue\}

```ts
writeValue(value): void;
```

Defined in: [code-editor-angular/src/code-editor.ts:427](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/code-editor-angular/src/code-editor.ts#L427)

`ControlValueAccessor` 的写入入口，由 Angular Forms 调用。

#### Parameters

| Parameter | Type      | Description                                        |
| --------- | --------- | -------------------------------------------------- |
| `value`   | `unknown` | `null` / `undefined` 规整成空串；`string` 原样写入 |

#### Returns

`void`

#### Throws

TypeError 收到其他类型时立即抛出，错误信息含包名与实际类型

#### Remarks

CEA-005：签名此前写成 `string | null`，但 CVA 的契约是 `any` —— Angular
**不做**运行时校验，`FormControl` 里放什么就原样送到这里。类型标注只骗过了编译期。
于是 `FormControl(42)` 在初始化前进 `#pendingValue`、在 `EditorState.create` 处炸，
初始化后又在 `computeMinimalDocumentChange` 处炸 —— 同一个错误配置，两个时机两种错，
且都指不回 `writeValue`。现在两个时机抛同一个错，且直接点名包与类型。

#### Implementation of

`ControlValueAccessor.writeValue`
