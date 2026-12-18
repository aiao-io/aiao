import { describe, expect, it } from 'vitest';
import { AiaoRxChangeRecordTally, countChangeRecordsOf } from '../change-record-tally.js';

describe('AiaoRxChangeRecordTally / countChangeRecordsOf（US-226）', () => {
  it('同一事务算一条，不在事务里的各算一条', () => {
    expect(countChangeRecordsOf([{ transactionId: 't1' }, { transactionId: 't1' }, {}, { transactionId: null }])).toBe(
      3
    );
    expect(countChangeRecordsOf([])).toBe(0);
  });

  it('跨批次累计：已数过的事务不再计，add 交回这一批新增的条数', () => {
    const tally = new AiaoRxChangeRecordTally();

    expect(tally.add([{ transactionId: 't1' }, { transactionId: 't1' }])).toBe(1);
    expect(tally.add([{ transactionId: 't1' }, { transactionId: 't2' }, {}])).toBe(2);
    tally.addStandalone(4);

    expect(tally.count).toBe(7);
  });
});
