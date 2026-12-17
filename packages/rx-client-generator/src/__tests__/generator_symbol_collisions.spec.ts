import { PropertyType, RelationKind, type EntityMetadataOptions } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { AiaoRxClientGenerator } from '../core/AiaoRxClientGenerator.js';
import type { GeneratorContext } from '../generators/RepositoryGenerator.interface.js';
import { RepositoryGeneratorBase } from '../generators/RepositoryGeneratorBase.js';
import { compileGeneratedConsumer } from '../testing/generated-consumer.js';
import { GEO_ENTITY_BASE, GEO_REPOSITORY, GeoRepositoryGenerator } from './helpers/fixture-repository-generator.js';

const createEntity = (name: string, overrides: Partial<EntityMetadataOptions> = {}): EntityMetadataOptions => ({
  name: name as Capitalize<string>,
  namespace: 'public',
  repository: 'Repository',
  extends: ['EntityBase'],
  properties: [],
  computedProperties: [],
  relations: [],
  indexes: [],
  ...overrides
});

const expectCollision = (
  generator: AiaoRxClientGenerator,
  expected: { entity: string; symbol: string; sources: readonly string[] }
): void => {
  let error: unknown;
  try {
    generator.exec();
  } catch (caught) {
    error = caught;
  }

  expect(error).toBeInstanceOf(Error);
  const message = error instanceof Error ? error.message : '';
  expect(message).toContain('Generated symbol collision');
  expect(message).toContain(expected.entity);
  expect(message).toContain(expected.symbol);
  expected.sources.forEach(source => expect(message).toContain(source));
  expect(generator.project).toBeUndefined();
};

const addOwnerRelation = (generator: AiaoRxClientGenerator, propertyName: 'owner$' | 'ownerId'): void => {
  generator.addEntity(
    createEntity('Owner', {
      relations: [
        {
          name: 'tasks',
          kind: RelationKind.ONE_TO_MANY,
          mappedEntity: 'Task',
          mappedNamespace: 'public',
          mappedProperty: 'owner'
        }
      ]
    })
  );
  generator.addEntity(
    createEntity('Task', {
      properties: [{ name: propertyName, type: PropertyType.string }],
      relations: [
        {
          name: 'owner',
          kind: RelationKind.MANY_TO_ONE,
          mappedEntity: 'Owner',
          mappedNamespace: 'public',
          mappedProperty: 'tasks'
        }
      ]
    })
  );
};

class ConflictingRepositoryGenerator extends RepositoryGeneratorBase {
  readonly name = 'ConflictingRepository';

  protected generateMethods(context: GeneratorContext): void {
    this.addInstanceMethod(context, {
      name: 'save',
      returnType: 'void',
      docs: ['冲突方法']
    });
  }
}

class OverloadedRepositoryGenerator extends RepositoryGeneratorBase {
  readonly name = 'OverloadedRepository';

  protected generateMethods(context: GeneratorContext): void {
    context.classMethods.push(
      {
        name: 'lookup',
        isStatic: true,
        parameters: [{ name: 'value', type: 'string' }],
        returnType: 'string'
      },
      {
        name: 'lookup',
        isStatic: true,
        parameters: [{ name: 'value', type: 'number' }],
        returnType: 'number'
      }
    );
  }
}

