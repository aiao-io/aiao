import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Project } from 'ts-morph';
import { afterEach, describe, expect, it } from 'vitest';
import analyzeFile from '../../cli/analyze-file.js';

describe('analyzeFile metadata safety', () => {
  const tempDirs: string[] = [];
  const project = new Project({
    skipAddingFilesFromTsConfig: true,
    tsConfigFilePath: path.resolve(import.meta.dirname, '../../../../../tsconfig.base.json')
  });

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { force: true, recursive: true })));
  });

  const createEntityFile = async (source: string): Promise<string> => {
    const tempDir = await mkdtemp(path.join(tmpdir(), 'rx-client-generator-analyze-'));
    tempDirs.push(tempDir);
    await mkdir(tempDir, { recursive: true });
    const filePath = path.join(tempDir, 'entity.ts');
    await writeFile(filePath, source, 'utf8');
    return filePath;
  };

  const analyze = (filePath: string) => {
    project.addSourceFileAtPath(filePath);
    project.resolveSourceFileDependencies();
    return analyzeFile(filePath, project);
  };

  it('never executes decorator metadata expressions', async () => {
    const marker = '__RX_CLIENT_GENERATOR_EXECUTED_METADATA__';
    Reflect.deleteProperty(globalThis, marker);
    const filePath = await createEntityFile(`
      import { Entity } from '@aiao/rx';

      @Entity((globalThis['${marker}'] = true, { name: 'Unsafe', properties: [] }))
      class Unsafe {}
    `);

    let thrown: unknown;
    try {
      analyze(filePath);
    } catch (error) {
      thrown = error;
    }

    try {
      expect(Reflect.has(globalThis, marker)).toBe(false);
      expect(thrown).toBeInstanceOf(Error);
      expect(thrown).toEqual(expect.objectContaining({ message: expect.stringContaining(filePath) }));
    } finally {
      Reflect.deleteProperty(globalThis, marker);
    }
  });

  it('fails with source location when metadata references a local value', async () => {
    const filePath = await createEntityFile(`
      import { Entity } from '@aiao/rx';

      const metadata = { name: 'LocalValue', properties: [] };

      @Entity(metadata)
      class LocalValue {}
    `);

    expect(() => analyze(filePath)).toThrow(filePath);
    expect(() => analyze(filePath)).toThrow(/:\d+:\d+/);
    expect(() => analyze(filePath)).toThrow(/metadata/);
  });

  it('fails explicitly when metadata contains a dynamic expression', async () => {
    const filePath = await createEntityFile(`
      import { Entity } from '@aiao/rx';

      @Entity({ name: 'Dynamic', properties: createProperties() })
      class Dynamic {}

      function createProperties() {
        return [];
      }
    `);

    expect(() => analyze(filePath)).toThrow(filePath);
    expect(() => analyze(filePath)).toThrow(/CallExpression/);
  });

  it('rejects a local object that shadows an approved enum instead of substituting the core value', async () => {
    const filePath = await createEntityFile(`
      import { Entity } from '@aiao/rx';

      const PropertyType = { integer: 'string' } as const;

      @Entity({ name: 'Shadow', properties: [{ name: 'value', type: PropertyType.integer }] })
      class Shadow {}
    `);

    expect(() => analyze(filePath)).toThrow(filePath);
    expect(() => analyze(filePath)).toThrow(/PropertyType must resolve to .*@aiao\/rx/);
  });

  it('rejects a same-named enum exported by another module', async () => {
    const filePath = await createEntityFile(`
      import { Entity } from '@aiao/rx';
      import { PropertyType } from './enums.js';

      @Entity({ name: 'Foreign', properties: [{ name: 'value', type: PropertyType.integer }] })
      class Foreign {}
    `);
    await writeFile(path.join(path.dirname(filePath), 'enums.ts'), "export enum PropertyType { integer = 'string' }");

    expect(() => analyze(filePath)).toThrow(/PropertyType must resolve to .*@aiao\/rx/);
  });

  it('accepts approved enums imported from @aiao/rx under an alias', async () => {
    const filePath = await createEntityFile(`
      import { Entity, PropertyType as Kind } from '@aiao/rx';

      @Entity({ name: 'Aliased', properties: [{ name: 'value', type: Kind.integer }] })
      class Aliased {}
    `);

    const [result] = analyze(filePath);

    expect(result.metadataOptions.properties).toEqual([{ name: 'value', type: 'integer' }]);
  });

  it('statically evaluates literal metadata and approved enum members', async () => {
    const filePath = await createEntityFile(`
      import { Entity, OnDeleteAction, PropertyType, RelationKind } from '@aiao/rx';

      @Entity({
        name: 'SafeEntity',
        displayName: \`Safe entity\`,
        log: false,
        properties: [
          { name: 'id', type: PropertyType.uuid, nullable: true, default: null },
          { name: 'rank', type: PropertyType.integer, default: -1 }
        ],
        relations: [
          {
            name: 'parent',
            kind: RelationKind.MANY_TO_ONE,
            mappedEntity: 'SafeEntity',
            mappedProperty: 'children',
            onDelete: OnDeleteAction.CASCADE
          }
        ],
        features: { 'x.y': true }
      })
      class SafeEntity {}
    `);

    const [result] = analyze(filePath);

    expect(result.metadataOptions).toMatchObject({
      name: 'SafeEntity',
      displayName: 'Safe entity',
      log: false,
      properties: [
        { name: 'id', type: 'uuid', nullable: true, default: null },
        { name: 'rank', type: 'integer', default: -1 }
      ],
      relations: [
        {
          name: 'parent',
          kind: 'm:1',
          mappedEntity: 'SafeEntity',
          mappedProperty: 'children',
          onDelete: 'CASCADE'
        }
      ],
      features: { 'x.y': true }
    });
  });
});
