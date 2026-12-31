import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { secretsIn } from '../scripts/check-secrets.mjs';

// 假密钥一律在运行时拼出来：这份用例自己也在扫描范围里，字面量写进源码会让扫描一直是红的。
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (role: string) => [encode({ alg: 'HS256', typ: 'JWT' }), encode({ role }), 'c2lnbmF0dXJl'].join('.');
const secretKey = ['sb', 'secret', 'Q'.repeat(24)].join('_');
const databaseUrl = (password: string) => ['postgres', '://admin:', password, '@db.example.com:5432/postgres'].join('');
const pem = (kind: string) => ['-----BEGIN', kind, 'KEY-----'].join(' ');
const part = (char: string) => char.repeat(43);
const ecPublic = { kty: 'EC', crv: 'P-256', x: part('X'), y: part('Y'), kid: 'signing-1' };
const ecPrivate = { ...ecPublic, d: part('D') };
const rsaPublic = { kty: 'RSA', n: part('N'), e: 'AQAB', dp: 'not-a-private-key-component' };
const shared = { kty: 'oct', k: part('K') };

const rulesIn = (text: string) => secretsIn(text).map(({ rule }) => rule);

describe('密钥的值', () => {
  it.each([
    ['服务端角色的 JWT', jwt('service_role'), 'service-role-jwt'],
    ['数据库管理员的 JWT', jwt('supabase_admin'), 'service-role-jwt'],
    ['Supabase 的 secret key', secretKey, 'secret-api-key'],
    ['带口令的数据库连接串', databaseUrl('hunter2'), 'database-url'],
    ['PEM 私钥', pem('PRIVATE'), 'private-key'],
    ['带类型的 PEM 私钥', pem('RSA PRIVATE'), 'private-key'],
    ['JWK 私钥', JSON.stringify(ecPrivate), 'jwk-private-key'],
    ['私钥分量排在前面、换行缩进的 JWK', JSON.stringify({ d: part('D'), ...ecPublic }, null, 2), 'jwk-private-key'],
    ['转义进字符串里的 JWK', JSON.stringify(JSON.stringify(ecPrivate)), 'jwk-private-key'],
    ['对象字面量写的 JWK', `{ kty: 'OKP', x: '${part('X')}', d: '${part('D')}' }`, 'jwk-private-key'],
    ['对称密钥的 JWK', JSON.stringify(shared), 'jwk-private-key']
  ])('认出%s', (_name, text, rule) => {
    expect(rulesIn(`const value = ${text};`)).toEqual([rule]);
  });

  it('同一组密钥里的每把私钥都报出，公钥不报', () => {
    expect(rulesIn(JSON.stringify({ keys: [ecPublic, ecPrivate, rsaPublic, shared] }))).toEqual([
      'jwk-private-key',
      'jwk-private-key'
    ]);
  });

  it.each([
    ['下发给浏览器的匿名 JWT', jwt('anon')],
    ['可发布密钥', 'sb_publishable_fixture_key_value'],
    ['口令写成占位的连接串', [databaseUrl('${PASSWORD}'), databaseUrl('[YOUR-PASSWORD]')].join('\n')],
    ['公钥 JWK', JSON.stringify([ecPublic, rsaPublic])],
    ['私钥分量写成占位的 JWK', JSON.stringify({ ...ecPublic, d: '<private-key>' })],
    ['服务端的变量名', "process.env['ADMIN_DATABASE_URL']"]
  ])('放过%s', (_name, text) => {
    expect(secretsIn(text)).toEqual([]);
  });

  it('报出所在行，预览打码', () => {
    const [found] = secretsIn(`第一行\nconst key = '${secretKey}';\n`);
    expect(found.line).toBe(2);
    expect(found.preview).not.toContain(secretKey);
    expect(secretsIn(JSON.stringify(ecPrivate))[0].preview).not.toContain(part('D').slice(0, 8));
  });
});

describe('命令', () => {
  const script = fileURLToPath(new URL('../scripts/check-secrets.mjs', import.meta.url));
  let repository = '';
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(repository, file)), { recursive: true });
      writeFileSync(path.join(repository, file), text);
    }
    execFileSync('git', ['add', '.'], { cwd: repository });
  };
  const scan = (...directories: string[]) =>
    spawnSync(process.execPath, [script, ...directories], { cwd: path.join(repository, 'package'), encoding: 'utf8' });

  beforeEach(() => {
    repository = mkdtempSync(path.join(tmpdir(), 'collaboration-secrets-'));
    execFileSync('git', ['init', '-q'], { cwd: repository });
    write({ 'package/README.md': 'clean\n', 'e2e/page.ts': 'export {};\n' });
  });
  afterEach(() => rmSync(repository, { recursive: true, force: true }));

  it('每个目录里跟踪的文件都没有密钥时通过', () => {
    const result = scan('.', '../e2e');
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('任一目录里有密钥就失败，写明文件与行号，不打出密钥', () => {
    write({ 'e2e/page.ts': `// 说明\nconst key = '${secretKey}';\n` });
    expect(scan('.').status).toBe(0);
    const result = scan('.', '../e2e');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('../e2e/page.ts:2 secret-api-key ');
    expect(result.stderr).not.toContain(secretKey);
  });

  it('跳过二进制文件，以及已跟踪、工作区里已经删掉的文件', () => {
    write({ 'package/logo.png': `\0${secretKey}`, 'package/gone.md': 'clean\n' });
    rmSync(path.join(repository, 'package/gone.md'));
    expect(scan('.').status).toBe(0);
  });

  it('没有给目录、目录不存在都算失败，不当成没有命中', () => {
    expect(scan().status).not.toBe(0);
    expect(scan('../missing').status).not.toBe(0);
  });
});

it('test 目标先跑密钥扫描，范围是协作包与它自己的全栈用例项目，不用缓存的结果', () => {
  const { targets } = JSON.parse(readFileSync(new URL('../project.json', import.meta.url), 'utf8'));
  expect(targets.test.dependsOn).toContain('secrets-check');
  expect(targets['secrets-check']).toMatchObject({
    cache: false,
    options: {
      cwd: 'packages/rx-collaboration',
      command: 'node scripts/check-secrets.mjs . ../../apps/rx-collaboration-e2e'
    }
  });
});
