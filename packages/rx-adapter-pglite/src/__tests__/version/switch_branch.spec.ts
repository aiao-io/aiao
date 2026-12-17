import {
  ACTIVE_BRANCH_KEY,
  AiaoRx,
  AiaoRxBranch,
  AiaoRxEntityLocalUpdatedEventData,
  encodeAiaoRxChangeEntityId,
  ENTITY_LOCAL_UPDATE_EVENT,
  EntityLocalUpdatedEvent,
  SyncType,
  WorktreeBranchHeldError
} from '@aiao/rx';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AiaoRxAdapterPGlite } from '../../AiaoRxAdapterPGlite.js';
import { generateSwitchBranchSql } from '../../version/switch_branch.js';
import { cleanup_db, generateDbName } from '../test-utils.js';

describe('switch_branch 单元测试', () => {
  let rx: AiaoRx;
  let adapter: AiaoRxAdapterPGlite;

  beforeAll(async () => {
    const db = new AiaoRx({
      dbName: generateDbName(),
      entities: [Todo],
      sync: {
        local: { adapter: 'pglite' },
        type: SyncType.None
      }
    });
    db.adapter(
      'pglite',
      db =>
        new AiaoRxAdapterPGlite(db, {
          store: 'memory'
        })
    );
    rx = db;
    adapter = await rx.getAdapter('pglite');
    rx.use(aiaoRxPluginHistory);
    await rx.connect('pglite');
  });

  afterEach(async () => await cleanup_db(adapter));

  afterAll(async () => {
    if (rx) await rx.disconnectAll();
  });

  describe('generateSwitchBranchSql', () => {
    it('应生成包含触发器重建SQL的语句', () => {
      const sql = generateSwitchBranchSql(adapter, 'test-branch');

      // 应包含触发器SQL
      expect(sql).toContain('trigger');
      // 应包含分支更新SQL
      expect(sql).toContain('UPDATE');
      // AiaoRxBranch 的 tableName 为 'rx_branch'。
      expect(sql).toContain('rx_branch');
      expect(sql).toContain('RETURNING');
    });

    it('应正确转义分支ID中的单引号', () => {
      const sql = generateSwitchBranchSql(adapter, "test'branch");

      // 单引号应被转义为两个单引号
      expect(sql).toContain("test''branch");
    });

    it('应使用PostgreSQL语法 (TRUE/FALSE)', () => {
      const sql = generateSwitchBranchSql(adapter, 'test-branch');

      expect(sql).toContain('TRUE');
      expect(sql).toContain('FALSE');
      expect(sql).toContain('NOW()');
    });

    it('应使用STATEMENT_SEPARATOR分隔多条SQL', () => {
      const sql = generateSwitchBranchSql(adapter, 'test-branch');

      expect(sql).toContain('---STATEMENT_SEPARATOR---');
    });
  });

  describe('switch_branch 集成功能', () => {
    it('switchBranch方法应正确切换分支', async () => {
      // 创建分支
      await rx.versionManager.createBranch('feature-branch');

      // 检查初始状态
      const branches = await adapter.getRepository(AiaoRxBranch).find({
        where: { combinator: 'and', rules: [] }
      });
      const mainBranch = branches.find(b => b.id === 'main');
      const featureBranch = branches.find(b => b.id === 'feature-branch');

      expect(mainBranch?.activated).toBe(true);
      expect(featureBranch?.activated).toBe(false);
      // 「至多一个 active」那一半靠可空唯一列，而可空唯一列只管得住非 NULL 的行。
      // 所以 `activeKey` 必须严格跟着 `activated` 走，两列同进同出。
      expect(mainBranch?.activeKey).toBe(ACTIVE_BRANCH_KEY);
      expect(featureBranch?.activeKey).toBeNull();

      // 切换到 feature-branch
      await rx.versionManager.switchBranch('feature-branch');

      // 重新查询确认状态
      const branchesAfter = await adapter.getRepository(AiaoRxBranch).find({
        where: { combinator: 'and', rules: [] }
      });
      const mainAfter = branchesAfter.find(b => b.id === 'main');
      const featureAfter = branchesAfter.find(b => b.id === 'feature-branch');

      expect(mainAfter?.activated).toBe(false);
      expect(featureAfter?.activated).toBe(true);
      expect(mainAfter?.activeKey).toBeNull();
      expect(featureAfter?.activeKey).toBe(ACTIVE_BRANCH_KEY);
    });

    it('切换分支的 UPDATE 事件应携带翻转后的 inversePatch.activated 与 recordAt', async () => {
      await rx.versionManager.createBranch('feature-branch');

      const branchEvents: AiaoRxEntityLocalUpdatedEventData[] = [];
      const listener = (event: EntityLocalUpdatedEvent) => {
        for (const e of event.entities) {
          if (e.entity === 'AiaoRxBranch') branchEvents.push(e);
        }
      };
      rx.addEventListener(ENTITY_LOCAL_UPDATE_EVENT, listener);

      try {
        await rx.versionManager.switchBranch('feature-branch');
      } finally {
        rx.removeEventListener(ENTITY_LOCAL_UPDATE_EVENT, listener);
      }

      const featureEvent = branchEvents.find(e => e.id === 'feature-branch');
      const mainEvent = branchEvents.find(e => e.id === 'main');

      // 目标分支：激活后 activated=true，inversePatch 应还原为 false
      expect(featureEvent).toBeDefined();
      expect((featureEvent!.patch as { activated: boolean }).activated).toBe(true);
      expect((featureEvent!.inversePatch as { activated: boolean }).activated).toBe(false);
      expect(featureEvent!.recordAt).toBeDefined();

      // 原激活分支：停用后 activated=false，inversePatch 应还原为 true
      expect(mainEvent).toBeDefined();
      expect((mainEvent!.patch as { activated: boolean }).activated).toBe(false);
      expect((mainEvent!.inversePatch as { activated: boolean }).activated).toBe(true);
    });

    it('切换分支后实体写入仍记录目标分支的 change', async () => {
      await rx.versionManager.createBranch('feature-branch');
      await rx.versionManager.switchBranch('feature-branch');

      const todo = new Todo({ title: 'after-switch' });
      await todo.save();

      const changes = await adapter.query<{ branchId: string }>(
        `SELECT "branchId" FROM "rx"."rx_change"
         WHERE "entity" = 'Todo' AND "entityId" = $1
         ORDER BY id DESC`,
        [encodeAiaoRxChangeEntityId(todo.id)]
      );
      expect(changes.rows).toHaveLength(1);
      expect(changes.rows[0].branchId).toBe('feature-branch');
    });

    // 一条分支至多被一个检出位持有（US-314 B1.2）。点亮目标分支时写的是哨兵，正好把持有键覆盖掉，
    // 唯一索引里始终只有一个哨兵、撞不上——只能在点亮之前问一句「它在不在别人手里」。
    it('切到被可写检出位持有的分支被拒：分支表一行不动，之后的写入仍记在原分支', async () => {
      const holderKey = '*worktree:wt1*';
      await rx.versionManager.createBranch('feature-branch');
      await adapter.query(`UPDATE "rx"."rx_branch" SET "activeKey" = $1::text WHERE "id" = 'feature-branch'`, [
        holderKey
      ]);

      await expect(rx.versionManager.switchBranch('feature-branch')).rejects.toBeInstanceOf(WorktreeBranchHeldError);

      const branches = await adapter.query<{ id: string; activated: boolean; activeKey: string | null }>(
        `SELECT "id", "activated", "activeKey" FROM "rx"."rx_branch" ORDER BY "id"`
      );
      expect(branches.rows).toEqual([
        { id: 'feature-branch', activated: false, activeKey: holderKey },
        { id: 'main', activated: true, activeKey: ACTIVE_BRANCH_KEY }
      ]);
      const todo = new Todo({ title: 'after-rejected-switch' });
      await todo.save();
      const changes = await adapter.query<{ branchId: string }>(
        `SELECT "branchId" FROM "rx"."rx_change" WHERE "entity" = 'Todo' AND "entityId" = $1`,
        [encodeAiaoRxChangeEntityId(todo.id)]
      );
      expect(changes.rows).toEqual([{ branchId: 'main' }]);
    });

    it('分支状态更新失败时回滚数据与 trigger', async () => {
      await rx.versionManager.createBranch('feature-branch');
      await adapter.query(`
        CREATE OR REPLACE FUNCTION "rx"."fail_branch_switch"()
        RETURNS TRIGGER AS $$
        BEGIN
          RAISE EXCEPTION 'injected branch switch failure';
        END;
        $$ LANGUAGE plpgsql
      `);
      await adapter.query(`
        CREATE TRIGGER "fail_branch_switch_trigger"
        BEFORE UPDATE ON "rx"."rx_branch"
        FOR EACH STATEMENT EXECUTE FUNCTION "rx"."fail_branch_switch"()
      `);

      try {
        await expect(rx.versionManager.switchBranch('feature-branch')).rejects.toThrow(
          'injected branch switch failure'
        );
      } finally {
        await adapter.query(`DROP TRIGGER IF EXISTS "fail_branch_switch_trigger" ON "rx"."rx_branch"`);
        await adapter.query(`DROP FUNCTION IF EXISTS "rx"."fail_branch_switch"()`);
      }

      await expect(rx.versionManager.getCurrentBranch()).resolves.toMatchObject({ id: 'main' });

      const todo = new Todo({ title: 'after-failed-switch' });
      await todo.save();
      const changes = await adapter.query<{ branchId: string }>(
        `SELECT "branchId" FROM "rx"."rx_change"
         WHERE "entity" = 'Todo' AND "entityId" = $1
         ORDER BY id DESC`,
        [encodeAiaoRxChangeEntityId(todo.id)]
      );
      expect(changes.rows).toHaveLength(1);
      expect(changes.rows[0].branchId).toBe('main');
    });
  });
});
