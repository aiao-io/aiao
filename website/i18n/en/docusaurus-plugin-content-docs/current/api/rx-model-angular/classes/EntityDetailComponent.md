# EntityDetailComponent

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:125](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L125)

Tab 式实体详情组件：基础表单 Tab + 每个一对多/多对多关系一个表格 Tab；
create 模式先生成内存草稿实体，校验通过并保存时才落库；
edit 模式按 `entityId`（路由输入或 DIALOG_DATA）从 Repository 加载实例，保存时内部落库。
关系 Tab 内嵌的实体列表可继续打开子实体详情对话框（套娃），由 `editChain` 阻断环。

## Implements

- `OnDestroy`

## Constructors

### Constructor

```ts
new EntityDetailComponent(): EntityDetailComponent;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:445](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L445)

#### Returns

`EntityDetailComponent`

## Properties

### activeRelationName \{#activerelationname\}

```ts
readonly activeRelationName: Signal<string | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:365](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L365)

当前活动关系 tab 的 relationName（用于子实体注册关系）

---

### activeTab \{#activetab\}

```ts
readonly activeTab: Signal<DetailTab | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:388](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L388)

---

### activeTabKey \{#activetabkey\}

```ts
readonly activeTabKey: WritableSignal<string>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:383](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L383)

---

### conflictPending \{#conflictpending\}

```ts
protected readonly conflictPending: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:263](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L263)

还有冲突字段待选：保存不可用

---

### conflictView \{#conflictview\}

```ts
protected readonly conflictView: Signal<
  | EntityWriteConflictView
  | null>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:257](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L257)

写入冲突区：没有冲突时为 `null`

---

### creationChain \{#creationchain\}

```ts
readonly creationChain: Signal<string[]>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:352](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L352)

创建链路：当前实体 + 祖先链路，传递给子 entity-list 以阻断循环创建（祖先链路 input 优先，缺省回退 DIALOG_DATA）

---

### creationChainInput \{#creationchaininput\}

```ts
readonly creationChainInput: InputSignal<string[] | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:304](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L304)

祖先创建链路（实体类型 `namespace:name`）的 input，用于阻断循环创建。

#### Remarks

绑定名是 `creationChain`，与 React / Vue 的同名 prop 对齐；同名类成员 `creationChain`
是追加了当前实体之后的有效链路（main 起就公开），所以 input 以别名声明。

---

### delegateSave \{#delegatesave\}

```ts
readonly delegateSave: InputSignal<boolean | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:296](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L296)

委托保存：不创建草稿实体，仅 emit formSubmitted 让调用方处理

---

### dialogTitle \{#dialogtitle\}

```ts
readonly dialogTitle: Signal<string>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:344](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L344)

弹框标题

---

### dirtyChange \{#dirtychange\}

```ts
readonly dirtyChange: OutputEmitterRef<boolean>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:322](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L322)

是否有未保存输入，状态变化时输出。

#### Remarks

未保存输入指表单里还没保存的取值（改回原值就不算），以及关系页签里嵌套列表报告的同类输入与本地草稿；
判定在 `@aiao/rx-model` 的 `EntityDirtyTracker`。表单在 `change`（失焦或回车）时才提交取值。
保存成功、把输入交给宿主（`formSubmitted`）、取消，以及编辑目标换了（旧目标上的输入随表单一起作废）都回到 `false`；
销毁时仍是 `true` 就在 `ngOnDestroy` 里补发 `false`。实体列表据此汇总成自己的 `dirtyChange`。

---

### draftEntitySignal \{#draftentitysignal\}

```ts
readonly draftEntitySignal: WritableSignal<EntityInstance | null>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:331](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L331)

暴露草稿实体给模板（关系 tab 的 entity-list 需要）

---

### draftFormData \{#draftformdata\}

```ts
readonly draftFormData: WritableSignal<EntityFormData>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:328](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L328)

当前表单编辑数据（create 模式下跟踪用户输入）

---

### editChain \{#editchain\}

```ts
readonly editChain: Signal<string[]>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:362](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L362)

