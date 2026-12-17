import type { AiaoRx } from '@aiao/rx';
import { useI18n } from '@aiao/rx-i18n-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { clearDB } from '../clear-db';
import type { BenchmarkResult, ScenarioRunOptions } from '../constants';
import type { BenchmarksMessageKey } from '../i18n/messages';
import { runConcurrencyTests } from '../scenarios/concurrency';
import { runLatencyTests } from '../scenarios/latency';
import { runScalabilityTests } from '../scenarios/scalability';
import { runThroughputTests } from '../scenarios/throughput';
import { createAiaoRx, type BenchmarkDatabase, type BenchmarkSqliteAdapter } from '../utils/rx-factory';

export type BenchmarkState = 'idle' | 'running' | 'completed' | 'error';

export interface BenchmarkSection {
  title: string;
  icon: string;
  results: BenchmarkResult[];
}

interface BenchmarkSuite {
  id: string;
  titleKey: BenchmarksMessageKey;
  icon: string;
  runner: (rx: AiaoRx, options: ScenarioRunOptions) => Promise<BenchmarkResult[]>;
}

const BENCHMARK_SUITES = [
  { id: 'throughput', titleKey: 'suite.throughput', icon: 'throughput', runner: runThroughputTests },
  { id: 'latency', titleKey: 'suite.latency', icon: 'latency', runner: runLatencyTests },
  { id: 'scalability', titleKey: 'suite.scalability', icon: 'scalability', runner: runScalabilityTests },
  { id: 'concurrency', titleKey: 'suite.concurrency', icon: 'concurrency', runner: runConcurrencyTests }
] satisfies readonly BenchmarkSuite[];

export function useBenchmark(sqliteAdapter: BenchmarkSqliteAdapter) {
  const { t } = useI18n();
  const [state, setState] = useState<BenchmarkState>('idle');
  const [sections, setSections] = useState<BenchmarkSection[]>([]);
  const [error, setError] = useState<string | null>(null);
  const databaseRef = useRef<BenchmarkDatabase | null>(null);
  const sqliteAdapterRef = useRef(sqliteAdapter);
  const benchmarkRunRef = useRef(0);

  const disconnectCurrentDatabase = useCallback(async () => {
    const current = databaseRef.current;
    databaseRef.current = null;

    if (!current) return;

    await current.dispose();
  }, []);

  const clearBenchmarkStorage = useCallback(
    async (reason: string) => {
      try {
        await clearDB(t);
      } catch (err) {
        console.warn(`Benchmark storage cleanup skipped during ${reason}:`, err);
      }
    },
    [t]
  );

  const createFreshBenchmarkDatabase = useCallback(
    async (adapter: BenchmarkSqliteAdapter, dbName: string) => {
      await disconnectCurrentDatabase();

      const next = await createAiaoRx(dbName, adapter);
      databaseRef.current = next;

      return next.rx;
    },
    [disconnectCurrentDatabase]
  );

  useEffect(() => {
    return () => {
      void disconnectCurrentDatabase();
    };
  }, [disconnectCurrentDatabase]);

  useEffect(() => {
    if (sqliteAdapterRef.current === sqliteAdapter) return;

    sqliteAdapterRef.current = sqliteAdapter;
    setSections([]);
    setError(null);
    setState('idle');

    // 使用 token 防止快速切换 adapter 时多次 clearDB 竞态执行。
    let cancelled = false;
    void (async () => {
      try {
        await disconnectCurrentDatabase();
        if (cancelled) return;
        await clearBenchmarkStorage('adapter switch');
      } catch (err) {
        if (cancelled) return;
        console.error('Failed to clear benchmark database after adapter switch:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clearBenchmarkStorage, disconnectCurrentDatabase, sqliteAdapter]);

  /**
   * 运行所有基准测试
   */
  const runBenchmarks = useCallback(async () => {
    setState('running');
    setError(null);
    setSections([]);

    try {
      const benchmarkRunId = ++benchmarkRunRef.current;
      const newSections: BenchmarkSection[] = [];

      await disconnectCurrentDatabase();
      await clearBenchmarkStorage('benchmark start');

      for (const suite of BENCHMARK_SUITES) {
        const suiteAiaoRx = await createFreshBenchmarkDatabase(
          sqliteAdapter,
          `benchmark-db-run-${benchmarkRunId}-${suite.id}`
        );
        const sectionIndex = newSections.length;
        const section: BenchmarkSection = { title: t(suite.titleKey), icon: suite.icon, results: [] };
        newSections.push(section);
        setSections(prev => [...prev, section]);

        const onResult = (result: BenchmarkResult) => {
          setSections(prev => {
            const updated = [...prev];
            updated[sectionIndex] = { ...updated[sectionIndex], results: [...updated[sectionIndex].results, result] };
            return updated;
          });
        };

        await suite.runner(suiteAiaoRx, { onResult, t });
      }

      await disconnectCurrentDatabase();
      await clearBenchmarkStorage('benchmark completion');
      setState('completed');
    } catch (err) {
      console.error('Benchmark failed:', err);
      await disconnectCurrentDatabase().catch(disconnectError => {
        console.error('Failed to disconnect benchmark database after error:', disconnectError);
      });
      await clearBenchmarkStorage('benchmark failure');
      setError(err instanceof Error ? err.message : t('benchmark.unknownError'));
      setState('error');
    }
  }, [clearBenchmarkStorage, createFreshBenchmarkDatabase, disconnectCurrentDatabase, sqliteAdapter, t]);

  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  const getAllResults = useCallback((): BenchmarkResult[] => {
    return sectionsRef.current.flatMap(section => section.results);
  }, []);

  return {
    state,
    sections,
    error,
    runBenchmarks,
    getAllResults,
    isRunning: state === 'running'
  };
}
