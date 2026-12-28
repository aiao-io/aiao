import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

/** 比对脚本在模板根（部署验收也用它），按地址载入：它是纯 JS 的 Node 脚本，没有类型声明。 */
const script = fileURLToPath(new URL('../../../scripts/framework-parity.mjs', import.meta.url));
const { compareBilingualFrameworks, compareFrameworks } = (await import(pathToFileURL(script).href)) as Record<
  'compareBilingualFrameworks' | 'compareFrameworks',
  (...reports: object[]) => string[]
>;

type Status = 'expected' | 'unexpected' | 'flaky' | 'skipped';
/** 一份 Playwright JSON 报告：`cases` 是 [文件, 用例标题, 项目, 结果]。 */
function report(cases: [string, string, string, Status][]) {
  const files = new Map<string, Map<string, { projectName: string; status: Status }[]>>();
  for (const [file, title, projectName, status] of cases) {
    const specs = files.get(file) ?? new Map();
    specs.set(title, [...(specs.get(title) ?? []), { projectName, status }]);
    files.set(file, specs);
  }
  return {
    suites: [...files].map(([file, specs]) => ({
      title: file,
      file,
      specs: [],
      // describe 块：用例在嵌套的套件里
      suites: [
        {
          title: '外壳',
          file,
          specs: [...specs].map(([title, tests]) => ({ title, file, tests })),
          suites: []
        }
      ]
    }))
  };
}
const all = (file: string, title: string, status: Status = 'expected') =>
  (['react', 'angular', 'vue'] as const).map(
    project => [file, title, project, status] as [string, string, string, Status]
  );

describe('三端全栈用例的结果比对（ADMIN-US-225 AC#7）', () => {
  it('三端执行同一组用例文件与标题、结果一致时通过；只在已部署目标下的项目不参与比较', () => {
    const errors = compareFrameworks(
      report([
        ...all('shell/a.spec.ts', '甲'),
        ...all('shell/b.spec.ts', '乙', 'unexpected'),
        ['deployed-rls.spec.ts', 'RLS', 'rls', 'expected'],
        ['deployed-otp.spec.ts', 'OTP', 'otp-react', 'expected']
      ])
    );
    expect(errors).toEqual([]);
  });

  it('某端缺一条用例或独有一条用例时失败，并写明是哪一端、哪个文件与标题', () => {
    const errors = compareFrameworks(
      report([
        ...all('shell/a.spec.ts', '甲'),
        ['shell/b.spec.ts', '乙', 'react', 'expected'],
        ['shell/b.spec.ts', '乙', 'vue', 'expected']
      ])
    );
    expect(errors).toEqual(['angular 缺少用例：shell/b.spec.ts › 外壳 › 乙']);
  });

  it('按端跳过的用例使比对失败', () => {
    const errors = compareFrameworks(
      report([...all('shell/a.spec.ts', '甲').slice(0, 2), ['shell/a.spec.ts', '甲', 'vue', 'skipped']])
    );
    expect(errors).toEqual(['vue 跳过了用例：shell/a.spec.ts › 外壳 › 甲']);
  });

  it('三端结果不一致时失败', () => {
    const errors = compareFrameworks(
      report([...all('shell/a.spec.ts', '甲').slice(0, 2), ['shell/a.spec.ts', '甲', 'vue', 'unexpected']])
    );
    expect(errors).toEqual([
      '三端结果不一致：shell/a.spec.ts › 外壳 › 甲（react: expected，angular: expected，vue: unexpected）'
    ]);
  });

  it('某一端一条用例都没有执行时失败', () => {
    const errors = compareFrameworks(report([['shell/a.spec.ts', '甲', 'react', 'expected']]));
    expect(errors).toEqual([
      'angular 没有执行任何用例',
      'vue 没有执行任何用例',
      'angular 缺少用例：shell/a.spec.ts › 外壳 › 甲',
      'vue 缺少用例：shell/a.spec.ts › 外壳 › 甲'
    ]);
  });
});

const allEnglish = (file: string, title: string, status: Status = 'expected') =>
  (['react-en', 'angular-en', 'vue-en'] as const).map(
    project => [file, title, project, status] as [string, string, string, Status]
  );

const allFullflow = (file: string, title: string, status: Status = 'expected') =>
  (['fullflow-react', 'fullflow-angular', 'fullflow-vue'] as const).map(
    project => [file, title, project, status] as [string, string, string, Status]
  );
/** 完整拓扑里全流程一组的一条用例（英文一组的用例只关心中英两组时带上它，免得全流程一组的零用例混进期望）。 */
const flow = allFullflow('fullflow/a.spec.ts', '上架');

