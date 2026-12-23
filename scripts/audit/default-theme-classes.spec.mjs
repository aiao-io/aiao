import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  classTokensFromSource,
  classTokensFromTemplate,
  compareThemeFile,
  themeFingerprint
} from './default-theme-classes.mjs';

test('模板：静态 class、[class] / [ngClass] / :class 绑定里的字符串与对象键、[class.xxx] 都取到，className 等不误认', () => {
  const html = [
    '<div class="btn btn-sm" data-class="ignored"></div>',
    `<div [class]="wide ? 'w-full p-4' : 'w-auto'"></div>`,
    `<span [ngClass]="{ 'tab-active': on }"></span>`,
    `<i :class="{ active: on, 'is-open': open }"></i>`,
    '<b [class.badge-error]="failed"></b>'
  ].join('\n');

  assert.deepEqual(
    classTokensFromTemplate(html).sort(),
    ['active', 'badge-error', 'btn', 'btn-sm', 'is-open', 'tab-active', 'w-auto', 'w-full', 'p-4'].sort()
  );
});

test('源码：JSX className（含模板字符串）、cn() 参数、Angular host 与内联模板都取到，普通字符串不算', () => {
  const tsx =
    "const a = 'not-a-class';\nconst el = <div className={`card ${on ? 'card-active' : ''}`}><p className={cn('px-2', on && 'py-1')} /></div>;";
  assert.deepEqual(classTokensFromSource(tsx, true).sort(), ['card', 'card-active', 'px-2', 'py-1']);

  const angular = [
    '@Component({',
    "  host: { class: 'block h-full', '[class.is-busy]': 'busy()' },",
    '  template: `<button class="btn btn-primary">ok</button>`',
    '})',
    'class A {}'
  ].join('\n');
  assert.deepEqual(classTokensFromSource(angular, false).sort(), ['block', 'btn', 'btn-primary', 'h-full', 'is-busy']);
});

test('Vue 单文件组件：模板与脚本的类名进多重集，<style> 块按全文比较', () => {
  const vue = [
    '<script setup lang="ts">',
    "const panel = cn('rounded', 'shadow');",
    '</script>',
    '<template><div class="flex gap-2" /></template>',
    '<style scoped>.x { color: red; }</style>'
  ].join('\n');

  assert.deepEqual(themeFingerprint('a/Comp.vue', vue), {
    classes: ['flex', 'gap-2', 'rounded', 'shadow'],
    styles: '<style scoped>.x { color: red; }</style>'
  });
});

// 块的切分不区分大小写，结束标签认 HTML 的写法（`</script >`、`</script\n>`、带属性），CodeQL js/bad-tag-filter：
// 原先只认小写的 `</script>`，这样写的脚本块整块漏掉，里面的类名改了也报不出来
test('Vue 单文件组件：大小写不同或结束标签带空白、属性的 <script> / <style> 块同样切出', () => {
  const vue = [
    '<SCRIPT setup lang="ts">',
    "const panel = cn('rounded');",
    '</SCRIPT >',
    '<script lang="ts">',
    "export const extra = cn('shadow');",
    '</script\n>',
    '<template><div class="flex" /></template>',
    '<Style scoped>.x { color: red; }</style foo="bar">'
  ].join('\n');

  assert.deepEqual(themeFingerprint('a/Comp.vue', vue), {
    classes: ['flex', 'rounded', 'shadow'],
    styles: '<Style scoped>.x { color: red; }</style foo="bar">'
  });
  assert.deepEqual(compareThemeFile('a/Comp.vue', vue, vue.replace("cn('shadow')", "cn('shadow-lg')")), [
    'a/Comp.vue：新增类名 shadow-lg',
    'a/Comp.vue：去掉类名 shadow'
  ]);
});

test('只换顺序、换行或挪动位置不算改动；增删类名、改样式、改样式表都逐文件报出', () => {
  const before = '<div class="btn btn-sm"></div>\n<span class="badge"></span>';
  const reordered = '<span class="badge"></span>\n<div\n  class="btn btn-sm"\n></div>';
  assert.deepEqual(compareThemeFile('x/a.html', before, reordered), []);

  assert.deepEqual(compareThemeFile('x/a.html', before, before.replace('btn-sm', 'btn-xs')), [
    'x/a.html：新增类名 btn-xs',
    'x/a.html：去掉类名 btn-sm'
  ]);
  assert.deepEqual(compareThemeFile('x/a.css', '.a{}', '.a{color:red}'), ['x/a.css：样式有改动']);
  assert.deepEqual(
    compareThemeFile('x/C.vue', '<template><i /></template><style>.a{}</style>', '<template><i /></template>'),
    ['x/C.vue：样式有改动']
  );
});

test('新增或删除不带类名的文件不算改动，删除带类名的文件报出去掉的类名', () => {
  assert.deepEqual(compareThemeFile('x/headless.ts', undefined, 'export const a = 1;'), []);
  assert.deepEqual(compareThemeFile('x/old.html', '<p class="m-0"></p>', undefined), ['x/old.html：去掉类名 m-0']);
});
