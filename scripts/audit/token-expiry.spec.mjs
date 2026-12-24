import assert from 'node:assert/strict';
import { test } from 'node:test';

import { findExpiringTokens } from './token-expiry.mjs';

const now = Date.parse('2026-12-24T00:00:00Z');
const encode = value => Buffer.from(value).toString('base64url');
const token = claims =>
  [encode('{"alg":"HS256","typ":"JWT"}'), claims, encode('signature-of-32-bytes-xxxxxxxxxx')].join('.');
const expiring = date => token(encode(JSON.stringify({ role: 'anon', exp: Date.parse(date) / 1000 })));

test('剩余不足 60 天和已经过期的令牌都报出角色与到期日，不带令牌原文', () => {
  assert.deepEqual(findExpiringTokens(`ANON_KEY=${expiring('2027-01-09T23:00:00Z')}`, now), ['anon，2027-01-09 过期']);
  assert.deepEqual(findExpiringTokens(expiring('2026-01-01'), now), ['anon，2026-01-01 过期']);
});

test('正好剩 60 天的通过，少一秒就报错', () => {
  const at = left => expiring(new Date(now + left).toISOString());

  assert.deepEqual(findExpiringTokens(at(60 * 86_400_000), now), []);
  assert.equal(findExpiringTokens(at(60 * 86_400_000 - 1000), now).length, 1);
});

// Supabase 官方演示密钥的载荷是带换行缩进的 JSON，编码后不以 `eyJ` 开头，按常见写法匹配会整个漏掉。
test('载荷是带缩进的 JSON 时也认得出来', () => {
  const payload = encode('{ \n    "role": "service_role",\n    "exp": 1799535600\n}');

  assert.ok(!payload.startsWith('eyJ'));
  assert.deepEqual(findExpiringTokens(`- key: ${token(payload)}`, now), ['service_role，2027-01-09 过期']);
});

test('同一行有几个令牌时逐个检查', () => {
  const line = `${expiring('2100-01-01')} ${expiring('2027-01-01')}`;

  assert.deepEqual(findExpiringTokens(line, now), ['anon，2027-01-01 过期']);
});

test('没有到期时间的令牌，和只是长得像的字符串，都不算', () => {
  for (const text of [token(encode('{"role":"anon"}')), token(encode('not json at all')), 'import a.b.c'])
    assert.deepEqual(findExpiringTokens(text, now), []);
});
