import { ENTITY_STATIC_TYPES, type UUID } from '@aiao/rx';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, EMPTY, Subject, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useCount,
  useFind,
  useFindAll,
  useFindByCursor,
  useFindOne,
  useFindOneOrFail,
  useGet,
  useRepositoryQuery
} from '../hooks';

interface GetOptions {
  id: string;
}

interface QueryOptions {
  where?: { name: string };
}

interface CursorOptions extends QueryOptions {
  limit?: number;
}

interface TestEntityStaticTypes {
  countOptions: QueryOptions;
  findAllOptions: QueryOptions;
  findByCursorOptions: CursorOptions;
  findOneOptions: QueryOptions;
  findOneOrFailOptions: QueryOptions;
  findOptions: QueryOptions;
  getOptions: GetOptions;
  idType: string;
}

class MockEntity {
  static [ENTITY_STATIC_TYPES]: TestEntityStaticTypes = {
    countOptions: {},
    findAllOptions: {},
    findByCursorOptions: {},
    findOneOptions: {},
    findOneOrFailOptions: {},
    findOptions: {},
    getOptions: { id: '' },
    idType: ''
  };

  static get = vi.fn();
  static findOne = vi.fn();
  static findOneOrFail = vi.fn();
  static find = vi.fn();
  static findByCursor = vi.fn();
  static findAll = vi.fn();
  static count = vi.fn();

  createdAt = new Date(0);
  id: UUID = '00000000-0000-0000-0000-000000000000';
  name = '';
  updatedAt = new Date(0);
}

const TestEntity = MockEntity;