已打开详情对话框的记录 id 栈（input 优先，缺省回退 DIALOG_DATA，含当前记录），关系 tab 列表据此阻断无限套娃

---

### editChainInput \{#editchaininput\}

```ts
readonly editChainInput: InputSignal<string[] | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:290](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L290)

已打开详情对话框的记录 id 栈（含当前记录）的 input。

#### Remarks

绑定名是 `editChain`，与 React / Vue 的同名 prop 对齐；同名类成员 `editChain`
是 input 与 DIALOG_DATA 合并后的有效值（main 起就公开），所以 input 以别名声明。

---

### entityId \{#entityid\}

```ts
readonly entityId: InputSignal<string | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:271](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L271)

---

### fieldChanged \{#fieldchanged\}

```ts
readonly fieldChanged: OutputEmitterRef<FormFieldChangeEvent>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:310](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L310)

---

### fixedFormData \{#fixedformdata\}

```ts
readonly fixedFormData: InputSignal<EntityFormData | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:293](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L293)

预填充的外键数据（不可编辑），用于级联新增场景

---

### formCancelled \{#formcancelled\}

```ts
readonly formCancelled: OutputEmitterRef<void>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:309](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L309)

---

### formCreated \{#formcreated\}

```ts
readonly formCreated: OutputEmitterRef<string>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:308](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L308)

新记录实际保存成功后，返回记录 ID。

---

### formData \{#formdata\}

```ts
readonly formData: InputSignal<EntityFormData | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:279](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L279)

---

### formErrors \{#formerrors\}

```ts
readonly formErrors: WritableSignal<FormValidationResult | null>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:334](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L334)

校验错误面板：最近一次提交的校验结果（React/Vue 同语义，US-104）。

---

### formFields \{#formfields\}

```ts
readonly formFields: InputSignal<FormFieldConfig[] | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:278](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L278)

---

### formMode \{#formmode\}

```ts
readonly formMode: InputSignal<FormMode | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:280](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L280)

---

### formSubmitted \{#formsubmitted\}

```ts
readonly formSubmitted: OutputEmitterRef<EntityFormData>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:306](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L306)

---

### isCreateMode \{#iscreatemode\}

```ts
readonly isCreateMode: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:325](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L325)

是否使用外部保存模式（create 模式下，保存/取消按钮在 tabs 下面，而非 form 内）

---

### isEditPending \{#iseditpending\}

```ts
protected readonly isEditPending: Signal<boolean>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:252](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L252)

编辑目标未就绪（查询未发射或已失败）：拦截提交，表单内部动作隐藏，tabs 下方只留取消。
没有注入数据库时无从加载，`entityId` 只随表单数据透传，不算等待。

---

### loadError \{#loaderror\}

```ts
protected readonly loadError: Signal<string | null>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:246](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L246)

加载失败原因（编辑实体查询报错）：实体未就绪期间只剩取消可用，原因需可见。

---

### metadata \{#metadata\}

```ts
readonly metadata: InputSignal<
  | Readonly<EntityMetadataType>
  | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:277](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L277)

---

### name \{#name\}

```ts
readonly name: InputSignal<string | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:270](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L270)

---

### namespace \{#namespace\}

```ts
readonly namespace: InputSignal<string | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:269](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L269)

---

### parentEntityForRelation \{#parententityforrelation\}

```ts
readonly parentEntityForRelation: Signal<EntityInstance | null>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:339](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L339)

父实体（草稿或已保存实例），用于关系 tab 的 entity-list

---

### relatedEntityProvider \{#relatedentityprovider\}

```ts
readonly relatedEntityProvider: InputSignal<
  | RelatedEntityProvider
  | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:281](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L281)

---

### relationFieldAction \{#relationfieldaction\}

```ts
readonly relationFieldAction: InputSignal<
  | TemplateRef<RelationFieldActionContext>
  | undefined>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:282](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L282)

---

### saveError \{#saveerror\}

