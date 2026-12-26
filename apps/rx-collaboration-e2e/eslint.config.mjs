import baseConfig from '../../eslint.config.mjs';

const boundaries = '@nx/enforce-module-boundaries';
const base = baseConfig.find(config => config.rules?.[boundaries]);
const [level, options] = base.rules[boundaries];

export default [
  ...baseConfig,
  { ignores: ['dist/**', 'evidence/**'] },
  {
    files: base.files,
    rules: {
      [boundaries]: [
        level,
        {
          ...options,
          allow: [
            ...options.allow,
            // 协作包自己的全栈用例与验证页用到它没有导出的内部模块、测试助手与数据模式清单：为它们加导出会改变包的 API，所以以相对路径
            // 取，依赖边由 implicitDependencies 给出。只有这个项目可以这样写，应用（含管理端模板）只走公开入口
            '^(\\.\\./)+packages/rx-collaboration/src/',
            '^\\.\\./\\.\\./\\.\\./packages/rx-collaboration/tests/fixtures/collaboration-schema\\.json$'
          ]
        }
      ]
    }
  }
];
