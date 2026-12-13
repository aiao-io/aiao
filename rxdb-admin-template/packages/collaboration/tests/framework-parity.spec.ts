import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
import { compareBilingualFrameworks, compareFrameworks } from '../scripts/framework-parity.mjs';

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

describe('英文一组（各故事 AC 的「界面语言中文与英文各一遍」）', () => {
  it('完整拓扑里英文一组与中文一组同样必须有用例：三个 -en 项目一条都没跑时失败', () => {
    const errors = compareBilingualFrameworks(report(all('shell/a.spec.ts', '甲')));
    expect(errors).toEqual(['react-en 没有执行任何用例', 'angular-en 没有执行任何用例', 'vue-en 没有执行任何用例']);
  });

  it('中文与英文两组都有用例、各自三端一致时通过', () => {
    const errors = compareBilingualFrameworks(
      report([...all('shell/a.spec.ts', '甲'), ...allEnglish('shell/a.spec.ts', '甲')])
    );
    expect(errors).toEqual([]);
  });

  it('只有一端的英文项目跑了用例时，另两端写明没有执行任何用例与缺少的用例', () => {
    const errors = compareBilingualFrameworks(
      report([...all('shell/a.spec.ts', '甲'), ['shell/a.spec.ts', '甲', 'react-en', 'expected']])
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
        ['shell/b.spec.ts', '乙', 'vue-en', 'expected']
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
    // 同一份报告按完整拓扑的口径就是缺英文：零用例是失败，不是放行
    expect(compareBilingualFrameworks(deployed)).toHaveLength(3);
    const partial = report([...all('shell/a.spec.ts', '甲'), ['shell/a.spec.ts', '甲', 'react-en', 'expected']]);
    expect(compareFrameworks(partial)).toEqual([
      'angular-en 缺少用例：shell/a.spec.ts › 外壳 › 甲',
      'vue-en 缺少用例：shell/a.spec.ts › 外壳 › 甲'
    ]);
  });

  describe('命令行入口（e2e-own-stack.sh 与 CI 的三端比对都走它）', () => {
    const script = fileURLToPath(new URL('../scripts/framework-parity.mjs', import.meta.url));
    const directory = mkdtempSync(join(tmpdir(), 'framework-parity-'));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));

    function run(name: string, cases: [string, string, string, Status][], env: Record<string, string> = {}) {
      const file = join(directory, `${name}.json`);
      writeFileSync(file, JSON.stringify(report(cases)));
      return spawnSync(process.execPath, [script, file], {
        encoding: 'utf8',
        env: { ...process.env, ADMIN_E2E_PARITY_ENGLISH: undefined, ...env }
      });
    }

    it('中英两组都一致时以 0 退出', () => {
      const result = run('both', [...all('shell/a.spec.ts', '甲'), ...allEnglish('shell/a.spec.ts', '甲')]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('✅');
    });

    it('英文一组零用例时以非零状态退出并写明是哪三个项目，同时提示怎样明示「本轮没有英文用例」', () => {
      const result = run('chinese-only', all('shell/a.spec.ts', '甲'));
      expect(result.status).toBe(1);
      for (const project of ['react-en', 'angular-en', 'vue-en'])
        expect(result.stderr).toContain(`${project} 没有执行任何用例`);
      expect(result.stderr).toContain('ADMIN_E2E_PARITY_ENGLISH=optional');
    });

    it('只跑了部分用例的调试可以用 ADMIN_E2E_PARITY_ENGLISH=optional 明示本轮不要求英文一组；英文一组出现时仍照常比对', () => {
      const english = { ADMIN_E2E_PARITY_ENGLISH: 'optional' };
      expect(run('optional', all('shell/a.spec.ts', '甲'), english).status).toBe(0);
      const partial = run(
        'optional-partial',
        [...all('shell/a.spec.ts', '甲'), ...allEnglish('shell/a.spec.ts', '甲').slice(0, 2)],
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
