import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { secretNames } from './lib/env.mjs';
import { enumerated, httpStatuses, monitorReport } from './lib/monitor-report.mjs';

/** 混进各处响应正文的标记：报告里一处都不能出现（网络上读回的原文不落盘，CodeQL js/http-to-file-access）。 */
const marker = 'MARKER-<script>alert(1)</script>';

const healthy = {
  status: 'ok',
  entry: 'edge',
  release: 'r1',
  note: marker,
  checks: { database: { status: 'ok', latencyMs: 2 }, auth: { status: 'ok' } }
};
const databaseDown = {
  status: 'unavailable',
  checks: { database: { status: 'unavailable', reason: marker, code: 'ENOTFOUND' }, auth: { status: 'ok' } }
};
const authDown = {
  status: 'unavailable',
  checks: { database: { status: 'ok' }, auth: { status: 'unavailable', reason: marker } }
};

/** 一次演练在内存里的原始结果（monitor-drill.mjs 的 `result`，交给 monitorReport 的就是它）。 */
const run = () => ({
  at: '2026-12-20T00:00:00.000Z',
  release: 'r20261220-000000-abc1234',
  functions: 'r20261220-000000-abc1234',
  health: {
    direct: { status: 200, body: healthy },
    viaSites: {
      react: { status: 200, body: healthy },
      angular: { status: 200, body: healthy },
      vue: { status: 502, body: marker }
    },
    leaked: ['ANON_KEY', marker]
  },
  outages: { database: databaseDown, auth: authDown, recovered: healthy },
  fault: { status: 500, body: { error: 'internal', message: marker, details: {} } },
  collector: {
    events: 1,
    report: { entry: 'edge', source: 'request', error: { code: 'P0001', message: marker, stack: marker } }
  },
  logs: { lines: 2, sample: marker },
  memberFaults: {
    invite: { status: 400, body: { code: 'P0001', message: marker } },
    decline: { status: 418, body: { code: marker, message: marker } }
  },
  memberLogs: { databaseFaults: 2, restLines: 7 },
  checks: { healthOk: false, returns500Internal: true },
  leaked: ['invitee', 'JWT_SECRET', marker]
});

describe('监控演练的报告：只写判定与按词表归一的摘要', () => {
  it('enumerated：词表里的取值原样交出，其余一律 other', () => {
    assert.equal(enumerated(503, httpStatuses), 503);
    assert.equal(enumerated('503', httpStatuses), 'other');
    assert.equal(enumerated(299, httpStatuses), 'other');
    assert.equal(enumerated(marker, ['ok', 'unavailable']), 'other');
    assert.equal(enumerated(undefined, ['ok']), 'other');
    assert.equal(enumerated({ toString: () => 'ok' }, ['ok']), 'other');
  });

  it('响应正文里的任何内容都不进报告；状态与错误码按词表归一，计数与判定照写', () => {
    const report = monitorReport(run());
    assert.equal(JSON.stringify(report).includes('MARKER'), false);
    assert.deepEqual(report, {
      kind: 'monitor',
      at: '2026-12-20T00:00:00.000Z',
      release: 'r20261220-000000-abc1234',
      functions: 'r20261220-000000-abc1234',
      checks: { healthOk: false, returns500Internal: true },
      leaked: ['invitee', 'JWT_SECRET'],
      health: {
        direct: { status: 200, state: 'ok', database: 'ok', auth: 'ok' },
        viaSites: {
          react: { status: 200, state: 'ok', database: 'ok', auth: 'ok' },
          angular: { status: 200, state: 'ok', database: 'ok', auth: 'ok' },
          vue: { status: 502, state: 'other', database: 'other', auth: 'other' }
        },
        leaked: ['ANON_KEY']
      },
      outages: {
        database: { state: 'unavailable', database: 'unavailable', auth: 'ok' },
        auth: { state: 'unavailable', database: 'ok', auth: 'unavailable' },
        recovered: { state: 'ok', database: 'ok', auth: 'ok' }
      },
      fault: { status: 500, error: 'internal' },
      collector: { entry: 'edge', source: 'request', code: 'P0001' },
      logs: { lines: 2 },
      memberFaults: { invite: { status: 400, code: 'P0001' }, decline: { status: 'other', code: 'other' } },
      memberLogs: { databaseFaults: 2, restLines: 7 }
    });
  });

  it('泄露项只列演练登记过的敏感值名字（含 .env.local 的密钥名），判定只认真正的 true', () => {
    const report = monitorReport({
      ...run(),
      checks: { healthOk: 'true', recovered: 1, noSensitiveValues: true },
      leaked: [...secretNames, 'otp', 'unknown']
    });
    assert.deepEqual(report.checks, { healthOk: false, recovered: false, noSensitiveValues: true });
    assert.deepEqual(report.leaked, ['otp', ...secretNames]);
  });
});
