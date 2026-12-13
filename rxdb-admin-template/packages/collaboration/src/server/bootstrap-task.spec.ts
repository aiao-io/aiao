import { describe, expect, it } from 'vitest';
import { bootstrapTask, schemaExitCode } from './bootstrap-task.js';

describe('部署命令行的任务分发', () => {
  it('每个任务旗标对应一个任务，不带参数才是初始化工作区', () => {
    expect(bootstrapTask([])).toBe('initialize');
    expect(bootstrapTask(['--migrate'])).toBe('migrate');
    expect(bootstrapTask(['--service-password'])).toBe('service-password');
    expect(bootstrapTask(['--archive-audit'])).toBe('archive-audit');
    expect(bootstrapTask(['--schema-dry-run'])).toBe('schema-dry-run');
    expect(bootstrapTask(['--schema-register'])).toBe('schema-register');
    expect(() => bootstrapTask(['--schema-dry-run', '--schema-register'])).toThrow('Choose one bootstrap task');
    expect(bootstrapTask(['--migrate', '--migrate'])).toBe('migrate');
  });
  it('拼错或未知的参数直接报错，不会静默落入会真实写库的初始化分支', () => {
    for (const args of [['--migrat'], ['migrate'], ['--migrate', '--verbose'], ['--Migrate']])
      expect(() => bootstrapTask(args), args.join(' ')).toThrow(/Unknown bootstrap arguments/);
  });
  it('同时给出两个任务旗标时报错，而不是按先后静默只执行其中一个', () => {
    expect(() => bootstrapTask(['--archive-audit', '--migrate'])).toThrow(/one bootstrap task/);
  });
});

describe('数据模式演练与登记的退出状态（ADMIN-US-246 AC#3、AC#4）', () => {
  it('不能升级时退出状态非零，流水线停在这一步；会升级、已升级与已是最新时为零', () => {
    expect(schemaExitCode({ status: 'rejected' })).toBe(1);
    for (const status of ['upgradable', 'upgraded', 'current'] as const) expect(schemaExitCode({ status })).toBe(0);
  });
});
