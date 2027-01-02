#!/usr/bin/env node
/**
 * 扁平化 API 文档结构
 * 将 docs/api/@aiao/* 移动到 docs/api/*
 * 移除 @aiao 层级以简化导航
 */

import { existsSync } from 'node:fs';
import { readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const apiDir = join(__dirname, '..', 'docs', 'api');
const scopeDir = join(apiDir, '@aiao');

/** 单次扫描解码用的实体表，键与 `/&(?:lt|gt|amp|quot|#39);/g` 一一对应 */
const HTML_ENTITY_DECODE_MAP = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'"
};

const apiPackageDescriptions = {
  rx: '核心 Local-first 数据库、实体模型与查询能力',
  'rx-model': '元数据驱动的实体模型层',
  'rx-model-angular': '实体模型 Angular 组件层',
  'rx-model-react': '实体模型 React 组件层',
  'rx-model-vue': '实体模型 Vue 组件层',
  'rx-test': '共享测试套件与夹具',
  'rx-client-generator': '模型驱动客户端代码生成器',
  'rx-angular': 'Angular 集成层',
  'rx-react': 'React 集成层',
  'rx-vue': 'Vue 集成层',
  'rx-adapter-pglite': '浏览器内 PGlite 适配器',
  'rx-adapter-wa-sqlite': '浏览器内 SQLite 适配器',
  'rx-adapter-supabase': 'Supabase 同步适配器',
  'rx-adapter-sqlite': '官方 SQLite WASM 适配器',
  'rx-adapter-sqlite-core': 'SQLite 适配器共享内核',
  'rx-adapter-sqlite-wasm': 'sqlite-wasm 适配器（支持 FTS5 搜索）',
  'rx-adapter-sqliteai': 'sqliteai 运行时适配器',
  'rx-adapter-encrypted': '透明加密适配器封装',
  'rx-plugin-graph': '图结构实体与查询插件',
  'rx-plugin-graph-angular': '图插件 Angular 集成（三个图查询函数）',
  'rx-plugin-graph-react': '图插件 React 集成（三个图查询 hook）',
  'rx-plugin-graph-vue': '图插件 Vue 集成（三个图查询 composable）',
  'rx-plugin-workspace': '工作区与协作相关插件能力',
  'rx-plugin-storage': '存储管理与配额插件',
  'rx-plugin-replay': '基于 rrweb 的会话录制与回放插件（commit 标记、恢复到提交）',
  'rx-plugin-replay-angular': '回放插件 Angular 组件（ao-replayer）',
  'rx-plugin-replay-react': '回放插件 React 组件（Replayer）',
  'rx-plugin-replay-vue': '回放插件 Vue 组件（Replayer）',
  'rx-plugin-search': '基于 FTS5 的响应式全文检索插件',
  'rx-plugin-search-angular': '搜索插件 Angular 集成（injectSearch）',
  'rx-plugin-search-react': '搜索插件 React 集成（useSearch）',
  'rx-plugin-search-vue': '搜索插件 Vue 集成（useSearch）',
  'rx-plugin-tree': '树形结构实体、仓储与增量 merge 插件',
  'rx-plugin-tree-angular': '树插件 Angular 集成（四个树查询函数）',
  'rx-plugin-tree-react': '树插件 React 集成（四个树查询 hook）',
  'rx-plugin-tree-vue': '树插件 Vue 集成（四个树查询 composable）',
  'code-editor': '框架无关的代码编辑器核心',
  'code-editor-angular': '代码编辑器 Angular 集成',
  'code-editor-react': '代码编辑器 React 集成',
  'code-editor-vue': '代码编辑器 Vue 集成',
  'rx-devtools': '开发者调试工具',
  utils: '浏览器能力检测与通用工具'
};

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 把「typedoc 当 media 复制的包目录链接」重写为扁平化后的兄弟包页链接。
 *
 * @remarks
 * 源 README 里指向兄弟包目录的相对链接（如 `../rx-plugin-history`）会被
 * typedoc-plugin-markdown 当作 media 处理：把目标目录整包复制进 `docs/api/_media/`，
 * href 改成 `../_media/<name>`。扁平化后从包 README 页解析这个 href 会落到
 * `/docs/_media/`（少一层），Docusaurus 判为坏链。而兄弟包在 `docs/api/<name>`
 * 有真正的页面，重写过去才是可解析的链接。
 *
 * 重写目标必须保留 `/README.md` 后缀：包 README 页的站点路由是 `/docs/api/<name>`
 * （文件夹索引形态），无后缀的相对链接会被 Docusaurus 按路由解析——`../<name>` 从
 * `/docs/api/<name>` 出发会落到 `/docs/<name>`，又丢一层、仍是坏链。带 `.md` 后缀
 * 的链接按源文件路径解析，从包根 README 出发恰好指到兄弟包的 README 文件。
 *
 * @param content 待处理的 Markdown 内容
 * @param packageNames `docs/api/` 下拥有 README.md 的包目录名列表
 */
