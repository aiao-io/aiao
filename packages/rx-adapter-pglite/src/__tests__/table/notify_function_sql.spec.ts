import { describe, expect, it } from 'vitest';
import {
  generateNotifyFunctionSQL,
  generateNotifyInfrastructureSQL,
  generateNotifyTriggerSQL,
  removeNotifyTriggerSQL
} from '../../table/notify_function_sql.js';

describe('notify_function_sql', () => {
  it('generates reusable notify_change function SQL', () => {
    const sql = generateNotifyFunctionSQL();
    expect(sql).toContain('CREATE OR REPLACE FUNCTION notify_change()');
    expect(sql).toContain('pg_notify');
    expect(sql).toContain("TG_OP = 'DELETE'");
  });

  it('uses rx schema for system tables and public otherwise', () => {
    const system = generateNotifyTriggerSQL('rx_change');
    expect(system).toContain("schemaname = 'rx'");
    expect(system).toContain('"rx"."rx_change"');

    const publicTable = generateNotifyTriggerSQL('users');
    expect(publicTable).toContain("schemaname = 'public'");
    expect(publicTable).toContain('"public"."users"');
  });

  it('removes triggers with matching schema', () => {
    expect(removeNotifyTriggerSQL('rx_branch')).toContain('"rx"."rx_branch"');
    expect(removeNotifyTriggerSQL('orders')).toContain('"public"."orders"');
  });

  it('builds full infrastructure with default and custom watch tables', () => {
    const defaults = generateNotifyInfrastructureSQL();
    expect(defaults).toContain('notify_change()');
    expect(defaults).toContain('rx_change_notify_trigger');
    expect(defaults).toContain('rx_branch_notify_trigger');
    expect(defaults).toContain('rx_migration_notify_trigger');

    const custom = generateNotifyInfrastructureSQL(['custom_table']);
    expect(custom).toContain('custom_table_notify_trigger');
    expect(custom).not.toContain('rx_change_notify_trigger');
  });
});
