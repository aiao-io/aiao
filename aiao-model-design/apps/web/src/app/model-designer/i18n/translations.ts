import { InjectionToken, Signal, signal } from '@angular/core';

export interface ModelDesignerTranslations {
  toolbar: {
    untitled: string;
    canvas: string;
    table: string;
    addEntity: string;
    undo: string;
    redo: string;
    generate: string;
    generateSql: string;
    ariaViewMode: string;
    openNavigator: string;
    closeNavigator: string;
    moreActions: string;
    singleSelectMode: string;
    rubberSelectMode: string;
    ai: string;
    /** AI 按钮的提示，含快捷键 */
    aiTitle: string;
    /** AI 分支有待合并的修改时，AI 按钮上的标记说明 */
    aiPending: string;
  };
  modelSwitcher: {
    untitled: string;
    renameTitle: string;
    switchModel: string;
    closeMenu: string;
    newPlaceholder: string;
    create: string;
  };
  entityPanel: {
    deleteEntity: string;
    name: string;
    tableName: string;
    displayName: string;
    extends: string;
    namespace: string;
    properties: string;
    relations: string;
    indexes: string;
    nullable: string;
    required: string;
    unique: string;
    readonly: string;
    sortable: string;
    columnName: string;
    propertyDisplayName: string;
    defaultValue: string;
    addProperty: string;
    addChildProperty: string;
    enumValues: string;
    enumValuesPlaceholder: string;
    ariaClose: string;
    ariaDeleteProperty: string;
    tableNamePlaceholder: string;
    inheritedFrom: string;
    readonlyBadge: string;
    expandAllGroups: string;
    collapseAllGroups: string;
    dragToReorder: string;
    entityMeta: string;
    emptyProperties: string;
    emptyRelations: string;
    emptyIndexes: string;
    keyValueProperties: string;
    expandDetails: string;
    collapseDetails: string;
    addIndexDisabled: string;
    closeTypeSelect: string;
  };
  relationPanel: {
    kind: string;
    targetEntity: string;
    mappedProperty: string;
    columnName: string;
    displayName: string;
    onDelete: string;
    onUpdate: string;
    addRelation: string;
    ariaDeleteRelation: string;
    ariaRelationName: string;
    columnNamePlaceholder: string;
    inheritedFrom: string;
  };
  indexPanel: {
    noProperties: string;
    unique: string;
    properties: string;
    displayName: string;
    uniqueCheckbox: string;
    addIndex: string;
    ariaDeleteIndex: string;
    searchProperties: string;
    noMatch: string;
  };
  codePreview: {
    title: string;
    errors: string;
    downloadZip: string;
    packageName: string;
    packageNamePlaceholder: string;
    archivePackage: string;
    archiving: string;
    publishPackage: string;
    publishing: string;
    packageVersion: string;
    archiveFailed: string;
    publishFailed: string;
    packageUnavailable: string;
    ariaClose: string;
  };
  /** 设计器操作失败横幅（建/删实体、建关系、建/复制/删模型的统一出口） */
  errorBanner: {
    ariaDismiss: string;
  };
  modelList: {
    title: string;
    noModels: string;
    newModelPlaceholder: string;
    create: string;
    ariaDeleteModel: string;
    copyModel: string;
    ariaCopyModel: string;
  };
  tableView: {
    colName: string;
    colType: string;
    colNullable: string;
    colRequired: string;
    colUnique: string;
    colReadonly: string;
    colSortable: string;
    colDefault: string;
    colEnumValues: string;
    colColumnName: string;
    colDisplayName: string;
    colNotSupported: string;
    addProperty: string;
    addChildProperty: string;
    emptyMessage: string;
    ariaDeleteProperty: string;
    colActions: string;
    colDeleteAction: string;
  };
  validation: {
    entityNameHint: string;
    tableNameHint: string;
    propertyNameHint: string;
    columnNameHint: string;
    entityNameRequired: string;
    entityNameMustBePascalCase: string;
    entityNameAlreadyExists: string;
    tableNameInvalid: string;
    tableNameAlreadyExists: string;
    propertyNameRequired: string;
    propertyNameMustBeCamelCase: string;
    propertyNameReservedWord: string;
    propertyNameAlreadyExists: string;
    childPropertyNameAlreadyExists: string;
    childPropertyNameDuplicate: string;
    childPropertyInvalid: string;
    entityMustHaveAtLeastOneProperty: string;
    relationMustSpecifyMappedEntityId: string;
    targetEntityDoesNotExist: string;
    relationMustSpecifyMappedPropertyId: string;
    relationNameDuplicated: string;
    missingInverseRelation: string;
    relationNameHint: string;
    relationTargetEntityHint: string;
    relationMappedPropertyHint: string;
    missingInverseRelationHint: string;
    indexDuplicatePropertyCombination: string;
    indexEmptyPropertyCombination: string;
  };
  navigator: {
    empty: string;
    entityCount: string;
    addEntityToNamespace: string;
    renameEntity: string;
    deleteEntity: string;
  };
  selectionSummary: {
    selectedCount: string;
    deleteSelected: string;
    clearSelection: string;
  };
  confirmDialog: {
    cancelButton: string;
    confirmButton: string;
    deleteEntityTitle: string;
    deleteEntityMessage: string;
    deleteEntityAffectedPrefix: string;
    deleteEntityAffectedOverflow: string;
    deleteRelationTitle: string;
    deleteRelationMessage: string;
    deletePropertyTitle: string;
    deletePropertyMessage: string;
    deleteIndexTitle: string;
    deleteIndexMessage: string;
    deleteModelTitle: string;
    deleteModelMessage: string;
    sqlImpactTitle: string;
    sqlImpactMessage: string;
    sqlImpactConfirmButton: string;
  };
  ai: {
    /** 头部与对话记录 */
    newChat: string;
    history: string;
    backToChat: string;
    account: string;
    closePanel: string;
    searchSessions: string;
    noSessions: string;
    noMatchingSessions: string;
    deleteSession: string;
    legacySession: string;
    recentSessions: string;
    allSessions: string;
    /** 空状态与建议，建议按模型是否为空分两组 */
    emptyTitle: string;
    emptyDescription: string;
    suggestionBlog: string;
    suggestionShop: string;
    suggestionTasks: string;
    suggestionExplain: string;
    suggestionReview: string;
    suggestionIndexes: string;
    /** AI 入口不可用时的说明 */
    noticeLoading: string;
    noticeSignedOutTitle: string;
    noticeSignedOutBody: string;
    noticeUnconfiguredTitle: string;
    noticeUnconfiguredBody: string;
    noticeUnavailableTitle: string;
    noticeUnavailableBody: string;
    noticeReadOnly: string;
    signIn: string;
    retry: string;
    /** 输入框 */
    send: string;
    inputPlaceholder: string;
    answerPlaceholder: string;
    inputHint: string;
    generatingHint: string;
    answerHint: string;
    stopGenerating: string;
    stopping: string;
    /** 消息 */
    userRole: string;
    assistantRole: string;
    conversation: string;
    copyMessage: string;
    copiedMessage: string;
    scrollToBottom: string;
    thinking: string;
    /** `{tool}` 为工具显示名 */
    toolRunning: string;
    /** `{count}` 为操作数 */
    toolsDone: string;
    /** `{count}` 为未通过校验的操作数 */
    toolsRejected: string;
    toolInterrupted: string;
    toolCalls: string;
    questionHint: string;
    answered: string;
    /** 失败与结果 */
    turnFailed: string;
    agentError: string;
    /** AI 分支没合并或丢弃时拦下切换、新建模型的原因 */
    pendingBranchBlocksSwitch: string;
    dismiss: string;
    /** `{count}` 为合并的变更条数 */
    mergedOutcome: string;
    discardedOutcome: string;
    /** 审阅条 */
    reviewTitle: string;
    reviewHint: string;
    reviewBusy: string;
    showChanges: string;
    hideChanges: string;
    merge: string;
    discard: string;
    discardTitle: string;
    discardMessage: string;
    /** `{name}` 为会话名 */
    deleteSessionMessage: string;
    /** `{count}` 为条数 */
    countAdded: string;
    countModified: string;
    countDeleted: string;
    added: string;
    modified: string;
    deleted: string;
    noChanges: string;
    /** 变更对象的类型，键与 DiffItem.type 一致 */
    diffTypes: Record<string, string>;
    /** 智能体工具名到显示名，键与 agent/tools 注册表一致 */
    tools: Record<string, string>;
  };
  /** 属性类型本地化标签 */
  propertyTypes: Record<string, string>;
}

