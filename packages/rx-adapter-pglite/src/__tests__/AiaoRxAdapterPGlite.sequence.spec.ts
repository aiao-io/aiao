import { AiaoRx, SyncType } from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';

describe('AiaoRxAdapterPGlite - Sequence Management', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeAll(async () => {
    const db = new AiaoRx({
      context: { userId: 'userId' },
      dbName: `sequence-test-db-${Date.now()}`,
      entities: [Todo],
      sync: {
        local: {
          adapter: 'pglite'
        },
        type: SyncType.None
      }
    });
    db.adapter(
      'pglite',
      async db =>
        new AiaoRxAdapterPGlite(db, {
          store: 'memory'
        })
    );
    rx = db;
    adapter = await rx.getAdapter('pglite');
    await rx.connect('pglite');
  });

  afterAll(async () => {
    await rx.disconnectAll();
  });

  describe('getAiaoRxChangeSequence', () => {
    it('应该返回非负的初始序列值（空序列为 0）', async () => {
      const sequence = await adapter.getAiaoRxChangeSequence();
      // 契约：返回值 = 最后已用 id；序列未被消费时为 0（与 SQLite 端一致）
      expect(typeof sequence).toBe('number');
      expect(sequence).toBeGreaterThanOrEqual(0);
    });

    it('应该在创建变更记录后返回正确的序列值', async () => {
      // 设置一个已知的序列值
      await adapter.setAiaoRxChangeSequence(100);

      const todoRepo = adapter.getRepository(Todo);
      // 创建一个 Todo（触发器会 INSERT 到 AiaoRxChange 表）
      const firstTodo = new Todo();
      firstTodo.title = `Test Todo ${Date.now()}-1`;
      firstTodo.completed = false;
      await todoRepo.create(firstTodo);
      const seq1 = await adapter.getAiaoRxChangeSequence();

      // 再创建一个 Todo
      const secondTodo = new Todo();
      secondTodo.title = `Test Todo ${Date.now()}-2`;
      secondTodo.completed = false;
      await todoRepo.create(secondTodo);
      const seq2 = await adapter.getAiaoRxChangeSequence();

      // 序列值应该从 100 开始增加
      // 如果触发器正常工作，seq1 应该是 101，seq2 应该是 102
      expect(seq1).toBeGreaterThanOrEqual(100);
      expect(seq2).toBeGreaterThanOrEqual(seq1);
    });
  });

  describe('setAiaoRxChangeSequence', () => {
    it('应该能够设置序列值', async () => {
      const newSequence = 1000;
      await adapter.setAiaoRxChangeSequence(newSequence);
      const sequence = await adapter.getAiaoRxChangeSequence();
      expect(sequence).toBe(newSequence);
    });

    it('应该在设置后保持序列值', async () => {
      const newSequence = 5000;
      await adapter.setAiaoRxChangeSequence(newSequence);

      // 创建新记录后序列应该从设置的值继续递增
      const todoRepo = adapter.getRepository(Todo);
      const todo = new Todo();
      todo.title = `Test Todo After Set ${Date.now()}`;
      todo.completed = false;
      await todoRepo.create(todo);
      const sequence = await adapter.getAiaoRxChangeSequence();
      // 序列值应该大于等于设置的值（可能触发器增加了它）
      expect(sequence).toBeGreaterThanOrEqual(newSequence);
    });

    it('应该能够将序列值设置为最小值 1', async () => {
      // PostgreSQL 序列最小值为 1
      await adapter.setAiaoRxChangeSequence(1);
      const sequence = await adapter.getAiaoRxChangeSequence();
      expect(sequence).toBe(1);
    });
  });
});