export function rewriteMediaPackageLinks(content, packageNames) {
  let result = content;

  for (const name of packageNames) {
    const pattern = new RegExp(`\\]\\(\\.\\./_media/${escapeRegExp(name)}(?:/README\\.md)?\\)`, 'g');
    result = result.replace(pattern, `](../${name}/README.md)`);
  }

  return result;
}

/**
 * 把「media 里有包 README、但站点没有对应文档页」的链接降级为纯文本。
 *
 * @remarks
 * typedoc 把兄弟包目录复制进 `docs/api/_media/<name>/`，但当 `<name>` 不在入口列表里
 * 时，站点没有它的页面可指，media 副本在 Docusaurus 里也不可路由——保留链接就是坏链。
 * 参照 docker/sql 先例降级为纯文本。
 *
 * @param content 待处理的 Markdown 内容
 * @param mediaPackageNames 有 README.md 副本但没有对应站点页的 media 包目录名
 */
export function plainTextMediaPackageLinks(content, mediaPackageNames) {
  let result = content;

  for (const name of mediaPackageNames) {
    const pattern = new RegExp(`\\[([^\\]]+)\\]\\(\\.\\./_media/${escapeRegExp(name)}(?:/README\\.md)?\\)`, 'g');
    result = result.replace(pattern, (_, text) => text);
  }

  return result;
}

/**
 * 把「typedoc 当 media 复制的单个文件链接」重写到真实站点页，其余降级为纯文本。
 *
 * @remarks
 * 源 README 指向仓库其他文件的链接（如 `../../website/docs/migration/history-sync-plugins.md`）
 * 也会被 typedoc-plugin-markdown 当 media 处理：把目标文件复制进 `docs/api/_media/`、
 * href 改成 `../_media/<file>`。文件不是站点文档页、不可路由，保留链接必成坏链。
 * 已有站点页的按映射重写（保留链接价值）；没有站点页的参照包目录先例降级为纯文本。
 * 非 `.md` 文件（图片、脚本等）不在 Docusaurus 的坏链检查范围内，原样保留。
 */
const MEDIA_FILE_LINK_MAP = {
  // 用绝对路径：相对路径只在源文件所属语言树内解析。en 构建会把 zh 的 api 文档当回退内容编译，
  // 相对链接会解析到 en 树里并不存在的路径；绝对路径按 contentPaths（en 树 → zh 树）查找，
  // 两种语言的构建都能命中。
  'history-sync-plugins.md': '/migration/history-sync-plugins.md'
};

export function rewriteMediaFileLinks(content) {
  let result = content;

  for (const [file, target] of Object.entries(MEDIA_FILE_LINK_MAP)) {
    result = result.replace(new RegExp(`\\]\\(\\.\\./_media/${escapeRegExp(file)}\\)`, 'g'), `](${target})`);
  }

  return result.replace(/\[([^\]]+)\]\(\.\.\/_media\/([^/)]+\.md)\)/g, (_, text) => text);
}

/**
 * 把生成的 api 文档里的相对 `.md` 链接统一改成绝对路径（`/api/<pkg>/…`）。
 *
 * @remarks
 * Docusaurus 对相对链接只按源文件所在目录解析（markdownLinks 的 `resolveMarkdownLinkPathname`），
 * 不做跨语言树回退；en 构建把 zh 的 api 文档当回退内容编译时，回退文件里的相对链接
 * （包内 `type-aliases/X.md`、跨包 `../../rx/…`）在 en 树里解析不到目标页，被判为坏链。
 * 绝对路径从 contentPaths（en 树 → zh 树）逐树查找，两种语言的构建都能命中——
 * 与 `MEDIA_FILE_LINK_MAP` 把 history-sync-plugins 改成绝对路径是同一个机制。
 *
 * @param content 待处理的 Markdown 内容
 * @param relFilePath 文件相对 `docs/api/` 的路径（posix 分隔）
 * @returns 相对 `.md` 链接改写为 `/api/…` 后的内容
 */