export const DEFAULT_TRANSLATIONS: ModelDesignerTranslations = {
  toolbar: {
    untitled: 'Untitled',
    canvas: 'Canvas',
    table: 'Table',
    addEntity: '+ Entity',
    undo: 'Undo',
    redo: 'Redo',
    generate: 'Generate',
    generateSql: 'Generate SQL',
    ariaViewMode: 'View mode',
    openNavigator: 'Open entity navigator',
    closeNavigator: 'Close entity navigator',
    moreActions: 'More actions',
    singleSelectMode: 'Single Select',
    rubberSelectMode: 'Rubber Band Select',
    ai: 'AI',
    aiTitle: 'AI modeling (⌘/Ctrl+J)',
    aiPending: 'AI changes to review'
  },
  modelSwitcher: {
    untitled: 'Untitled',
    renameTitle: 'Click to rename model',
    switchModel: 'Switch model',
    closeMenu: 'Close model menu',
    newPlaceholder: 'New model name',
    create: 'Create'
  },
  entityPanel: {
    deleteEntity: 'Delete',
    name: 'Name',
    tableName: 'Table Name',
    displayName: 'Display Name',
    extends: 'Extends',
    namespace: 'Namespace',
    properties: 'Properties',
    relations: 'Relations',
    indexes: 'Indexes',
    nullable: 'nullable',
    required: 'required',
    unique: 'unique',
    readonly: 'readonly',
    sortable: 'sortable',
    columnName: 'column',
    propertyDisplayName: 'Display Name',
    defaultValue: 'Default Value',
    addProperty: '+ Add Property',
    addChildProperty: '+ Add Sub-property',
    enumValues: 'Enum Values',
    enumValuesPlaceholder: 'Comma-separated values, e.g. active,inactive,pending',
    ariaClose: 'Close panel',
    ariaDeleteProperty: 'Delete property',
    tableNamePlaceholder: 'Same as name if empty',
    inheritedFrom: 'Inherited from {source}',
    readonlyBadge: 'Read-only',
    expandAllGroups: 'Expand all',
    collapseAllGroups: 'Collapse all',
    dragToReorder: 'Drag to reorder',
    entityMeta: 'Entity details',
    emptyProperties: 'No custom properties yet',
    emptyRelations: 'No custom relations yet',
    emptyIndexes: 'No indexes yet',
    keyValueProperties: 'KeyValue fields',
    expandDetails: 'Show details',
    collapseDetails: 'Hide details',
    addIndexDisabled: 'Add a property before creating an index',
    closeTypeSelect: 'Close type menu'
  },
  relationPanel: {
    kind: 'Kind',
    targetEntity: 'Target Entity',
    mappedProperty: 'Mapped Property',
    columnName: 'Column Name',
    displayName: 'Display Name',
    onDelete: 'On Delete',
    onUpdate: 'On Update',
    addRelation: '+ Add Relation',
    ariaDeleteRelation: 'Delete relation',
    ariaRelationName: 'Relation name',
    columnNamePlaceholder: 'Auto-generated if empty',
    inheritedFrom: 'Inherited from {source}'
  },
  indexPanel: {
    noProperties: '(no properties)',
    unique: 'unique',
    properties: 'Properties',
    displayName: 'Display Name',
    uniqueCheckbox: 'Unique',
    addIndex: '+ Add Index',
    ariaDeleteIndex: 'Delete index',
    searchProperties: 'Search properties…',
    noMatch: 'No matching properties'
  },
  codePreview: {
    title: 'Code Preview',
    errors: 'errors',
    downloadZip: 'Download ZIP',
    packageName: 'Package',
    packageNamePlaceholder: '@scope/project-rxdb',
    archivePackage: 'Download package',
    archiving: 'Building package...',
    publishPackage: 'Publish package',
    publishing: 'Publishing package...',
    packageVersion: 'Version',
    archiveFailed: 'Package archive failed',
    publishFailed: 'Package publish failed',
    packageUnavailable: 'Client package service is unavailable',
    ariaClose: 'Close preview'
  },
  errorBanner: {
    ariaDismiss: 'Dismiss error'
  },
  modelList: {
    title: 'Model Designs',
    noModels: 'No models yet',
    newModelPlaceholder: 'New model name',
    create: 'Create',
    ariaDeleteModel: 'Delete model',
    copyModel: 'Copy',
    ariaCopyModel: 'Copy model'
  },
  tableView: {
    colName: 'Name',
    colType: 'Type',
    colNullable: 'Nullable',
    colRequired: 'Required',
    colUnique: 'Unique',
    colReadonly: 'Readonly',
    colSortable: 'Sortable',
    colDefault: 'Default',
    colEnumValues: 'Enum Values',
    colColumnName: 'Column Name',
    colDisplayName: 'Display Name',
    colNotSupported: 'N/A',
    addProperty: '+ Add Property',
    addChildProperty: '+ Sub',
    emptyMessage: 'Select or create an entity to edit properties',
    ariaDeleteProperty: 'Delete property',
    colActions: 'Operations',
    colDeleteAction: 'Delete'
  },
  validation: {
    entityNameHint: 'Must start with uppercase letter, only letters, digits and underscores',
    tableNameHint: 'Must start with a letter, only letters, digits and underscores',
    propertyNameHint: 'Must start with lowercase letter, only letters, digits and underscores',
    columnNameHint: 'Must start with lowercase letter, only letters, digits and underscores',
    entityNameRequired: 'Entity name is required',
    entityNameMustBePascalCase: 'Entity name must be PascalCase',
    entityNameAlreadyExists: 'Entity name "{name}" already exists',
    tableNameInvalid: 'Table name is invalid',
    tableNameAlreadyExists: 'Resolved SQL table name already exists',
    propertyNameRequired: 'Property name is required',
    propertyNameMustBeCamelCase: 'Property name must be camelCase',
    propertyNameReservedWord: 'Property name "{name}" is a reserved word',
    propertyNameAlreadyExists: 'Property name "{name}" already exists',
    childPropertyNameAlreadyExists: 'Child property name "{name}" already exists',
    childPropertyNameDuplicate: 'Sub-property name is duplicated',
    childPropertyInvalid: 'Child property has validation error',
    entityMustHaveAtLeastOneProperty: 'Entity must have at least one property',
    relationMustSpecifyMappedEntityId: 'Relation must specify mappedEntityId',
    targetEntityDoesNotExist: 'Target entity with ID "{id}" does not exist',
    relationMustSpecifyMappedPropertyId: 'Relation must specify mappedPropertyId',
    relationNameDuplicated: 'Relation name "{name}" is duplicated',
    missingInverseRelation: 'Missing inverse {kind} relation on "{target}"',
    relationNameHint: 'Must start with lowercase letter, only letters, digits and underscores',
    relationTargetEntityHint: 'Target entity must be selected',
    relationMappedPropertyHint: 'Mapped property must be selected',
    missingInverseRelationHint: 'Missing inverse relation on target entity',
    indexDuplicatePropertyCombination: 'Duplicate index: same property combination already exists',
    indexEmptyPropertyCombination: 'Index must have at least one property'
  },
  navigator: {
    empty: 'No entities yet. Click + to add one.',
    entityCount: '{count} entities',
    addEntityToNamespace: 'Add entity to {namespace}',
    renameEntity: 'Rename entity',
    deleteEntity: 'Delete entity'
  },
  selectionSummary: {
    selectedCount: '{count} entities selected',
    deleteSelected: 'Delete Selected',
    clearSelection: 'Clear Selection'
  },
  confirmDialog: {
    cancelButton: 'Cancel',
    confirmButton: 'Delete',
    deleteEntityTitle: 'Delete Entity',
    deleteEntityMessage: 'Delete {count} entities? This action cannot be undone.',
    deleteEntityAffectedPrefix: 'Affected relations: {list}',
    deleteEntityAffectedOverflow: ' (+{count} more)',
    deleteRelationTitle: 'Delete Relation',
    deleteRelationMessage: 'Delete this relation? This action cannot be undone.',
    deletePropertyTitle: 'Delete Property',
    deletePropertyMessage: 'Delete this property? This action cannot be undone.',
    deleteIndexTitle: 'Delete Index',
    deleteIndexMessage: 'Delete this index? This action cannot be undone.',
    deleteModelTitle: 'Delete Model Design',
    deleteModelMessage: 'Delete this model design and all its entities? This action cannot be undone.',
    sqlImpactTitle: 'SQL impact check',
    sqlImpactMessage:
      'Changing the property type may affect generated SQL and existing data. Continue? (Detailed impact analysis will be provided by SQL sync.)',
    sqlImpactConfirmButton: 'Continue'
  },
  ai: {
    newChat: 'New chat',
    history: 'Chat history',
    backToChat: 'Back to chat',
    account: 'Account',
    closePanel: 'Close AI panel',
    searchSessions: 'Search chats',
    noSessions: 'No chats yet',
    noMatchingSessions: 'No matching chats',
    deleteSession: 'Delete chat',
    legacySession: 'Legacy',
    recentSessions: 'Recent chats',
    allSessions: 'All chats',
    emptyTitle: 'Design your model with AI',
    emptyDescription:
      'Describe your domain and the AI builds entities and relations right on the canvas. Its changes stay on an AI branch until you merge them.',
    suggestionBlog: 'Design a blog with posts, comments and tags',
    suggestionShop: 'Design e-commerce orders: customers, orders, products and order items',
    suggestionTasks: 'Design a task board with projects, tasks and members',
    suggestionExplain: 'Explain the entities and relations in this model',
    suggestionReview: 'Review the model and point out problems',
    suggestionIndexes: 'Add indexes for common queries',
    noticeLoading: 'Connecting to the AI service…',
    noticeSignedOutTitle: 'Sign in to model with AI',
    noticeSignedOutBody: 'Editing and saving models works without an account; AI chats need one.',
    noticeUnconfiguredTitle: 'AI modeling is not configured',
    noticeUnconfiguredBody: 'This deployment has no modeling agent. You can keep editing the model by hand.',
    noticeUnavailableTitle: 'The AI service is unavailable',
    noticeUnavailableBody: 'Try again in a moment.',
    noticeReadOnly: 'This conversation predates the modeling agent and is read-only',
    signIn: 'Sign in',
    retry: 'Retry',
    send: 'Send',
    inputPlaceholder: 'Describe the data model you want…',
    answerPlaceholder: 'Type your answer…',
    inputHint: 'Enter to send, Shift+Enter for a new line',
    generatingHint: 'The AI is replying — you can draft your next message',
    answerHint: 'Pick an option above or type your own answer',
    stopGenerating: 'Stop',
    stopping: 'Stopping…',
    userRole: 'You',
    assistantRole: 'AI',
    conversation: 'Conversation',
    copyMessage: 'Copy',
    copiedMessage: 'Copied',
    scrollToBottom: 'Scroll to bottom',
    thinking: 'Thinking…',
    toolRunning: '{tool}…',
    toolsDone: '{count} actions done',
    toolsRejected: '{count} rejected by validation',
    toolInterrupted: 'Interrupted',
    toolCalls: 'Actions',
    questionHint: 'Or type your own answer in the box below',
    answered: 'Answered',
    turnFailed: 'This turn did not finish: ',
    agentError: 'AI operation did not complete: ',
    pendingBranchBlocksSwitch:
      'This model has AI changes that are not merged or discarded yet. Merge or discard them in the AI panel before switching to or creating another model.',
    dismiss: 'Dismiss',
    mergedOutcome: 'Merged {count} changes into the model',
    discardedOutcome: 'Discarded the AI changes',
    reviewTitle: 'AI changes to review',
    reviewHint: 'The canvas shows the AI changes. Merge to keep them.',
    reviewBusy: 'Wait for the AI to finish before merging or discarding',
    showChanges: 'Show changes',
    hideChanges: 'Hide changes',
    merge: 'Merge',
    discard: 'Discard',
    discardTitle: 'Discard AI changes',
    discardMessage: 'The model goes back to how it was before the AI changes. The chat is kept. This cannot be undone.',
    deleteSessionMessage: 'Delete “{name}”? The chat cannot be restored; the model is not affected.',
    countAdded: '{count} added',
    countModified: '{count} modified',
    countDeleted: '{count} deleted',
    added: 'Added',
    modified: 'Modified',
    deleted: 'Deleted',
    noChanges: 'No changes',
    diffTypes: {
      entity: 'Entity',
      property: 'Property',
      relation: 'Relation',
      index: 'Index'
    },
    tools: {
      inspect_model: 'Inspect model',
      add_entities: 'Add entities',
      update_entity: 'Update entity',
      remove_entities: 'Remove entities',
      add_properties: 'Add properties',
      update_properties: 'Update properties',
      remove_properties: 'Remove properties',
      link_entities: 'Link entities',
      unlink_entities: 'Unlink entities',
      add_index: 'Add index',
      remove_index: 'Remove index',
      validate_model: 'Validate model'
    }
  },
  propertyTypes: {
    uuid: 'UUID',
    string: 'String',
    number: 'Number',
    integer: 'Integer',
    boolean: 'Boolean',
    date: 'Date',
    stringArray: 'String Array',
    numberArray: 'Number Array',
    keyValue: 'Key-Value',
    json: 'JSON',
    enum: 'Enum'
  }
};

export const MODEL_DESIGNER_TRANSLATIONS = new InjectionToken<Signal<ModelDesignerTranslations>>(
  'MODEL_DESIGNER_TRANSLATIONS',
  { providedIn: 'root', factory: () => signal(DEFAULT_TRANSLATIONS) }
);
