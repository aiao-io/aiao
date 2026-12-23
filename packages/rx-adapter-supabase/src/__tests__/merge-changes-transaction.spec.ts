/**
 * @fileoverview US-226 — 推送载荷带上本地变更的事务：远端日志记下 `transactionId`，待拉数按它把同一事务算成一条。
 */
import type { IAiaoRxChange, SwitchVersionActions } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { build_merge_changes_payload } from '../supabase.merge-changes.js';

const NO_ACTIONS: SwitchVersionActions = { inserts: new Map(), updates: new Map(), deletes: new Map() };

const changeOf = (id: number, transactionId: string | null): IAiaoRxChange => ({
  id,
  namespace: 'public',
  entity: 'Todo',
  entityId: `00000000-0000-4000-8000-00000000000${id}`,
  type: 'INSERT',
  branchId: 'main',
  patch: { title: `todo ${id}` },
  inversePatch: null,
  transactionId,
  clientId: 'client-a',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  updatedAt: new Date('2026-01-01T00:00:00Z')
});

describe('build_merge_changes_payload 带事务（US-226）', () => {
  it('每条日志带上本地变更的 transactionId；不在事务里的带 null', () => {
    const payload = build_merge_changes_payload(
      NO_ACTIONS,
      'main',
      [
        changeOf(1, '11111111-1111-4111-8111-111111111111'),
        changeOf(2, '11111111-1111-4111-8111-111111111111'),
        changeOf(3, null)
      ],
      'user-a',
      'client-a',
      () => 'public.todo'
    );

    expect(payload.p_changes.map(change => change['transactionId'])).toEqual([
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111111',
      null
    ]);
  });
});
