import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { confirmedAccount } from './repository.js';

/**
 * 初始化之前核对首名管理员（ADMIN-US-291）：以迁移所有者的连接读认证服务的 `auth.users`，不经认证服务的管理接口，也就不要它的密钥。
 * 命令本身在真实 PostgreSQL 上的用例见 `install-host.integration.spec.ts`。
 */
let db: PGlite;
const account = async (email: string | null, confirmed: boolean): Promise<string> => {
  const id = randomUUID();
  await db.query('INSERT INTO auth.users VALUES ($1, $2, $3)', [id, email, confirmed ? new Date() : null]);
  return id;
};

beforeAll(async () => {
  db = new PGlite();
  await db.exec(
    'CREATE SCHEMA auth; CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, email_confirmed_at timestamptz);'
  );
});
afterAll(async () => {
  await db.close();
});

describe('按标识取邮箱已确认的账号', () => {
  it('交出库里的标识与规范写法的邮箱；标识的大小写不论', async () => {
    const id = await account(' Admin@Example.Test ', true);
    const expected = { id, email: 'admin@example.test', verified: true };
    expect(await confirmedAccount(db, id)).toEqual(expected);
    expect(await confirmedAccount(db, id.toUpperCase())).toEqual(expected);
  });

  it('没有这个账号、标识不是 UUID、邮箱没有确认或没有邮箱：同一句说明', async () => {
    const refused = [
      randomUUID(),
      'not-a-uuid',
      await account('pending@example.test', false),
      await account(null, true),
      await account(' ', true)
    ];
    for (const id of refused)
      await expect(confirmedAccount(db, id), id).rejects.toMatchObject({
        code: 'not_found',
        message: '找不到这个账号，或者它的邮箱还没有确认'
      });
  });

  it('读不到 auth.users 时交出数据库自己的错误，不说成账号没有确认', async () => {
    const bare = new PGlite();
    await expect(confirmedAccount(bare, randomUUID())).rejects.toMatchObject({ code: '42P01' });
    await bare.close();
  });
});