describe('generated symbol collisions', () => {
  it('rejects an entity property that collides with the fixed save member', () => {
    const generator = new AiaoRxClientGenerator();
    generator.addEntity(
      createEntity('Task', {
        properties: [{ name: 'save', type: PropertyType.string }]
      })
    );

    expectCollision(generator, {
      entity: 'Task',
      symbol: 'save',
      sources: ['entity property "Task.save"', 'Repository generator "Repository"']
    });
  });

  it.each(['ownerId', 'owner$'] as const)('rejects property %s colliding with relation owner output', propertyName => {
    const generator = new AiaoRxClientGenerator();
    addOwnerRelation(generator, propertyName);

    expectCollision(generator, {
      entity: 'Task',
      symbol: propertyName,
      sources: [`entity property "Task.${propertyName}"`, 'relation "Task.owner"']
    });
  });

  it('rejects keyValue properties whose generated interface names collide', () => {
    const generator = new AiaoRxClientGenerator();
    generator.addEntity(
      createEntity('Config', {
        properties: [
          {
            name: 'meta',
            type: PropertyType.keyValue,
            properties: [{ name: 'left', type: PropertyType.string }]
          },
          {
            name: 'Meta' as Uncapitalize<string>,
            type: PropertyType.keyValue,
            properties: [{ name: 'right', type: PropertyType.number }]
          }
        ]
      })
    );

    expectCollision(generator, {
      entity: 'Config',
      symbol: 'ConfigMetaKeyValue',
      sources: ['keyValue property "Config.meta"', 'keyValue property "Config.Meta"']
    });
  });

  it('rejects case-insensitive split output file collisions', () => {
    const generator = new AiaoRxClientGenerator({ splitFiles: true });
    generator.addEntity(createEntity('User'));
    generator.addEntity(createEntity('user'));

    expectCollision(generator, {
      entity: 'user',
      symbol: 'user.js',
      sources: ['entity "User" split JavaScript file', 'entity "user" split JavaScript file']
    });
  });

  it('rejects exported type collisions across split files', () => {
    const generator = new AiaoRxClientGenerator({ splitFiles: true });
    generator.addEntity(createEntity('Task'));
    generator.addEntity(createEntity('TaskInitData'));

    expectCollision(generator, {
      entity: 'TaskInitData',
      symbol: 'TaskInitData',
      sources: ['entity "Task" initialization interface', 'entity declaration "TaskInitData"']
    });
  });

  it('rejects a public entity and namespace that emit the same AiaoRX member', () => {
    const generator = new AiaoRxClientGenerator();
    generator.addEntity(createEntity('Tenant'));
    generator.addEntity(createEntity('User', { namespace: 'Tenant' as Lowercase<string> }));

    expectCollision(generator, {
      entity: 'User',
      symbol: 'Tenant',
      sources: ['entity "Tenant" AiaoRX interface member', 'namespace "Tenant" AiaoRX interface member']
    });
  });

  it.each([
    ['EntityType', 'fixed AiaoRX import "EntityType"'],
    ['IEntity', 'fixed AiaoRX import "IEntity"'],
    ['RuleGroupBase', 'fixed AiaoRX import "RuleGroupBase"'],
    ['UUID', 'fixed AiaoRX import "UUID"'],
    ['Observable', 'fixed RxJS import "Observable"']
  ] as const)('rejects entity %s colliding with a fixed declaration import', (name, importSource) => {
    const generator = new AiaoRxClientGenerator();
    generator.addEntity(createEntity(name));

    expectCollision(generator, {
      entity: name,
      symbol: name,
      sources: [importSource, `entity declaration "${name}"`]
    });
  });

  // 每个声明文件都无条件导入 `EntityBase`（基类签名）与 `ENTITY_STATIC_TYPES`；同名实体在 .d.ts 里与导入撞名
  it.each(['EntityBase', 'ENTITY_STATIC_TYPES'] as const)(
    'rejects entity %s colliding with an always-emitted declaration import',
    name => {
      const generator = new AiaoRxClientGenerator();
      generator.addEntity(createEntity(name, { extends: [] }));

      expectCollision(generator, {
        entity: name,
        symbol: name,
        sources: [`fixed AiaoRX import "${name}"`, `entity declaration "${name}"`]
      });
    }
  );

  // 运行时模块按 `extends` 导入基类：实体与基类同名时生成 `import { EntityBase }` + `let EntityBase`，Node 直接 SyntaxError
  it.each([false, true])(
    'rejects an entity binding that shadows its runtime base class import (splitFiles=%s)',
    splitFiles => {
      const generator = new AiaoRxClientGenerator({ splitFiles });
      generator.addEntity(createEntity('EntityBase'));

      expectCollision(generator, {
        entity: 'EntityBase',
        symbol: 'EntityBase',
        sources: ['entity base class import "EntityBase"', 'entity class binding "EntityBase"']
      });
    }
  );

  it('rejects a plugin entity named after the plugin base class it extends', () => {
    const generator = new AiaoRxClientGenerator();
    generator.registerRepositoryGenerator(new GeoRepositoryGenerator());
    generator.addEntity(createEntity(GEO_ENTITY_BASE, { repository: GEO_REPOSITORY, extends: [GEO_ENTITY_BASE] }));

    expectCollision(generator, {
      entity: GEO_ENTITY_BASE,
      symbol: GEO_ENTITY_BASE,
      sources: [`entity base class import "${GEO_ENTITY_BASE}"`]
    });
  });

  it('rejects an entity named after another entity runtime base class in the shared index', () => {
    const generator = new AiaoRxClientGenerator();
    generator.registerRepositoryGenerator(new GeoRepositoryGenerator());
    generator.addEntity(createEntity('Place', { repository: GEO_REPOSITORY, extends: [GEO_ENTITY_BASE] }));
    generator.addEntity(createEntity(GEO_ENTITY_BASE));

    expectCollision(generator, {
      entity: GEO_ENTITY_BASE,
      symbol: GEO_ENTITY_BASE,
      sources: [`entity base class import "${GEO_ENTITY_BASE}"`]
    });
  });

  it('rejects a plugin entity colliding with its declared entity interface import', () => {
    const generator = new AiaoRxClientGenerator();
    generator.registerRepositoryGenerator(new GeoRepositoryGenerator());
    generator.addEntity(createEntity('IGeoEntity', { repository: GEO_REPOSITORY, extends: [GEO_ENTITY_BASE] }));

    expectCollision(generator, {
      entity: 'IGeoEntity',
      symbol: 'IGeoEntity',
      sources: ['entity base interface import "IGeoEntity"', 'entity declaration "IGeoEntity"']
    });
  });

  it('allows a plain entity named after a plugin entity interface', () => {
    const generator = new AiaoRxClientGenerator();
    generator.registerRepositoryGenerator(new GeoRepositoryGenerator());
    generator.addEntity(createEntity('IGeoEntity'));

    expect(() => generator.exec()).not.toThrow();
  });

  it('includes repository plugin members in collision validation', () => {
    const generator = new AiaoRxClientGenerator();
    generator.registerRepositoryGenerator(new ConflictingRepositoryGenerator());
    generator.addEntity(createEntity('Task', { repository: 'ConflictingRepository' }));

    expectCollision(generator, {
      entity: 'Task',
      symbol: 'save',
      sources: ['Repository generator "Repository"', 'Repository generator "ConflictingRepository"']
    });
  });

  it('allows legal method overloads emitted by a repository plugin', async () => {
    const generator = new AiaoRxClientGenerator();
    generator.registerRepositoryGenerator(new OverloadedRepositoryGenerator());
    generator.addEntity(createEntity('Task', { repository: 'OverloadedRepository' }));

    expect(() => generator.exec()).not.toThrow();
    const declaration = generator.getSourceFiles().find(file => file.getFilePath() === 'index.d.ts');
    expect(declaration?.getText().match(/static lookup/g)).toHaveLength(2);
    await expect(
      compileGeneratedConsumer(
        generator.getSourceFiles(),
        [
          "import { Task } from './generated/index.js';",
          "const byText: string = Task.lookup('task');",
          'const byNumber: number = Task.lookup(1);'
        ].join('\n')
      )
    ).resolves.toEqual([]);
  });
});