describe('英文一组（各故事 AC 的「界面语言中文与英文各一遍」）', () => {
  it('完整拓扑里英文一组与中文一组同样必须有用例：三个 -en 项目一条都没跑时失败', () => {
    const errors = compareBilingualFrameworks(report([...all('shell/a.spec.ts', '甲'), ...flow]));
    expect(errors).toEqual(['react-en 没有执行任何用例', 'angular-en 没有执行任何用例', 'vue-en 没有执行任何用例']);
  });

  it('中文与英文两组都有用例、各自三端一致时通过', () => {
    const errors = compareBilingualFrameworks(
      report([...all('shell/a.spec.ts', '甲'), ...allEnglish('shell/a.spec.ts', '甲'), ...flow])
    );
    expect(errors).toEqual([]);
  });

  it('只有一端的英文项目跑了用例时，另两端写明没有执行任何用例与缺少的用例', () => {
    const errors = compareBilingualFrameworks(
      report([...all('shell/a.spec.ts', '甲'), ['shell/a.spec.ts', '甲', 'react-en', 'expected'], ...flow])
    );
    expect(errors).toEqual([
      'angular-en 没有执行任何用例',
      'vue-en 没有执行任何用例',
      'angular-en 缺少用例：shell/a.spec.ts › 外壳 › 甲',
      'vue-en 缺少用例：shell/a.spec.ts › 外壳 › 甲'
    ]);
  });

  it('英文一组内同样比对：某端缺一条、按端跳过、结果不一致都失败，且不串到中文一组', () => {
    const errors = compareBilingualFrameworks(
      report([
        ...all('shell/a.spec.ts', '甲'),
        ...allEnglish('shell/a.spec.ts', '甲').slice(0, 2),
        ['shell/a.spec.ts', '甲', 'vue-en', 'skipped'],
        ...all('shell/b.spec.ts', '乙'),
        ['shell/b.spec.ts', '乙', 'react-en', 'expected'],
        ['shell/b.spec.ts', '乙', 'angular-en', 'unexpected'],
        ['shell/b.spec.ts', '乙', 'vue-en', 'expected'],
        ...flow
      ])
    );
    expect(errors).toEqual([
      'vue-en 跳过了用例：shell/a.spec.ts › 外壳 › 甲',
      '三端结果不一致：shell/b.spec.ts › 外壳 › 乙（react-en: expected，angular-en: unexpected，vue-en: expected）'
    ]);
  });

  it('已部署目标只有中文三端、没有 -en 项目：compareFrameworks 只要求中文一组，英文一组出现时照常比对', () => {
    const deployed = report([...all('shell/a.spec.ts', '甲'), ['deployed-rls.spec.ts', 'RLS', 'rls', 'expected']]);
    expect(compareFrameworks(deployed)).toEqual([]);
    // 同一份报告按完整拓扑的口径就是缺英文与全流程：零用例是失败，不是放行
    expect(compareBilingualFrameworks(deployed)).toHaveLength(6);
    const partial = report([...all('shell/a.spec.ts', '甲'), ['shell/a.spec.ts', '甲', 'react-en', 'expected']]);
    expect(compareFrameworks(partial)).toEqual([
      'angular-en 缺少用例：shell/a.spec.ts › 外壳 › 甲',
      'vue-en 缺少用例：shell/a.spec.ts › 外壳 › 甲'
    ]);
  });

  describe('命令行入口（scripts/e2e.mjs 与 CI 的三端比对都走它）', () => {
    const directory = mkdtempSync(join(tmpdir(), 'framework-parity-'));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));

    function run(name: string, cases: [string, string, string, Status][], env: Record<string, string> = {}) {
      const file = join(directory, `${name}.json`);
      writeFileSync(file, JSON.stringify(report(cases)));
      return spawnSync(process.execPath, [script, file], {
        encoding: 'utf8',
        env: { ...process.env, ADMIN_E2E_PARITY_ENGLISH: undefined, ADMIN_E2E_PARITY_FULLFLOW: undefined, ...env }
      });
    }

    it('中英两组与全流程一组都一致时以 0 退出', () => {
      const result = run('both', [...all('shell/a.spec.ts', '甲'), ...allEnglish('shell/a.spec.ts', '甲'), ...flow]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('✅');
    });

    it('英文一组零用例时以非零状态退出并写明是哪三个项目，同时提示怎样明示「本轮没有英文用例」', () => {
      const result = run('chinese-only', [...all('shell/a.spec.ts', '甲'), ...flow]);
      expect(result.status).toBe(1);
      for (const project of ['react-en', 'angular-en', 'vue-en'])
        expect(result.stderr).toContain(`${project} 没有执行任何用例`);
      expect(result.stderr).toContain('ADMIN_E2E_PARITY_ENGLISH=optional');
    });

    it('只跑了部分用例的调试可以用 ADMIN_E2E_PARITY_ENGLISH=optional 明示本轮不要求英文一组；英文一组出现时仍照常比对', () => {
      const english = { ADMIN_E2E_PARITY_ENGLISH: 'optional' };
      expect(run('optional', [...all('shell/a.spec.ts', '甲'), ...flow], english).status).toBe(0);
      const partial = run(
        'optional-partial',
        [...all('shell/a.spec.ts', '甲'), ...allEnglish('shell/a.spec.ts', '甲').slice(0, 2), ...flow],
        english
      );
      expect(partial.status).toBe(1);
      expect(partial.stderr).toContain('vue-en 缺少用例：shell/a.spec.ts › 外壳 › 甲');
    });

    it('声明只认 required 与 optional：写错了直接报错，不悄悄当成放行', () => {
      const result = run('typo', all('shell/a.spec.ts', '甲'), { ADMIN_E2E_PARITY_ENGLISH: 'skip' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('ADMIN_E2E_PARITY_ENGLISH');
      expect(run('required', all('shell/a.spec.ts', '甲'), { ADMIN_E2E_PARITY_ENGLISH: 'required' }).status).toBe(1);
    });
  });
});

describe('全流程一组（ADMIN-US-286 AC#18：管理端三端各配同一个用户端）', () => {
  const both = [...all('shell/a.spec.ts', '甲'), ...allEnglish('shell/a.spec.ts', '甲')];

  it('完整拓扑里全流程一组同样必须有用例：三个 fullflow- 项目一条都没跑时失败', () => {
    expect(compareBilingualFrameworks(report(both))).toEqual([
      'fullflow-react 没有执行任何用例',
      'fullflow-angular 没有执行任何用例',
      'fullflow-vue 没有执行任何用例'
    ]);
  });

  it('每一步是一条用例，三端逐步比对：某一端某一步结果不同、之后的步骤被跳过，都逐条写明', () => {
    const errors = compareBilingualFrameworks(
      report([
        ...both,
        ...allFullflow('fullflow/a.spec.ts', '上架'),
        ['fullflow/a.spec.ts', '结算', 'fullflow-react', 'expected'],
        ['fullflow/a.spec.ts', '结算', 'fullflow-angular', 'unexpected'],
        ['fullflow/a.spec.ts', '结算', 'fullflow-vue', 'expected'],
        ['fullflow/a.spec.ts', '处理', 'fullflow-react', 'expected'],
        ['fullflow/a.spec.ts', '处理', 'fullflow-angular', 'skipped'],
        ['fullflow/a.spec.ts', '处理', 'fullflow-vue', 'expected']
      ])
    );
    expect(errors).toEqual([
      '三端结果不一致：fullflow/a.spec.ts › 外壳 › 结算（fullflow-react: expected，fullflow-angular: unexpected，fullflow-vue: expected）',
      'fullflow-angular 跳过了用例：fullflow/a.spec.ts › 外壳 › 处理'
    ]);
  });

  it('全流程的用例只在全流程一组里比对，不算作中文三端缺少的用例；某一端缺一步时写明', () => {
    const errors = compareBilingualFrameworks(
      report([
        ...both,
        ...allFullflow('fullflow/a.spec.ts', '上架'),
        ['fullflow/a.spec.ts', '隔离', 'fullflow-react', 'expected'],
        ['fullflow/a.spec.ts', '隔离', 'fullflow-vue', 'expected']
      ])
    );
    expect(errors).toEqual(['fullflow-angular 缺少用例：fullflow/a.spec.ts › 外壳 › 隔离']);
  });

  it('已部署目标没有用户端，也就没有全流程一组：compareFrameworks 不要求它，出现时照常比对', () => {
    expect(compareFrameworks(report(all('shell/a.spec.ts', '甲')))).toEqual([]);
    expect(
      compareFrameworks(
        report([...all('shell/a.spec.ts', '甲'), ['fullflow/a.spec.ts', '上架', 'fullflow-vue', 'expected']])
      )
    ).toEqual([
      'fullflow-react 缺少用例：fullflow/a.spec.ts › 外壳 › 上架',
      'fullflow-angular 缺少用例：fullflow/a.spec.ts › 外壳 › 上架'
    ]);
  });

  describe('命令行入口', () => {
    const directory = mkdtempSync(join(tmpdir(), 'framework-parity-flow-'));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));

    function run(name: string, cases: [string, string, string, Status][], env: Record<string, string> = {}) {
      const file = join(directory, `${name}.json`);
      writeFileSync(file, JSON.stringify(report(cases)));
      return spawnSync(process.execPath, [script, file], {
        encoding: 'utf8',
        env: { ...process.env, ADMIN_E2E_PARITY_ENGLISH: undefined, ADMIN_E2E_PARITY_FULLFLOW: undefined, ...env }
      });
    }

    it('与英文界面无关的增量不要求英文报告，中文三端与全流程仍须完整一致', () => {
      const scope = { ADMIN_E2E_SCOPE: 'no-en' };
      const cases = [...all('shell/a.spec.ts', '甲'), ...allFullflow('fullflow/a.spec.ts', '上架')];
      expect(run('no-en', cases, scope).status).toBe(0);
      expect(run('no-en-with-english', [...both, ...allFullflow('fullflow/a.spec.ts', '上架')], scope).status).toBe(0);
      expect(run('no-en-all', cases, { ADMIN_E2E_SCOPE: 'all' }).status).toBe(1);
      expect(run('no-en-partial', cases.slice(0, 2), scope).status).toBe(1);
    });

    it('用户端增量不要求管理端中英文报告，仍要求三端完整执行全流程并逐步一致', () => {
      const scope = { ADMIN_E2E_SCOPE: 'storefront' };
      const cases = allFullflow('fullflow/a.spec.ts', '上架');
      expect(run('storefront', cases, scope).status).toBe(0);
      expect(run('all', cases, { ADMIN_E2E_SCOPE: 'all' }).status).toBe(1);
      expect(run('typo', [...both, ...cases], { ADMIN_E2E_SCOPE: 'typo' }).status).not.toBe(0);
      expect(run('empty', [], scope).status).toBe(1);
      expect(run('partial', cases.slice(0, 2), scope).stderr).toContain('fullflow-vue 缺少用例');
      expect(
        run('skipped', [...cases.slice(0, 2), ['fullflow/a.spec.ts', '上架', 'fullflow-vue', 'skipped']], scope).stderr
      ).toContain('fullflow-vue 跳过了用例');
    });

    it('全流程一组零用例时以非零状态退出并写明是哪三个项目，同时提示怎样明示「本轮没有全流程用例」', () => {
      const result = run('no-flow', both);
      expect(result.status).toBe(1);
      for (const project of ['fullflow-react', 'fullflow-angular', 'fullflow-vue'])
        expect(result.stderr).toContain(`${project} 没有执行任何用例`);
      expect(result.stderr).toContain('ADMIN_E2E_PARITY_FULLFLOW=optional');
    });

    it('只跑了部分用例的调试可以用 ADMIN_E2E_PARITY_FULLFLOW=optional 明示；全流程一组出现时仍照常比对', () => {
      const optional = { ADMIN_E2E_PARITY_FULLFLOW: 'optional' };
      expect(run('flow-optional', both, optional).status).toBe(0);
      const partial = run(
        'flow-optional-partial',
        [...both, ...allFullflow('fullflow/a.spec.ts', '上架').slice(0, 2)],
        optional
      );
      expect(partial.status).toBe(1);
      expect(partial.stderr).toContain('fullflow-vue 缺少用例：fullflow/a.spec.ts › 外壳 › 上架');
    });

    it('声明只认 required 与 optional：写错了直接报错', () => {
      const result = run('flow-typo', both, { ADMIN_E2E_PARITY_FULLFLOW: 'skip' });
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('ADMIN_E2E_PARITY_FULLFLOW');
    });
  });
});

describe('分片报告', () => {
  it('合并多个报告后仍比对三端用例', () => {
    const react = report([['shell/a.spec.ts', '甲', 'react', 'expected']]);
    const angular = report([['shell/a.spec.ts', '甲', 'angular', 'expected']]);
    const vue = report([['shell/a.spec.ts', '甲', 'vue', 'expected']]);
    expect(compareFrameworks(react, angular, vue)).toEqual([]);
  });

  it('同一端同一用例落进多个分片时失败', () => {
    const shard = report(all('shell/a.spec.ts', '甲'));
    expect(compareFrameworks(shard, shard)).toContain('react 重复执行了用例：shell/a.spec.ts › 外壳 › 甲');
  });
});
