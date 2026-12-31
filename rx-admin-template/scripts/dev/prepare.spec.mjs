import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deployedWorkspace, ownerEmail, shopRoot } from '../../deploy/scripts/lib/paths.mjs';
import { memberAccounts } from './accounts.mjs';
import { developmentSpaces, installDevelopment, prepareDevelopment } from './prepare.mjs';

const secrets = {
  ANON_KEY: 'anon',
  SERVICE_ROLE_KEY: 'service',
  ADMIN_SERVICE_PASSWORD: 'pw',
  ADMIN_BOOTSTRAP_KEY: 'key'
};
const owner = { id: 'owner-id', email: ownerEmail, verified: true };

/** 每一步都只记录调用顺序与参数的替身。 */
function steps(overrides = {}) {
  const calls = [];
  const record =
    (name, value) =>
    async (...args) => {
      calls.push([name, ...args]);
      return value;
    };
  return {
    calls,
    steps: {
      assertDocker: record('docker'),
      startStack: record('stack'),
      loadEnv: record('env', secrets),
      readOwner: record('owner', owner),
      install: record('install', ['0001.sql']),
      setServicePassword: record('servicePassword'),
      waitForProjections: record('projections'),
      initialize: record('initialize'),
      ensureAuthUsers: record(
        'authUsers',
        new Map(memberAccounts.map(account => [account.email, `${account.key}-id`]))
      ),
      activeMembers: async workspace => {
        calls.push(['members', workspace]);
        return new Set(['owner-id']);
      },
      ensureMemberships: async input => {
        calls.push(['memberships', input]);
        return input.workspace.teamId === deployedWorkspace.teamId ? ['editor@admin-template.local'] : [];
      },
      ...overrides
    }
  };
}

describe('nx dev 的本地栈准备', () => {
  it('依次起栈、按安装清单安装、设专用角色口令、等只读投影、初始化团队、准备账号与成员', async () => {
    const { calls, steps: injected } = steps();
    await prepareDevelopment(injected);
    assert.deepEqual(
      calls.map(([name]) => name),
      [
        'docker',
        'stack',
        'env',
        'owner',
        'install',
        'servicePassword',
        'projections',
        'initialize',
        'authUsers',
        'members',
        'memberships'
      ]
    );
    assert.deepEqual(calls.find(([name]) => name === 'servicePassword').slice(1), ['pw']);
    assert.deepEqual(calls.find(([name]) => name === 'projections').slice(1), ['anon']);
  });

  it('一个工作台按稳定键初始化，初始管理员取自本地栈，主干保护是可信初始化的默认档，不清空审批阶段（ADMIN-US-237，D-25）', async () => {
    const { calls, steps: injected } = steps();
    await prepareDevelopment(injected);
    assert.deepEqual(developmentSpaces, [deployedWorkspace]);
    assert.deepEqual(
      calls.filter(([name]) => name === 'initialize').map(([, input]) => input),
      developmentSpaces.map(space => ({
        teamId: space.teamId,
        appId: space.appId,
        name: space.name,
        bootstrapKey: secrets.ADMIN_BOOTSTRAP_KEY,
        admin: owner
      }))
    );
    assert.equal(
      calls.find(([name]) => name === 'clearStages'),
      undefined
    );
  });

  it('管理员以外的测试账号先在 Auth 里备好，再按账号 ID 与定义的权限交给成员准备', async () => {
    const { calls, steps: injected } = steps();
    const summary = await prepareDevelopment(injected);
    const [, emails, auth] = calls.find(([name]) => name === 'authUsers');
    assert.deepEqual(
      emails,
      memberAccounts.map(account => account.email)
    );
    assert.equal(auth.serviceKey, secrets.SERVICE_ROLE_KEY);
    const inputs = calls.filter(([name]) => name === 'memberships').map(([, input]) => input);
    assert.deepEqual(
      inputs.map(input => input.workspace),
      developmentSpaces.map(space => ({ teamId: space.teamId, appId: space.appId }))
    );
    assert.deepEqual(
      calls.filter(([name]) => name === 'members').map(([, workspace]) => workspace),
      developmentSpaces.map(space => ({ teamId: space.teamId, appId: space.appId }))
    );
    for (const input of inputs) {
      assert.deepEqual(input.owner, owner);
      assert.deepEqual(input.activeMembers, new Set(['owner-id']));
      assert.deepEqual(
        input.members,
        memberAccounts.map(account => ({
          id: `${account.key}-id`,
          email: account.email,
          permissions: account.permissions
        }))
      );
    }
    assert.deepEqual(summary, {
      migrations: ['0001.sql'],
      added: [{ workspace: deployedWorkspace.name, emails: ['editor@admin-template.local'] }]
    });
  });

  it('任一步失败即停止，后面的步骤不执行', async () => {
    const { calls, steps: injected } = steps({
      install: async () => {
        throw new Error('安装步骤停止：起点是「product-only」');
      }
    });
    await assert.rejects(prepareDevelopment(injected), /安装步骤停止/);
    assert.deepEqual(
      calls.map(([name]) => name),
      ['docker', 'stack', 'env', 'owner']
    );
  });
});

describe('本地开发的安装步骤（ADMIN-US-281）', () => {
  const pool = { connect: async () => ({ release: () => undefined }) };
  it('只装了产品迁移的旧本地栈：停止并提示从零重建，不做核对', async () => {
    let verified = false;
    const refused = Object.assign(new Error('安装步骤停止：起点是「product-only」'), { name: 'InstallRefused' });
    const server = {
      installAdmin: async () => {
        throw refused;
      },
      verifyInstallSet: async () => {
        verified = true;
        return [];
      }
    };
    await assert.rejects(installDevelopment(server, pool), /local-down -- --volumes/);
    assert.equal(verified, false);
  });
  it('旧版平台的本地栈升级时停在重做日志：列出的内容原样带上，提示从零重建', async () => {
    const review = Object.assign(new Error('public.todos, column color, 3 rows'), { name: 'ChangeLogReview' });
    const server = {
      installAdmin: async () => {
        throw review;
      },
      verifyInstallSet: async () => []
    };
    await assert.rejects(installDevelopment(server, pool), error => {
      assert.match(error.message, /^public\.todos, column color, 3 rows\n/);
      assert.match(error.message, /local-down -- --volumes/);
      assert.equal(error.cause, review);
      return true;
    });
  });
  it('安装出了别的错误：原样抛出，不提从零重建', async () => {
    const failure = new Error('connection terminated');
    const server = {
      installAdmin: async () => {
        throw failure;
      },
      verifyInstallSet: async () => []
    };
    await assert.rejects(installDevelopment(server, pool), error => error === failure);
  });
  it('安装与核对都带着商城的应用目录；核对有偏差时逐条列出并失败，没有偏差时返回执行过的协作包迁移与商城迁移', async () => {
    const given = [];
    const server = {
      installAdmin: async (_client, { application }) => {
        given.push(application);
        return { migrations: ['a.sql'], application: ['shop.sql'] };
      },
      verifyInstallSet: async (_client, { application }) => {
        given.push(application);
        return ['row level security disabled on rx_change'];
      }
    };
    await assert.rejects(installDevelopment(server, pool), /row level security disabled/);
    assert.deepEqual(given, [shopRoot, shopRoot]);
    assert.deepEqual(await installDevelopment({ ...server, verifyInstallSet: async () => [] }, pool), [
      'a.sql',
      'shop.sql'
    ]);
  });
});
