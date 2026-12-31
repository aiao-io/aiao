import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bootstrapTask,
  changeLogConfirmed,
  installApplication,
  installMode,
  memberRole,
  schemaExitCode
} from './bootstrap-task.js';

describe('部署命令行的任务分发', () => {
  it('每个任务旗标对应一个任务，不带参数才是初始化工作区', () => {
    expect(bootstrapTask([])).toBe('initialize');
    expect(bootstrapTask(['--install'])).toBe('install');
    expect(bootstrapTask(['--verify-install'])).toBe('verify-install');
    expect(bootstrapTask(['--application-baseline'])).toBe('application-baseline');
    expect(bootstrapTask(['--service-password'])).toBe('service-password');
    expect(bootstrapTask(['--archive-audit'])).toBe('archive-audit');
    expect(bootstrapTask(['--schema-dry-run'])).toBe('schema-dry-run');
    expect(bootstrapTask(['--schema-register'])).toBe('schema-register');
    expect(bootstrapTask(['--add-member'])).toBe('add-member');
    expect(() => bootstrapTask(['--schema-dry-run', '--schema-register'])).toThrow('Choose one bootstrap task');
    expect(bootstrapTask(['--install', '--install'])).toBe('install');
  });
  it('拼错或未知的参数直接报错，不会静默落入会真实写库的初始化分支', () => {
    // 只装产品迁移的旧旗标 --migrate 已经没有了（ADMIN-US-281）：没有任何入口绕过安装清单
    for (const args of [['--migrate'], ['--instal'], ['install'], ['--install', '--verbose'], ['--Install']])
      expect(() => bootstrapTask(args), args.join(' ')).toThrow(/Unknown bootstrap arguments/);
  });
  it('同时给出两个任务旗标时报错，而不是按先后静默只执行其中一个', () => {
    expect(() => bootstrapTask(['--archive-audit', '--install'])).toThrow(/one bootstrap task/);
  });
});

describe('安装方式与成员角色的环境变量', () => {
  it('ADMIN_INSTALL_MODE：不给或给空串是独占一个库，host 是装进已有业务的库，其余取值报错', () => {
    expect([installMode(undefined), installMode(''), installMode('standalone'), installMode('host')]).toEqual([
      'standalone',
      'standalone',
      'standalone',
      'host'
    ]);
    for (const value of ['Host', 'embedded']) expect(() => installMode(value)).toThrow(/ADMIN_INSTALL_MODE/);
  });
  it('ADMIN_INSTALL_APPLICATION：不给或给空串是没有应用自己的迁移，相对路径从当前目录算起；宿主模式给了就报错', () => {
    for (const mode of ['standalone', 'host'] as const)
      expect([installApplication(undefined, mode), installApplication('', mode)]).toEqual([undefined, undefined]);
    expect(installApplication('/srv/app', 'standalone')).toBe('/srv/app');
    expect(installApplication('app/database', 'standalone')).toBe(path.join(process.cwd(), 'app/database'));
    expect(() => installApplication('/srv/app', 'host')).toThrow(/ADMIN_INSTALL_APPLICATION/);
  });
  it('ADMIN_INSTALL_CHANGE_LOG_CONFIRMED：不给或给空串是没有确认，只有 on 是确认，其余取值报错，不当成确认也不当成没有', () => {
    expect([changeLogConfirmed(undefined), changeLogConfirmed(''), changeLogConfirmed('on')]).toEqual([
      false,
      false,
      true
    ]);
    for (const value of ['ON', 'true', '1', 'off', 'yes'])
      expect(() => changeLogConfirmed(value)).toThrow(/ADMIN_INSTALL_CHANGE_LOG_CONFIRMED/);
  });
  it('ADMIN_MEMBER_ROLE：五个角色预设之一，缺少或拼错都报错', () => {
    expect(memberRole('editor')).toBe('editor');
    for (const value of [undefined, '', 'owner', 'custom'])
      expect(() => memberRole(value)).toThrow(/ADMIN_MEMBER_ROLE/);
  });
});

describe('数据模式演练与登记的退出状态（ADMIN-US-246 AC#3、AC#4）', () => {
  it('不能升级时退出状态非零，流水线停在这一步；会升级、已升级与已是最新时为零', () => {
    expect(schemaExitCode({ status: 'rejected' })).toBe(1);
    for (const status of ['upgradable', 'upgraded', 'current'] as const) expect(schemaExitCode({ status })).toBe(0);
  });
});
