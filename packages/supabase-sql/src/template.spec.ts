import {
  commentHeader,
  parseScopePattern,
  qualifiedName,
  readTemplate,
  renderTemplate,
  roleName,
  scopeExpression,
  sqlIdentifier,
  sqlLiteral,
  SqlTemplateError,
  textArray,
  type TemplateName
} from './template.js';

describe('renderTemplate 占位符约定', () => {
  it('替换 {{名称}}，按布尔值保留或去掉块，标记行本身不进输出', () => {
    const source = [
      'a {{x}}',
      '-- {{#on}}',
      'kept {{x}}',
      '-- {{/on}}',
      '-- {{^on}}',
      'dropped',
      '-- {{/on}}',
      'z'
    ].join('\n');
    expect(renderTemplate(source, { x: '1', on: true })).toBe('a 1\nkept 1\nz');
    expect(renderTemplate(source, { x: '1', on: false })).toBe('a 1\ndropped\nz');
  });

  it('块可以嵌套：外层去掉时内层一并去掉', () => {
    const source = ['-- {{#outer}}', 'o', '-- {{#inner}}', 'i', '-- {{/inner}}', '-- {{/outer}}'].join('\n');
    expect(renderTemplate(source, { outer: true, inner: true })).toBe('o\ni');
    expect(renderTemplate(source, { outer: false, inner: true })).toBe('');
  });

  it('去掉的块里的占位符不要求有取值', () => {
    expect(renderTemplate('-- {{#on}}\n{{missing}}\n-- {{/on}}\nok', { on: false })).toBe('ok');
  });

  it('没有取值、取值类型不对、块没闭合或闭错都报错，不留原样的占位符', () => {
    expect(() => renderTemplate('{{missing}}', {})).toThrow(SqlTemplateError);
    expect(() => renderTemplate('{{flag}}', { flag: true })).toThrow(/needs a string/);
    expect(() => renderTemplate('-- {{#flag}}\nx', { flag: true })).toThrow(/never closed/);
    expect(() => renderTemplate('-- {{#a}}\n-- {{/b}}', { a: true })).toThrow(/does not close/);
    expect(() => renderTemplate('-- {{#flag}}\n-- {{/flag}}', { flag: 'yes' })).toThrow(/needs a boolean/);
  });
});

describe('标识符、字面量与作用域键', () => {
  it('标识符只收小写不加引号的名称，带 schema 的名称两段都校验', () => {
    expect(sqlIdentifier('team_id', 'x')).toBe('team_id');
    for (const bad of ['Team', '1x', 'a-b', 'a;drop', '"a"', ''])
      expect(() => sqlIdentifier(bad, 'x')).toThrow(SqlTemplateError);
    expect(qualifiedName('admin_private.memberships', 'x')).toEqual({
      qualified: 'admin_private.memberships',
      schema: 'admin_private',
      name: 'memberships'
    });
    expect(() => qualifiedName('memberships', 'x')).toThrow(/schema-qualified/);
    expect(() => qualifiedName('a.b.c', 'x')).toThrow(SqlTemplateError);
    expect(roleName('PUBLIC')).toBe('PUBLIC');
    expect(() => roleName('public; drop')).toThrow(SqlTemplateError);
  });

  it('字面量单引号成对写，数组字面量带类型', () => {
    expect(sqlLiteral("it's")).toBe("'it''s'");
    expect(textArray(['read', 'edit'])).toBe("ARRAY['read', 'edit']::text[]");
  });

  it('作用域键模式拼成 || 连接的表达式，只能引用分区列', () => {
    const parts = parseScopePattern('team:{team_id}:app:{app_id}', ['team_id', 'app_id'], 'scope');
    expect(scopeExpression(parts, 'm')).toBe("'team:' || m.team_id || ':app:' || m.app_id");
    expect(scopeExpression(parseScopePattern('{team_id}', ['team_id'], 'scope'), 'h')).toBe('h.team_id');
    expect(() => parseScopePattern('team:{other}', ['team_id'], 'scope')).toThrow(/not one of/);
    expect(() => parseScopePattern('team:', ['team_id'], 'scope')).toThrow(/no partition column/);
    expect(() => parseScopePattern('team:{team_id', ['team_id'], 'scope')).toThrow(/unclosed/);
    expect(() => parseScopePattern('team}:{team_id}', ['team_id'], 'scope')).toThrow(/stray/);
  });

  it('注释头每行加 -- ，空行只留 --', () => {
    expect(commentHeader(['生成', '', '勿改'])).toBe('-- 生成\n--\n-- 勿改');
    expect(commentHeader()).toBe('');
  });
});

describe('包内模板', () => {
  it('六套模板与调度脚本都在 templates/ 里，块标记成对', () => {
    const names: TemplateName[] = [
      'caller-grants',
      'members',
      'audit-archive',
      'audit-archive-cron',
      'invitations',
      'quota',
      'entity-tables'
    ];
    for (const name of names) {
      const source = readTemplate(name);
      const opens = source.match(/^-- \{\{[#^][a-z_]+\}\}$/gm) ?? [];
      const closes = source.match(/^-- \{\{\/[a-z_]+\}\}$/gm) ?? [];
      expect(opens.length, name).toBe(closes.length);
    }
  });
});
