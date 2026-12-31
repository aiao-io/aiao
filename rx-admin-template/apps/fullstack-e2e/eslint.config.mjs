import baseConfig from '../../../eslint.config.mjs';

const boundaries = '@nx/enforce-module-boundaries';
const base = baseConfig.find(config => config.rules?.[boundaries]);
const [level, options] = base.rules[boundaries];

export default [
  ...baseConfig,
  { ignores: ['**/test-results/**'] },
  {
    files: base.files,
    rules: {
      [boundaries]: [
        level,
        {
          ...options,
          // 「懒加载的库不能静态导入」管的是应用的分包。这里没有分包：scripts/e2e.mjs 要先设好环境变量，再动态导入协作包的起栈脚本，
          // 协作包因此被当成懒加载的库，用例从它的测试入口静态导入就会被误报
          checkDynamicDependenciesExceptions: ['@aiao/rx-collaboration/**']
        }
      ]
    }
  }
];