export function rewriteRelativeApiLinks(content, relFilePath) {
  const dir = posix.dirname(relFilePath);
  return content.replace(/\]\(([^)\s#]+\.mdx?)(#[^)\s]*)?\)/g, (match, target, fragment = '') => {
    if (target.startsWith('/') || target.startsWith('http')) return match;
    const resolved = posix.normalize(posix.join(dir, target));
    return `](/${posix.join('api', resolved)}${fragment})`;
  });
}

/**
 * 修复 `_media` 内复制的站点文档之间的互链。
 *
 * @remarks
 * typedoc 把 README 链接到的站点文档（migration 指南等）复制进 `docs/api/_media/`，
 * 但复制是平铺的、只复制被直连的那几个文件，源文档里指向兄弟文档的相对链接复制后
 * 仍按相对位置解析，落到不存在的 `/api/_media/<name>.md` 或 `/api/<name>.md`，构建
 * 判坏链。这里按每个 media 文件在 `website/docs` 里的原件位置把这类链接解析回真实
 * 站点页；解析不到目标的降级为纯文本（与 `MEDIA_FILE_LINK_MAP` 的先例一致）。
 *
 * @param apiDir `docs/api/` 目录
 * @param docsDir `website/docs/` 目录
 */
export async function fixMediaFileInternalLinks(apiDir, docsDir) {
  const mediaDir = join(apiDir, '_media');
  if (!existsSync(mediaDir)) return;

  /** 递归收集 website/docs 下（api/ 除外）所有 .md 文件的相对路径。 */
  async function collectDocs(dir, base) {
    const out = [];
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name === 'api') continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...(await collectDocs(full, base)));
      else if (/\.mdx?$/.test(entry.name)) out.push(relative(base, full).replaceAll('\\', '/'));
    }
    return out;
  }
  const docsFiles = await collectDocs(docsDir, docsDir);
  const byBasename = new Map();
  for (const path of docsFiles) {
    const basename = posix.basename(path);
    const list = byBasename.get(basename) ?? [];
    list.push(path);
    byBasename.set(basename, list);
  }
  /** 按 basename 找原件：唯一命中才可用，重名时无法判定归属。 */
  const originOf = name => {
    const list = byBasename.get(posix.basename(name));
    return list?.length === 1 ? list[0] : null;
  };

  for (const entry of await readdir(mediaDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.mdx?$/.test(entry.name)) continue;
    const filePath = join(mediaDir, entry.name);
    const origin = originOf(entry.name);
    const content = await readFile(filePath, 'utf-8');

    const fixed = content.replace(
      /\[([^\]]+)\]\(\/(api\/(?:[^)\s#]+)\.mdx?)(#[^)\s]*)?\)/g,
      (match, text, apiPath, fragment = '') => {
        const rest = apiPath.replace(/^api\//, '');
        const siteCandidate = rest.replace(/^_media\//, '');
        if (origin) {
          const resolved = posix.normalize(posix.join(posix.dirname(origin), siteCandidate));
          if (docsFiles.includes(resolved)) return `[${text}](/${resolved}${fragment})`;
        }
        if (docsFiles.includes(siteCandidate)) return `[${text}](/${siteCandidate}${fragment})`;
        return text;
      }
    );

    if (fixed !== content) {
      await writeFile(filePath, fixed, 'utf-8');
      console.log(`  ✓ _media/${entry.name} 互链修复`);
    }
  }
}

/** 读出文本；文件不存在时返回 `null`，其余错误照抛。 */
async function readTextIfExists(path) {
  try {
    return await readFile(path, 'utf-8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function postProcessRootDocs(apiDir) {
  const candidates = ['README.md', 'index.md'];

  for (const candidate of candidates) {
    const docPath = join(apiDir, candidate);
    const originalContent = await readTextIfExists(docPath);
    if (originalContent === null) continue;

    let content = originalContent.replace(/@aiao\//g, '');
    content = content.replace(/^# Aiao API Documentation$/m, '# API 文档');
    content = content.replace(/^## Packages$/m, '## 包列表');
    content = content.replace(/^\| Package \| Description \|$/m, '| 包 | 说明 |');

    if (!content.includes('这里收录各包的自动生成 API 参考。')) {
      content = content.replace(
        /^# API 文档$/m,
        '# API 文档\n\n这里收录各包的自动生成 API 参考。建议先从文档主页理解模型、查询和适配器边界，再回到这里查具体类型与方法签名。'
      );
    }

    for (const [pkg, description] of Object.entries(apiPackageDescriptions)) {
      const pattern = new RegExp(
        `^\\| \\[${escapeRegExp(pkg)}\\]\\(${escapeRegExp(pkg)}\\/README\\.md\\) \\| - \\|$`,
        'gm'
      );
      content = content.replace(pattern, `| [${pkg}](${pkg}/README.md) | ${description} |`);
    }

    if (content !== originalContent) {
      await writeFile(docPath, content, 'utf-8');
      console.log(`  ✓ ${candidate}`);
    }
  }
}

async function flattenApiDocs() {
  console.log('🚀 开始扁平化 API 文档结构...');

  // 检查 @aiao 目录是否存在
  const needsFlatten = existsSync(scopeDir);

  if (needsFlatten) {
    // 读取 @aiao 下的所有包目录
    const packages = await readdir(scopeDir);
    console.log(`📦 找到 ${packages.length} 个包：`, packages.join(', '));

    // 移动每个包到上层目录
    for (const pkg of packages) {
      const sourcePath = join(scopeDir, pkg);
      const targetPath = join(apiDir, pkg);

      console.log(`📁 移动: @aiao/${pkg} -> ${pkg}`);
      await rename(sourcePath, targetPath);
    }

    // 删除空的 @aiao 目录
    await rm(scopeDir, { recursive: true, force: true });
    console.log('🗑️  删除空目录: @aiao');
  } else {
    console.log('✅ @aiao 目录不存在，跳过移动步骤');
  }

  console.log('📝 修复 API 首页链接与文案...');
  await postProcessRootDocs(apiDir);

  // 为每个包目录添加 _category_.json 文件（设置默认折叠）
  console.log('📝 生成 _category_.json 文件...');

  // 递归函数：为目录及其所有子目录添加 _category_.json
  async function addCategoryFiles(dirPath) {
    try {
      const entries = await readdir(dirPath, { withFileTypes: true });

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;

        const subDirPath = join(dirPath, entry.name);
        const categoryPath = join(subDirPath, '_category_.json');

        // 使用目录路径生成稳定 key，避免不同包下的 classes / variables 等目录产生翻译键冲突。
        const relativePath = relative(apiDir, subDirPath).replaceAll('\\', '/');
        const categoryConfig = JSON.stringify(
          { key: `api-${relativePath.replaceAll('/', '-')}`, collapsed: true },
          null,
          2
        );
        await writeFile(categoryPath, categoryConfig, 'utf-8');

        console.log(`  ✓ ${relativePath}/_category_.json`);

        // 递归处理子目录
        await addCategoryFiles(subDirPath);
      }
    } catch (error) {
      console.error(`❌ 处理目录时出错: ${dirPath}`, error);
      throw error;
    }
  }

  await addCategoryFiles(apiDir);

  // 修复 Markdown 文件中的 HTML 实体编码
  console.log('🔧 修复 HTML 实体编码...');
  const packageNames = (await readdir(apiDir, { withFileTypes: true }))
    .filter(
      entry => entry.isDirectory() && entry.name !== '_media' && existsSync(join(apiDir, entry.name, 'README.md'))
    )
    .map(entry => entry.name);
  const mediaDir = join(apiDir, '_media');
  const mediaPackageNames =
    existsSync(mediaDir) ?
      (await readdir(mediaDir, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && existsSync(join(mediaDir, entry.name, 'README.md')))
        .map(entry => entry.name)
        .filter(name => !packageNames.includes(name))
    : [];
  await fixHtmlEntities(apiDir, packageNames, mediaPackageNames);
  await fixMediaFileInternalLinks(apiDir, dirname(apiDir));

  console.log('✅ API 文档结构扁平化完成！');
}

// 递归处理所有 .md 文件，修复标题
async function fixHtmlEntities(dirPath, packageNames, mediaPackageNames, relDir = '') {
  const entries = await readdir(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = join(dirPath, entry.name);
    const relPath = relDir === '' ? entry.name : `${relDir}/${entry.name}`;

    if (entry.isDirectory()) {
      await fixHtmlEntities(fullPath, packageNames, mediaPackageNames, relPath);
    } else if (entry.name.endsWith('.md')) {
      let content = await readFile(fullPath, 'utf-8');
      const originalContent = content;

      // 移除标题中的类型前缀（Class:, Interface:, Enumeration:, Type Alias:, Function:, Abstract Class:）
      // 这些前缀已经在目录结构中体现，标题中是冗余的
      content = content.replace(
        /^# (Abstract Class|Class|Interface|Enumeration|Type Alias|Function|Variable): /gm,
        '# '
      );

      // 移除包名称中的 scope 前缀（@aiao/ → 空）
      content = content.replace(/^# @aiao\//gm, '# ');
      content = content.replaceAll('../../_media/', '../_media/');

      // media 链接重写只针对包 README（entryFileName 固定是 README，深层页面没有
      // README.md）：深层页面的 media 链接经上一行归一后深度不同，重写会落到
      // docs/api/<pkg>/ 下面而不是 docs/api/，比不重写更糟。
      if (entry.name === 'README.md') {
        content = rewriteMediaPackageLinks(content, packageNames);
        content = plainTextMediaPackageLinks(content, mediaPackageNames);
        content = rewriteMediaFileLinks(content);
      }

      // 相对 .md 链接绝对化放在 media 重写之后：media 重写可能把链接改为绝对路径或纯文本，
      // 剩下的相对 .md 链接都是跨包 / 包内交叉引用，统一绝对化以跨语言树解析。
      content = rewriteRelativeApiLinks(content, relPath);

      // 在 h1 标题中处理特殊字符
      let sidebarLabel = null;
      let hasGeneric = false;

      content = content.replace(/^# (.*)$/m, (match, title) => {
        let processedTitle = title;

        // 移除转义的下划线（\_  → _）
        processedTitle = processedTitle.replace(/\\_/g, '_');

        // 移除之前错误添加的反斜杠转义（\< → <, \> → >）
        processedTitle = processedTitle.replace(/\\</g, '<').replace(/\\>/g, '>');

        // 先解码所有 HTML 实体：一次扫描扫完，不能链式 replace。
        // 链式写法里 `&amp;` 先变成 `&`，后面的 `&quot;` / `&#39;` 会再解一次 ——
        // `&amp;quot;`（本意是字面量 `&quot;`）被解成 `"`，属于双重解码（CS-015）。
        processedTitle = processedTitle.replace(/&(?:lt|gt|amp|quot|#39);/g, entity => HTML_ENTITY_DECODE_MAP[entity]);

        // 移除反引号包裹（如果之前已经添加过）
        processedTitle = processedTitle.replace(/`([^`]+)`/g, '$1');

        // 检测是否包含泛型参数（如 Repository<T> 或 QueryTask<T, RT>）
        if (/<[^>]+>/.test(processedTitle)) {
          const genericMatch = processedTitle.match(/^([^<]+)(<.+>)$/);
          if (genericMatch) {
            const [, baseName, generics] = genericMatch;
            hasGeneric = true;
            // 用反引号包裹泛型部分用于 H1 显示
            processedTitle = `${baseName}\`${generics}\``;
            // Docusaurus 侧边栏会自动转义 < > 为 &lt; &gt;，无法避免
            // 为了在侧边栏中正确显示，我们将尖括号替换为等效的 Unicode 字符
            // ⟨ (U+27E8) 和 ⟩ (U+27E9) 是数学尖括号，看起来像 < > 但不会被转义
            const sidebarGenerics = generics.replace(/</g, '⟨').replace(/>/g, '⟩');
            sidebarLabel = `${baseName}${sidebarGenerics}`;
          }
        }

        return `# ${processedTitle}`;
      });

      // 修复文档正文中的混合 HTML 实体编码
      // TypeDoc 会生成类似这样的内容：
      // `Observable`&lt;`Map`&lt;`string`, `string`&gt;&gt;
      //
      // Observable<Map<string, string>> - 描述文字
      //
      // 第一行是正确的 MDX（HTML实体编码），但第二行裸露的 < > 会导致 MDX 解析失败
      // 我们需要将这些描述性文本行用代码块包裹或移除

      // 匹配形如 "Observable<...>" 的独立行（可能有描述）
      // 注意：需要支持嵌套泛型，如 Observable<Map<string, string>>
      const wrapGenericTypeLines = (text, typeAlternation) => {
        const pattern = new RegExp(`^(${typeAlternation})(<[^<\\n]+(?:<[^<\\n]+>)?[^>\\n]*>)(\\[\\])?(.*?)$`, 'gm');
        return text.replace(pattern, (match, type, generics, array, rest) => {
          // 将整行包裹在反引号中
          return `\`${type}${generics}${array || ''}\`${rest}`;
        });
      };

      // 匹配常见集合/异步类型，如 Observable<Map<string, string>>
      content = wrapGenericTypeLines(content, 'Observable|Promise|Map|Set|Array|Record');

      // 修复类似 "Omit<AiaoRxChange, 'id'>[]" 这样的类型（如 Supabase 中的情况）
      content = wrapGenericTypeLines(
        content,
        'Omit|Pick|Partial|Required|Readonly|Extract|Exclude|ReturnType|InstanceType'
      );

      // 修复正文中的裸对象字面量描述，避免 MDX 将 { ... } 识别为表达式
      // 例如：同步结果 { synced: number, skipped: string[] }
      content = content.replace(/^([^`\n|#>*-][^\n{}]*?) (\{[^\n]+\})$/gm, (match, prefix, objectLiteral) => {
        return `${prefix} \`${objectLiteral}\``;
      });

      // 移除 TypeDoc 生成的 README 自引用模块行，避免生成无效链接
      content = content.replace(/^\| \[\]\(README\.md\) \| - \|\n?/gm, '');

      // 将不存在的相对目录链接改为纯文本说明，避免 Docusaurus 解析为坏链
      content = content.replace(
        /完整 SQL 脚本见 \[docker\/sql\/\]\(\.\.\/\.\.\/_media\/sql\) 目录。/g,
        '完整 SQL 脚本位于 `docs/api/_media/sql/` 目录。'
      );

      // 如果标题包含泛型，添加 frontmatter 指定 sidebar_label
      if (hasGeneric && sidebarLabel) {
        // Docusaurus 侧边栏会自动转义 < > 为 &lt; &gt;
        // 所以在 frontmatter 中我们保持原始的 < > 字符
        // 但同时也移除反引号，因为 frontmatter 不需要 MDX 转义
        const cleanLabel = sidebarLabel;

        // 检查文件是否已有 frontmatter
        if (!content.startsWith('---\n')) {
          // 没有 frontmatter，在文件开头添加
          content = `---\nsidebar_label: "${cleanLabel}"\n---\n\n${content}`;
        } else {
          // 已有 frontmatter，检查是否有 sidebar_label
          const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---\n/);
          if (frontmatterMatch) {
            const frontmatter = frontmatterMatch[1];
            if (!frontmatter.includes('sidebar_label:')) {
              // 在 frontmatter 中添加 sidebar_label
              const newFrontmatter = `---\n${frontmatter}\nsidebar_label: "${cleanLabel}"\n---\n`;
              content = content.replace(/^---\n[\s\S]*?\n---\n/, newFrontmatter);
            } else {
              // 更新现有的 sidebar_label
              const newFrontmatter = frontmatter.replace(/sidebar_label: ".*?"/, `sidebar_label: "${cleanLabel}"`);
              content = content.replace(/^---\n[\s\S]*?\n---\n/, `---\n${newFrontmatter}\n---\n`);
            }
          }
        }
      }
      if (content !== originalContent) {
        await writeFile(fullPath, content, 'utf-8');
        const relativePath = relative(apiDir, fullPath);
        console.log(`  ✓ ${relativePath}`);
      }
    }
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  flattenApiDocs().catch(error => {
    console.error('❌ 扁平化失败:', error);
    process.exit(1);
  });
}