describe('hooks', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection()]
    });
    vi.clearAllMocks();
  });

  describe('useRepositoryQuery', () => {
    it('should return AiaoRxResource with all signals', () => {
      const mockSubject = new BehaviorSubject({ id: '1', name: 'Test' });
      MockEntity.get.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });

        expect(resource.value).toBeDefined();
        expect(resource.error).toBeDefined();
        expect(resource.isLoading).toBeDefined();
        expect(resource.isEmpty).toBeDefined();
        expect(resource.hasValue).toBeDefined();
      });
    });

    it('does not start a repository query before any signal is read', () => {
      TestBed.runInInjectionContext(() => {
        useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });
        TestBed.flushEffects();

        expect(MockEntity.get).not.toHaveBeenCalled();
      });
    });

    // 只有 value 纳入惰性链路时，`@if (isLoading()) {} @else if (hasValue()) {} @else {}`
    // 这种完全合理的模板永远读不到 value()，查询永不启动，UI 永久停在空态。
    it.each(['isLoading', 'hasValue', 'isEmpty', 'error'] as const)(
      'starts the repository query when only %s is read',
      stateKey => {
        MockEntity.get.mockReturnValue(new BehaviorSubject({ id: '1', name: 'Test' }).asObservable());

        TestBed.runInInjectionContext(() => {
          const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });
          resource[stateKey]();
          TestBed.flushEffects();

          expect(MockEntity.get).toHaveBeenCalled();
        });
      }
    );

    // React (rx-react/src/hooks.ts) 与 Vue (rx-vue/src/hooks.ts) 的 isLoading 初值都是 true
    it('reports isLoading as true before the first emission, matching React and Vue', () => {
      MockEntity.get.mockReturnValue(new Subject().asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });

        expect(resource.isLoading()).toBe(true);
      });
    });

    it('should set isLoading to true when fetching', () => {
      const mockSubject = new Subject();
      MockEntity.get.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });

        // 读取 value 以触发订阅。
        resource.value();
        TestBed.flushEffects();

        expect(resource.isLoading()).toBe(true);
      });
    });

    it('should set hasValue to true when data is received', () => {
      const mockSubject = new BehaviorSubject({ id: '1', name: 'Test' });
      MockEntity.get.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });

        // 触发订阅并等待数据。
        resource.value();
        TestBed.flushEffects();

        expect(resource.hasValue()).toBe(true);
      });
    });

    it('should set isEmpty to true for empty array', () => {
      const mockSubject = new BehaviorSubject<MockEntity[]>([]);
      MockEntity.find.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'find', [], {});

        resource.value();
        TestBed.flushEffects();

        expect(resource.isEmpty()).toBe(true);
      });
    });

    it('should set isEmpty to false for non-empty array', () => {
      const mockSubject = new BehaviorSubject([{ id: '1', name: 'Test' }]);
      MockEntity.find.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'find', [], {});

        resource.value();
        TestBed.flushEffects();

        expect(resource.isEmpty()).toBe(false);
      });
    });

    it('should set isEmpty to true for null/undefined value', () => {
      const mockSubject = new BehaviorSubject(null);
      MockEntity.findOne.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'findOne', undefined, {});

        resource.value();
        TestBed.flushEffects();

        expect(resource.isEmpty()).toBe(true);
      });
    });

    it('should set error when observable errors', () => {
      const mockError = new Error('Test error');
      MockEntity.get.mockReturnValue(throwError(() => mockError));

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });

        resource.value();
        TestBed.flushEffects();

        expect(resource.error()).toBe(mockError);
        expect(resource.isLoading()).toBe(false);
      });
    });

    it('should support function options for reactive queries', () => {
      const mockSubject = new BehaviorSubject({ id: '1', name: 'Test' });
      MockEntity.get.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const optionsFn = vi.fn(() => ({ id: '1' }));
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, optionsFn);

        resource.value();
        TestBed.flushEffects();

        expect(optionsFn).toHaveBeenCalled();
      });
    });

    it('should update value when observable emits new data', () => {
      const mockSubject = new BehaviorSubject({ id: '1', name: 'Test 1' });
      MockEntity.get.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });

        resource.value();
        TestBed.flushEffects();

        mockSubject.next({ id: '1', name: 'Test 2' });
        TestBed.flushEffects();

        expect(resource.hasValue()).toBe(true);
      });
    });

    it('re-subscribes with reactive options and resets request state', () => {
      const firstQuery = new Subject<{ id: string; name: string }>();
      const secondQuery = new Subject<{ id: string; name: string }>();
      MockEntity.get.mockReturnValueOnce(firstQuery.asObservable()).mockReturnValueOnce(secondQuery.asObservable());

      TestBed.runInInjectionContext(() => {
        const options = signal({ id: '1' });
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, () => options());
        resource.value();
        TestBed.flushEffects();

        firstQuery.next({ id: '1', name: 'First' });
        expect(resource.hasValue()).toBe(true);

        options.set({ id: '2' });
        TestBed.flushEffects();

        expect(firstQuery.observed).toBe(false);
        expect(MockEntity.get).toHaveBeenLastCalledWith({ id: '2' });
        expect(resource.isLoading()).toBe(true);
        expect(resource.hasValue()).toBe(false);
        expect(resource.isEmpty()).toBeUndefined();
        expect(resource.error()).toBeUndefined();

        secondQuery.next({ id: '2', name: 'Second' });
        expect(resource.value()).toEqual({ id: '2', name: 'Second' });
      });
    });

    it('reports a missing repository method in resource state', () => {
      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'missing', undefined, {});
        resource.value();
        TestBed.flushEffects();

        expect(resource.error()?.message).toBe('Method "missing" not found on EntityType');
        expect(resource.isLoading()).toBe(false);
        expect(resource.hasValue()).toBe(false);
        expect(resource.isEmpty()).toBeUndefined();
      });
    });

    it('reports synchronous repository failures in resource state', () => {
      const queryError = new Error('Query setup failed');
      MockEntity.get.mockImplementation(() => {
        throw queryError;
      });

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });
        resource.value();
        TestBed.flushEffects();

        expect(resource.error()).toBe(queryError);
        expect(resource.isLoading()).toBe(false);
        expect(resource.hasValue()).toBe(false);
        expect(resource.isEmpty()).toBeUndefined();
      });
    });

    it('normalizes non-Error observable failures', () => {
      MockEntity.get.mockReturnValue(throwError(() => 'Query failed'));

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });
        resource.value();
        TestBed.flushEffects();

        expect(resource.error()).toEqual(new Error('Query failed'));
      });
    });

    it('clears loading when a query completes without a value', () => {
      MockEntity.get.mockReturnValue(EMPTY);

      TestBed.runInInjectionContext(() => {
        const resource = useRepositoryQuery(TestEntity, 'get', undefined, { id: '1' });
        resource.value();
        TestBed.flushEffects();

        expect(resource.isLoading()).toBe(false);
        expect(resource.hasValue()).toBe(false);
      });
    });
  });

  describe('useGet', () => {
    it('should call get method on entity', () => {
      const mockSubject = new BehaviorSubject({ id: '1', name: 'Test' });
      MockEntity.get.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useGet(TestEntity, { id: '1' });

        resource.value();
        TestBed.flushEffects();

        expect(MockEntity.get).toHaveBeenCalledWith({ id: '1' });
      });
    });

    it('should return undefined as default value', () => {
      const mockSubject = new Subject();
      MockEntity.get.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useGet(TestEntity, { id: '1' });

        expect(resource.value()).toBeUndefined();
      });
    });
  });

  describe('useFindOne', () => {
    it('should call findOne method on entity', () => {
      const mockSubject = new BehaviorSubject({ id: '1', name: 'Test' });
      MockEntity.findOne.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useFindOne(TestEntity, { where: { name: 'Test' } });

        resource.value();
        TestBed.flushEffects();

        expect(MockEntity.findOne).toHaveBeenCalledWith({ where: { name: 'Test' } });
      });
    });

    it('should return undefined when not found', () => {
      const mockSubject = new BehaviorSubject(undefined);
      MockEntity.findOne.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useFindOne(TestEntity, { where: { name: 'NonExistent' } });

        resource.value();
        TestBed.flushEffects();

        expect(resource.isEmpty()).toBe(true);
      });
    });
  });

  describe('useFindOneOrFail', () => {
    it('should call findOneOrFail method on entity', () => {
      const mockSubject = new BehaviorSubject({ id: '1', name: 'Test' });
      MockEntity.findOneOrFail.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useFindOneOrFail(TestEntity, { where: { name: 'Test' } });

        resource.value();
        TestBed.flushEffects();

        expect(MockEntity.findOneOrFail).toHaveBeenCalled();
      });
    });
  });

  describe('useFind', () => {
    it('should call find method on entity', () => {
      const mockSubject = new BehaviorSubject([{ id: '1', name: 'Test' }]);
      MockEntity.find.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useFind(TestEntity, { where: { name: 'Test' } });

        resource.value();
        TestBed.flushEffects();

        expect(MockEntity.find).toHaveBeenCalled();
      });
    });

    it('should return empty array as default value', () => {
      const mockSubject = new Subject();
      MockEntity.find.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useFind(TestEntity, {});

        expect(resource.value()).toEqual([]);
      });
    });

    it('should handle multiple results', () => {
      const mockData = [
        { id: '1', name: 'Test 1' },
        { id: '2', name: 'Test 2' }
      ];
      const mockSubject = new BehaviorSubject(mockData);
      MockEntity.find.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useFind(TestEntity, {});

        resource.value();
        TestBed.flushEffects();

        expect(resource.isEmpty()).toBe(false);
        expect(resource.hasValue()).toBe(true);
      });
    });
  });

  describe('useFindByCursor', () => {
    it('should call findByCursor method on entity', () => {
      const mockSubject = new BehaviorSubject([{ id: '1', name: 'Test' }]);
      MockEntity.findByCursor.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useFindByCursor(TestEntity, { limit: 10 });

        resource.value();
        TestBed.flushEffects();

        expect(MockEntity.findByCursor).toHaveBeenCalledWith({ limit: 10 });
      });
    });
  });

  describe('useFindAll', () => {
    it('should call findAll method on entity', () => {
      const mockSubject = new BehaviorSubject([{ id: '1', name: 'Test' }]);
      MockEntity.findAll.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useFindAll(TestEntity, {});

        resource.value();
        TestBed.flushEffects();

        expect(MockEntity.findAll).toHaveBeenCalled();
      });
    });
  });

  describe('useCount', () => {
    it('should call count method on entity', () => {
      const mockSubject = new BehaviorSubject(5);
      MockEntity.count.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useCount(TestEntity, {});

        resource.value();
        TestBed.flushEffects();

        expect(MockEntity.count).toHaveBeenCalled();
      });
    });

    it('should return number value', () => {
      const mockSubject = new BehaviorSubject(10);
      MockEntity.count.mockReturnValue(mockSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const resource = useCount(TestEntity, {});

        resource.value();
        TestBed.flushEffects();

        expect(resource.hasValue()).toBe(true);
      });
    });
  });

  describe('concurrent hook usage', () => {
    it('should handle multiple hooks simultaneously', () => {
      const getSubject = new BehaviorSubject({ id: '1', name: 'Test' });
      const findSubject = new BehaviorSubject([{ id: '1', name: 'Test' }]);
      const countSubject = new BehaviorSubject(5);

      MockEntity.get.mockReturnValue(getSubject.asObservable());
      MockEntity.find.mockReturnValue(findSubject.asObservable());
      MockEntity.count.mockReturnValue(countSubject.asObservable());

      TestBed.runInInjectionContext(() => {
        const getResource = useGet(TestEntity, { id: '1' });
        const findResource = useFind(TestEntity, {});
        const countResource = useCount(TestEntity, {});

        getResource.value();
        findResource.value();
        countResource.value();
        TestBed.flushEffects();

        expect(getResource.hasValue()).toBe(true);
        expect(findResource.hasValue()).toBe(true);
        expect(countResource.hasValue()).toBe(true);
      });
    });
  });
});
