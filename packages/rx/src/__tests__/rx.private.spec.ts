import { describe, expect, it } from 'vitest';
import { SyncType } from '../entity/metadata-options.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { TransactionBeginEvent } from '../rx-events.js';
import { getEntityMetadata } from '../rx-utils.js';
import type { AiaoRxOptions } from '../rx.interface.js';
import {
  ENTITY_MANAGER,
  ENTITY_TYPE,
  METADATA,
  PROXY,
  STATUS,
  isLocalAdapter,
  isTransactionEvent
} from '../rx.private.js';

describe('rx.private helpers', () => {
  it('isLocalAdapter should detect local', () => {
    const opts: AiaoRxOptions = {
      dbName: 'private-helpers',
      entities: [],
      sync: { type: SyncType.None, local: { adapter: 'sqlite' } }
    };
    expect(isLocalAdapter('sqlite', opts)).toBe(true);
    expect(isLocalAdapter('other', opts)).toBe(false);
  });

  it('isTransactionEvent should detect only tx events', () => {
    expect(isTransactionEvent(new TransactionBeginEvent())).toBe(true);
  });

  it('should share runtime symbols across package entrypoints', () => {
    expect(PROXY).toBe(Symbol.for('@aiao/rx/ɵProxy'));
    expect(METADATA).toBe(Symbol.for('@aiao/rx/ɵMetadata'));
    expect(STATUS).toBe(Symbol.for('@aiao/rx/ɵStatus'));
    expect(ENTITY_MANAGER).toBe(Symbol.for('@aiao/rx/ɵEntityManager'));
    expect(ENTITY_TYPE).toBe(Symbol.for('@aiao/rx/ɵEntityType'));
  });

  it('should read metadata written by another package entrypoint', () => {
    class ForeignEntity {}
    const metadata = { name: 'ForeignEntity' } as EntityMetadata;

    Reflect.defineProperty(ForeignEntity, Symbol.for('@aiao/rx/ɵMetadata'), { value: metadata });

    expect(getEntityMetadata(ForeignEntity as never)).toBe(metadata);
  });
});
