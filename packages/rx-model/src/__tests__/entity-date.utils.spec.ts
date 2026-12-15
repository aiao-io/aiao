/**
 * 日期字段的值约定（US-548 阶段 B）。
 *
 * 纯日期存所选日历日的 UTC 零点，读回时不随时区错一天；纯时间可以存；日期加时刻按本地时间。
 * 每条断言在 UTC 以西（America/New_York）与以东（Asia/Shanghai）各跑一遍。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  dateFieldDisplay,
  readDateFieldParts,
  writeDateFieldParts,
  type DateFieldDisplay
} from '../entity-date.utils.js';
import { formatEntityFieldValue } from '../entity-value.utils.js';

const ZONES = ['America/New_York', 'Asia/Shanghai'] as const;

function useTimeZone(zone: string): void {
  let previous: string | undefined;
  beforeEach(() => {
    previous = process.env['TZ'];
    process.env['TZ'] = zone;
  });
  afterEach(() => {
    if (previous === undefined) delete process.env['TZ'];
    else process.env['TZ'] = previous;
  });
}

describe('dateFieldDisplay', () => {
  it('没有 format 或 format 不是 dateTime 时按日期加时刻', () => {
    expect(dateFieldDisplay({})).toBe('datetime');
    expect(dateFieldDisplay({ format: { kind: 'dateTime' } })).toBe('datetime');
    expect(dateFieldDisplay({ format: { kind: 'email' } })).toBe('datetime');
  });

  it('按 dateTime 的 display 取显示方式', () => {
    const displays: DateFieldDisplay[] = ['date', 'time', 'datetime'];
    for (const display of displays) {
      expect(dateFieldDisplay({ format: { kind: 'dateTime', display } })).toBe(display);
    }
  });
});

describe.each(ZONES)('日期值约定（%s）', zone => {
  useTimeZone(zone);

  it('时区切换生效', () => {
    const offset = new Date('2026-12-10T00:00:00.000Z').getTimezoneOffset();
    expect(offset).toBe(zone === 'America/New_York' ? 300 : -480);
  });

  describe('纯日期', () => {
    it('写入所选日历日的 UTC 零点', () => {
      expect(writeDateFieldParts({ date: '2026-12-10', time: null }, 'date')).toBe('2026-12-10T00:00:00.000Z');
    });

    it('UTC 零点读回同一个日历日，反复读写不漂移', () => {
      const stored = '2026-12-10T00:00:00.000Z';
      expect(readDateFieldParts(stored, 'date')).toEqual({ date: '2026-12-10', time: null });
      let value: string | null = stored;
      for (let i = 0; i < 3; i++) value = writeDateFieldParts(readDateFieldParts(value, 'date'), 'date');
      expect(value).toBe(stored);
    });

    it('旧版表格编辑器写入的本地零点按本地取日', () => {
      const localMidnight = new Date(2026, 11, 10).toISOString();
      expect(readDateFieldParts(localMidnight, 'date')).toEqual({ date: '2026-12-10', time: null });
    });

    it('显示为所选日历日', () => {
      expect(formatEntityFieldValue('date', '2026-12-10T00:00:00.000Z', { kind: 'dateTime', display: 'date' })).toBe(
        new Date(2026, 11, 10).toLocaleDateString()
      );
    });

    it('空值写入 null', () => {
      expect(writeDateFieldParts({ date: null, time: null }, 'date')).toBeNull();
    });

    it('不存在的日历日直接报错', () => {
      expect(() => writeDateFieldParts({ date: '2026-02-30', time: null }, 'date')).toThrow(RangeError);
      expect(() => writeDateFieldParts({ date: '2026/12/10', time: null }, 'date')).toThrow(RangeError);
    });
  });

  describe('纯时间', () => {
    it('没有原值时落在 1970-01-01 的本地时刻', () => {
      const stored = writeDateFieldParts({ date: null, time: '09:30' }, 'time');
      expect(stored).toBe(new Date(1970, 0, 1, 9, 30).toISOString());
      expect(readDateFieldParts(stored, 'time')).toEqual({ date: null, time: '09:30' });
    });

    it('有原值时保留原值的本地日期', () => {
      const previous = '2026-01-02T03:04:00.000Z';
      const local = new Date(previous);
      const stored = writeDateFieldParts({ date: null, time: '09:30' }, 'time', previous);
      expect(stored).toBe(new Date(local.getFullYear(), local.getMonth(), local.getDate(), 9, 30).toISOString());
      expect(readDateFieldParts(stored, 'time')).toEqual({ date: null, time: '09:30' });
    });

    it('空值写入 null；不合法的时刻直接报错', () => {
      expect(writeDateFieldParts({ date: null, time: null }, 'time')).toBeNull();
      expect(() => writeDateFieldParts({ date: null, time: '25:00' }, 'time')).toThrow(RangeError);
      expect(() => writeDateFieldParts({ date: null, time: '9:3' }, 'time')).toThrow(RangeError);
    });
  });

  describe('日期加时刻', () => {
    it('按本地日期与时刻写入、读回', () => {
      const stored = writeDateFieldParts({ date: '2026-12-10', time: '09:30' }, 'datetime');
      expect(stored).toBe(new Date(2026, 11, 10, 9, 30).toISOString());
      expect(readDateFieldParts(stored, 'datetime')).toEqual({ date: '2026-12-10', time: '09:30' });
    });

    it('只有日期时取本地零点；没有日期写入 null', () => {
      expect(writeDateFieldParts({ date: '2026-12-10', time: null }, 'datetime')).toBe(
        new Date(2026, 11, 10).toISOString()
      );
      expect(writeDateFieldParts({ date: null, time: '09:30' }, 'datetime')).toBeNull();
    });
  });

  describe('读取', () => {
    it('接受 Date 与时间戳', () => {
      const date = new Date(2026, 11, 10, 9, 30);
      expect(readDateFieldParts(date, 'datetime')).toEqual({ date: '2026-12-10', time: '09:30' });
      expect(readDateFieldParts(date.getTime(), 'datetime')).toEqual({ date: '2026-12-10', time: '09:30' });
    });

    it('空值与无法解析的值读成两段都空', () => {
      for (const value of [null, undefined, '', 'not a date']) {
        expect(readDateFieldParts(value, 'datetime')).toEqual({ date: null, time: null });
      }
    });
  });
});
