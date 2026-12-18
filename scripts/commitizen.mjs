/**
 * scripts/commitizen.mjs
 *
 * commitizen 的 prompt / scope / type 配置。
 * 被 `pnpm commit` (czg) 消费，被 `commit-lint.mjs` 通过正则读取 scopes 做校验。
 *
 * 不要直接执行：本身只是导出 default 配置对象。
 */

import { execSync } from 'node:child_process';

// prettier-ignore
const scopes = [
  { value: 'aiao',                        name: 'aiao:                           框架变更' },
  { value: 'website',                     name: 'website:                        website 变更' },
  { value: 'utils',                       name: 'utils:                          utils 变更' },
  { value: 'error-reporting',             name: 'error-reporting:                error-reporting 变更' },
  { value: 'supabase-dev',                name: 'supabase-dev:                   supabase-dev 变更' },
  { value: 'supabase-jwt',                name: 'supabase-jwt:                   supabase-jwt 变更' },
  { value: 'supabase-sql',                name: 'supabase-sql:                   supabase-sql 变更' },
  { value: 'code-editor',                 name: 'code-editor:                    code-editor 变更' },
  { value: 'i18n',                        name: 'i18n:                            i18n 变更' },
  { value: 'rx',                          name: 'rx:                             rx 变更' },
  { value: 'rx-test',                   name: 'rx-test:                      rx-test 变更' },
  { value: 'rx-devtools',               name: 'rx-devtools:                  rx-devtools 变更' },
  { value: 'rx-client-generator',       name: 'rx-client-generator:          rx-client-generator 变更' },
  { value: 'rx-adapter-electron',       name: 'rx-adapter-electron:          rx-adapter-electron 变更' },
  { value: 'rx-adapter-encrypted',      name: 'rx-adapter-encrypted:         rx-adapter-encrypted 变更' },
  { value: 'rx-adapter-miniprogram',    name: 'rx-adapter-miniprogram:       rx-adapter-miniprogram 变更' },
  { value: 'rx-adapter-pglite',         name: 'rx-adapter-pglite:            rx-adapter-pglite 变更' },
  { value: 'rx-adapter-sqlite',         name: 'rx-adapter-sqlite:            rx-adapter-sqlite 变更' },
  { value: 'rx-adapter-sqlite-core',    name: 'rx-adapter-sqlite-core:       rx-adapter-sqlite-core 变更' },
  { value: 'rx-adapter-sqlite-wasm',    name: 'rx-adapter-sqlite-wasm:       rx-adapter-sqlite-wasm 变更' },
  { value: 'rx-adapter-sqliteai',       name: 'rx-adapter-sqliteai:          rx-adapter-sqliteai 变更' },
  { value: 'rx-adapter-supabase',       name: 'rx-adapter-supabase:          rx-adapter-supabase 变更' },
  { value: 'rx-adapter-tauri',          name: 'rx-adapter-tauri:             rx-adapter-tauri 变更' },
  { value: 'rx-adapter-wa-sqlite',      name: 'rx-adapter-wa-sqlite:         rx-adapter-wa-sqlite 变更' },
  { value: 'rx-plugin-graph',           name: 'rx-plugin-graph:              rx-plugin-graph 变更' },
  { value: 'rx-plugin-replay',          name: 'rx-plugin-replay:             rx-plugin-replay 变更' },
  { value: 'rx-plugin-search',          name: 'rx-plugin-search:             rx-plugin-search 变更' },
  { value: 'rx-plugin-storage',         name: 'rx-plugin-storage:            rx-plugin-storage 变更' },
  { value: 'rx-plugin-team',            name: 'rx-plugin-team:               rx-plugin-team 变更' },
  { value: 'rx-plugin-workspace',       name: 'rx-plugin-workspace:          rx-plugin-workspace 变更' },
  { value: 'rx-taro',                   name: 'rx-taro:                      rx-taro 变更' },
];

// 根据 `git status` 推测当前改动的包作为默认 scope：
//   git status --porcelain 一行列如 `M  packages/rx/src/foo.ts`，
//   从中抽出 `packages` 后面的包名（限定 \w|-，避免掉进深层路径）。
// 没改 packages/ 时保持 undefined，由 commitizen 走手动选择。
const scopeComplete = execSync('git status --porcelain || true')
  .toString()
  .trim()
  .split('\n')
  .find(statusLine => statusLine.indexOf('M  packages') !== -1)
  ?.replace(/\//g, '%%')
  ?.match(/packages%%((\w|-)*)/)?.[1];

export default {
  /** @usage `pnpm commit :f` */
  alias: {
    f: 'docs(core): fix typos',
    b: 'chore(repo): bump dependencies'
  },
  messages: {
    type: '选择您要提交的更改类型：',
    scope: '\n更改的范围：',
    customScope: '提交的范围：',
    subject: '简短的代码描述：\n',
    body: '详细的代码描述，使用 "|" 符号换行：\n',
    breaking: '不兼容的描述：\n',
    footer: '关闭的问题（例如："fix #123", "re #123".）\n',
    confirmCommit: '你确认要这样提交吗？'
  },
  scopes,
  defaultScope: scopeComplete,
  scopesSearchValue: true,
  maxSubjectLength: 100,
  allowCustomScopes: false,
  allowEmptyScopes: false,
  allowCustomIssuePrefix: false,
  allowEmptyIssuePrefix: false,
  types: [
    // prettier-ignore
    { value: 'feat', name: 'feat:     ✨ 新功能' },
    { value: 'fix', name: 'fix:       🐛 修复错误' },
    { value: 'docs', name: 'docs:     📖 修改文档' },
    {
      value: 'cleanup',
      name: 'cleanup:  🧹代码清理 (不是 feat，不是 fix，且是 "src" 内的源代码更改)'
    },
    {
      value: 'chore',
      name: 'chore:    🔨杂活 (其他非 "src" 更改)'
    }
  ]
};
