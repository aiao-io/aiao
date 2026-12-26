import nx from '@nx/eslint-plugin';

export default [
  {
    files: ['**/*.json'],
    // Override or add rules here
    rules: {},
    languageOptions: {
      parser: await import('jsonc-eslint-parser')
    }
  },
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: [
      '**/node_modules',
      '**/dist',
      '**/out-tsc',
      '**/coverage',
      '**/tmp',
      '**/*.min.js',
      '**/vite.config.*.timestamp*',
      '**/vitest.config.*.timestamp*',
      '**/test-output',
      '**/playwright-report',
      '**/build',
      '**/.react-router',
      '**/.tmp-generated-runtime-*'
    ]
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.vue'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'warn',
        {
          enforceBuildableLibDependency: true,
          allow: [
            '^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$',
            // 三端对拍 spec 以相对路径加载 modules/e2e-parity 的 .mjs（tsc 据此找到同名 .d.mts）。走不了
            // tsconfig paths 别名：映射到带扩展名的已有文件时 tsc 直接取该文件，在 allowJs 下把 .mjs
            // 当源码拉进 e2e 程序（TS6059 / TS6307）。依赖边 Nx 照样从这条 import 推得出来
            '^\\.\\./\\.\\./\\.\\./modules/e2e-parity/entity-model-parity\\.mjs$',
            '^\\.\\./\\.\\./\\.\\./modules/e2e-parity/board-parity\\.mjs$',
            '^\\.\\./\\.\\./\\.\\./modules/e2e-parity/ag-grid-locale\\.mjs$',
            '^\\.\\./\\.\\./\\.\\./modules/e2e-parity/file-history-locale\\.mjs$',
            '^\\.\\./\\.\\./\\.\\./modules/e2e-parity/workspace-locale\\.mjs$',
            // 协作包自己的全栈用例与验证页（apps/rx-collaboration-e2e）用到它没有导出的内部模块与测试助手：为它们加导出会改变包的
            // API，所以以相对路径取源码，依赖边由 implicitDependencies 与这条 import 给出。应用（含管理端模板）只走公开入口
            '^(\\.\\./)+packages/rx-collaboration/src/',
            // 协作包自己的测试页用它自带的数据模式清单（JSON，不是代码），不为测试数据加导出
            '^\\.\\./\\.\\./\\.\\./packages/rx-collaboration/tests/fixtures/collaboration-schema\\.json$'
          ],
          depConstraints: [
            {
              sourceTag: '*',
              onlyDependOnLibsWithTags: ['*']
            },
            // packages/ 里的私有包（`private: true`，如 rx-collaboration）不发布：公开包依赖它，装的人就装不上
            ...['js-lib', 'angular-lib', 'react-lib', 'vue-lib'].map(sourceTag => ({
              sourceTag,
              notDependOnLibsWithTags: ['scope:private']
            })),
            {
              // 产品私有的领域包只放纯函数：不依赖界面、服务端入口或 AI SDK（requirements/application-governance.md）
              sourceTag: 'layer:domain',
              notDependOnLibsWithTags: ['layer:ui', 'layer:server', 'type:app'],
              bannedExternalImports: [
                '@angular/*',
                'react',
                'react-dom',
                'vue',
                '@trigger.dev/*',
                'trigger.dev',
                'ai',
                '@ai-sdk/*',
                'wrangler',
                '@cloudflare/*'
              ]
            }
          ]
        }
      ]
    }
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.cts', '**/*.mts', '**/*.js', '**/*.jsx', '**/*.cjs', '**/*.mjs'],
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/explicit-member-accessibility': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-inferrable-types': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-parameter-properties': 'off',
      '@typescript-eslint/member-ordering': [
        'error',
        {
          default: [
            /**
             *  1，按照变量，构造函数，方法排序
             *  2，距离构造函数越近越开放
             */
            'signature',
            'readonly-signature',
            [
              '#private-static-field',
              '#private-static-readonly-field',
              '#private-instance-field',
              '#private-instance-readonly-field',
              '#private-field',
              '#private-readonly-field'
            ],
            [
              '#private-static-set',
              '#private-instance-set',
              '#private-static-get',
              '#private-instance-get',
              '#private-get'
            ],
            [
              'private-static-field',
              'private-static-readonly-field',
              'private-decorated-field',
              'private-decorated-readonly-field',
              'private-instance-field',
              'private-instance-readonly-field',
              'private-field',
              'private-readonly-field'
            ],
            [
              'private-static-get',
              'private-decorated-get',
              'private-instance-get',
              'private-get',
              'private-static-set',
              'private-decorated-set',
              'private-instance-set',
              'private-set'
            ],
            [
              'protected-static-field',
              'protected-static-readonly-field',
              'protected-decorated-field',
              'protected-decorated-readonly-field',
              'protected-instance-field',
              'protected-instance-readonly-field',
              'protected-abstract-field',
              'protected-abstract-readonly-field',
              'protected-field',
              'protected-readonly-field'
            ],
            [
              'protected-static-get',
              'protected-decorated-get',
              'protected-instance-get',
              'protected-abstract-get',
              'protected-get',
              'protected-static-set',
              'protected-decorated-set',
              'protected-instance-set',
              'protected-abstract-set',
              'protected-set'
            ],
            [
              'public-static-field',
              'public-static-readonly-field',
              'public-decorated-field',
              'public-decorated-readonly-field',
              'public-instance-field',
              'public-instance-readonly-field',
              'public-abstract-field',
              'public-abstract-readonly-field',
              'public-field',
              'public-readonly-field'
            ],
            [
              'public-static-get',
              'public-decorated-get',
              'public-instance-get',
              'public-abstract-get',
              'public-get',
              'public-static-set',
              'public-decorated-set',
              'public-instance-set',
              'public-abstract-set',
              'public-set'
            ],
            ['static-field', 'static-readonly-field'],
            ['static-get', 'static-set'],
            ['instance-readonly-field', 'instance-field'],
            ['instance-get', 'instance-set'],
            ['abstract-readonly-field', 'abstract-field'],
            ['abstract-get', 'abstract-set'],
            ['decorated-field', 'decorated-readonly-field'],
            ['decorated-get', 'decorated-set'],
            ['field', 'readonly-field'],
            ['get', 'set'],
            ['static-initialization', 'public-constructor', 'protected-constructor', 'private-constructor'],
            ['public-static-method', 'public-decorated-method', 'public-instance-method', 'public-abstract-method'],
            ['protected-static-method', 'protected-decorated-method', 'protected-instance-method'],
            ['private-static-method', 'private-decorated-method', 'private-instance-method'],
            ['#private-static-method', '#private-instance-method']
          ]
        }
      ]
    }
  }
];