```ts
readonly saveError: WritableSignal<string | null>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:336](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L336)

保存失败原因（校验错误以外的落库错误）。

---

### tabGroupName \{#tabgroupname\}

```ts
readonly tabGroupName: string;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:274](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L274)

唯一的 radio group name，避免多个 EntityDetailComponent 实例之间的 radio 冲突

---

### tabs \{#tabs\}

```ts
readonly tabs: Signal<DetailTab[]>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:370](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L370)

---

### validationErrors \{#validationerrors\}

```ts
readonly validationErrors: OutputEmitterRef<FormValidationResult>;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:311](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L311)

## Accessors

### delegateSaveValue \{#delegatesavevalue\}

#### Get Signature

```ts
get delegateSaveValue(): boolean;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:434](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L434)

是否委托保存（input 优先，缺省回退 DIALOG_DATA）

##### Returns

`boolean`

---

### displayedFormErrors \{#displayedformerrors\}

#### Get Signature

```ts
get displayedFormErrors(): FormValidationResult | null;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:407](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L407)

##### Returns

[`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md) \| `null`

---

### fixedFormDataValue \{#fixedformdatavalue\}

#### Get Signature

```ts
get fixedFormDataValue(): EntityFormData | undefined;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:429](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L429)

预填充外键数据（input 优先，缺省回退 DIALOG_DATA）

##### Returns

[`EntityFormData`](/api/rx-model-angular/interfaces/EntityFormData.md) \| `undefined`

---

### formDataValue \{#formdatavalue\}

#### Get Signature

```ts
get formDataValue(): EntityFormData;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:412](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L412)

##### Returns

[`EntityFormData`](/api/rx-model-angular/interfaces/EntityFormData.md)

---

### formFieldsValue \{#formfieldsvalue\}

#### Get Signature

```ts
get formFieldsValue(): FormFieldConfig[];
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:398](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L398)

##### Returns

[`FormFieldConfig`](/api/rx-model-angular/interfaces/FormFieldConfig.md)[]

---

### formModeValue \{#formmodevalue\}

#### Get Signature

```ts
get formModeValue(): FormMode;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:416](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L416)

##### Returns

[`FormMode`](/api/rx-model-angular/type-aliases/FormMode.md)

---

### metadataValue \{#metadatavalue\}

#### Get Signature

```ts
get metadataValue():
  | Readonly<EntityMetadataType>
  | undefined;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:393](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L393)

##### Returns

\| `Readonly`&lt;[`EntityMetadataType`](/api/rx/interfaces/EntityMetadataType.md)&gt;
\| `undefined`

---

### modelI18n \{#modeli18n\}

#### Get Signature

```ts
get modelI18n(): ModelI18n;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:441](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L441)

##### Returns

[`ModelI18n`](/api/rx-model-angular/interfaces/ModelI18n.md)

---

### relatedEntityProviderValue \{#relatedentityprovidervalue\}

#### Get Signature

```ts
get relatedEntityProviderValue():
  | RelatedEntityProvider
  | undefined;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:424](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L424)

##### Returns

\| [`RelatedEntityProvider`](/api/rx-model-angular/interfaces/RelatedEntityProvider.md)
\| `undefined`

---

### relationFieldActionValue \{#relationfieldactionvalue\}

#### Get Signature

```ts
get relationFieldActionValue():
  | TemplateRef<RelationFieldActionContext>
  | undefined;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:420](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L420)

##### Returns

\| `TemplateRef`&lt;[`RelationFieldActionContext`](/api/rx-model-angular/interfaces/RelationFieldActionContext.md)&gt;
\| `undefined`

---

### t \{#t\}

#### Get Signature

```ts
get t(): (key, params?) => string;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:438](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L438)

##### Returns

(`key`, `params?`) => `string`

## Methods

### buildFixedFormData() \{#buildfixedformdata\}

```ts
buildFixedFormData(tab): EntityFormData | undefined;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:618](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L618)

#### Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `tab`     | [`DetailTableTab`](/api/rx-model-angular/interfaces/DetailTableTab.md) |

#### Returns

[`EntityFormData`](/api/rx-model-angular/interfaces/EntityFormData.md) \| `undefined`

---

### buildFixedQuery() \{#buildfixedquery\}

```ts
buildFixedQuery(tab):
  | {
  combinator: "and";
  rules: unknown[];
}
  | undefined;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:603](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L603)

#### Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `tab`     | [`DetailTableTab`](/api/rx-model-angular/interfaces/DetailTableTab.md) |

#### Returns

\| \{
`combinator`: `"and"`;
`rules`: `unknown`[];
\}
\| `undefined`

---

### chooseConflict() \{#chooseconflict\}

```ts
chooseConflict(field, choice): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:532](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L532)

冲突区里选定一个字段

#### Parameters

| Parameter | Type                                                                                           |
| --------- | ---------------------------------------------------------------------------------------------- |
| `field`   | `string`                                                                                       |
| `choice`  | [`EntityWriteConflictChoice`](/api/rx-model-angular/type-aliases/EntityWriteConflictChoice.md) |

#### Returns

`void`

---

### ngOnDestroy() \{#ngondestroy\}

```ts
ngOnDestroy(): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:471](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L471)

取消未保存输入的订阅：仍是 `true` 就补发 `false`。

#### Returns

`void`

#### Remarks

放在 `ngOnDestroy` 而不是 `DestroyRef` 回调：Angular 先调 `ngOnDestroy`，再清理模板监听与输出，
这时发出的 `false` 宿主还收得到。

#### Implementation of

`OnDestroy.ngOnDestroy`

---

### onCancel() \{#oncancel\}

```ts
onCancel(): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:599](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L599)

#### Returns

`void`

---

### onFieldChanged() \{#onfieldchanged\}

```ts
onFieldChanged(event): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:546](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L546)

#### Parameters

| Parameter | Type                                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| `event`   | [`FormFieldChangeEvent`](/api/rx-model-angular/interfaces/FormFieldChangeEvent.md) |

#### Returns

`void`

---

### onFormCancelled() \{#onformcancelled\}

```ts
onFormCancelled(): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:538](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L538)

#### Returns

`void`

---

### onFormDataChanged() \{#onformdatachanged\}

```ts
onFormDataChanged(data): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:492](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L492)

#### Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `data`    | [`EntityFormData`](/api/rx-model-angular/interfaces/EntityFormData.md) |

#### Returns

`void`

---

### onFormSubmitted() \{#onformsubmitted\}

```ts
onFormSubmitted(data): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:496](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L496)

#### Parameters

| Parameter | Type                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `data`    | [`EntityFormData`](/api/rx-model-angular/interfaces/EntityFormData.md) |

#### Returns

`void`

---

### onRelationDirtyChange() \{#onrelationdirtychange\}

```ts
protected onRelationDirtyChange(tabKey, dirty): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:635](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L635)

#### Parameters

| Parameter | Type      |
| --------- | --------- |
| `tabKey`  | `string`  |
| `dirty`   | `boolean` |

#### Returns

`void`

---

### onSave() \{#onsave\}

```ts
onSave(): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:563](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L563)

外部保存按钮（create 模式）

#### Returns

`void`

---

### onValidationErrors() \{#onvalidationerrors\}

```ts
onValidationErrors(result): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:556](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L556)

#### Parameters

| Parameter | Type                                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| `result`  | [`FormValidationResult`](/api/rx-model-angular/interfaces/FormValidationResult.md) |

#### Returns

`void`

---

### requestTab() \{#requesttab\}

```ts
protected requestTab(change): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:630](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L630)

关系页签里的嵌套列表报告它的未保存输入（对话框里的表单、随父实体保存的本地草稿），按页签各记一个来源。

#### Parameters

| Parameter | Type              |
| --------- | ----------------- |
| `change`  | `TabsValueChange` |

#### Returns

`void`

---

### selectTab() \{#selecttab\}

```ts
selectTab(key): void;
```

Defined in: [rx-model-angular/src/entity-detail/entity-detail.ts:475](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/entity-detail/entity-detail.ts#L475)

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `key`     | `string` |

#### Returns

`void`
