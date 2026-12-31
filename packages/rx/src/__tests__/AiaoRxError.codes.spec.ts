import { describe, expect, it } from 'vitest';

import {
  AiaoRxCheckViolationError,
  AiaoRxColumnDriftError,
  AiaoRxConstraintDriftError,
  AiaoRxExclusionViolationError,
  AiaoRxLocalAdapterCapabilityError,
  AiaoRxMissingPluginError,
  AiaoRxPartialSyncError,
  AiaoRxPluginAmbiguousDependencyError,
  AiaoRxPluginDependencyCycleError,
  AiaoRxQueryCacheCapabilityError,
  AiaoRxReadOnlyError,
  NetworkOfflineError
} from '../AiaoRxError.js';

const cases = [
  ['AiaoRxPartialSyncError', new AiaoRxPartialSyncError({}, new Error('failed')), 'RX_PARTIAL_SYNC'],
  [
    'AiaoRxQueryCacheCapabilityError',
    new AiaoRxQueryCacheCapabilityError('Todo', 'local', ['upsertMany']),
    'RX_QUERY_CACHE_CAPABILITY_MISSING'
  ],
  [
    'AiaoRxLocalAdapterCapabilityError',
    new AiaoRxLocalAdapterCapabilityError('sqlite', ['migrateSystemSchema']),
    'RX_LOCAL_ADAPTER_CAPABILITY_MISSING'
  ],
  [
    'AiaoRxMissingPluginError',
    new AiaoRxMissingPluginError('Todo', 'querycache', '@aiao/plugin', 'rx.use()'),
    'RX_PLUGIN_MISSING'
  ],
  ['AiaoRxReadOnlyError', new AiaoRxReadOnlyError('create', 'Todo'), 'RX_READ_ONLY'],
  ['NetworkOfflineError', new NetworkOfflineError(new Error('offline')), 'RX_NETWORK_OFFLINE'],
  [
    'AiaoRxPluginDependencyCycleError',
    new AiaoRxPluginDependencyCycleError(['a', 'b', 'a']),
    'RX_PLUGIN_DEPENDENCY_CYCLE'
  ],
  [
    'AiaoRxCheckViolationError',
    new AiaoRxCheckViolationError('Todo', 'ck_todo', [], new Error('constraint')),
    'RX_CHECK_VIOLATION'
  ],
  [
    'AiaoRxExclusionViolationError',
    new AiaoRxExclusionViolationError('Todo', 'ex_todo', [], new Error('constraint')),
    'RX_EXCLUSION_VIOLATION'
  ],
  ['AiaoRxColumnDriftError', new AiaoRxColumnDriftError([]), 'RX_COLUMN_DRIFT'],
  ['AiaoRxConstraintDriftError', new AiaoRxConstraintDriftError('Todo', 'todo', [], []), 'RX_CONSTRAINT_DRIFT'],
  [
    'AiaoRxPluginAmbiguousDependencyError',
    new AiaoRxPluginAmbiguousDependencyError('plugin:search', ['A', 'B']),
    'RX_PLUGIN_AMBIGUOUS_DEPENDENCY'
  ]
] as const;

describe('AiaoRX error codes', () => {
  it.each(cases)('%s exposes a stable code', (_name, error, code) => {
    expect(error.code).toBe(code);
  });
});
