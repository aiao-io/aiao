/** 大文件传输（US-705 AC#8）的计量：浏览器与桌面两套用例共用，只作报告、不参与判定。 */
import { test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

/**
 * 存活内存比开始时多出的峰值的上限（MiB）。整份缓冲一个大文件至少要 256 MiB（浏览器）或 1 GiB（桌面），
 * 接收窗口与发送缓冲各 8 块、每块 48 KiB，合计不到 1 MiB。
 */
export const LIVE_GROWTH_LIMIT_MIB = 32;

/** 一次大文件传输的计量。 */
export interface TransferMeasure {
  readonly elapsedMs: number;
  /** 这次实际传过来的字节。 */
  readonly bytes: number;
  /** 供块端、接收端的存活内存比开始时多出的峰值（MiB）。 */
  readonly liveMemoryGrowthMiB: readonly number[];
  /** 接收端同时持有的块最多几个。 */
  readonly maxHeldChunks: number;
  /**
   * 供块端通道里排队待发的字节峰值：浏览器是 DataChannel 的 `bufferedAmount`（浏览器异步回报，比实际排队的偏大），
   * 桌面是帧交给 socket 那一刻的写缓冲。
   */
  readonly channelBufferedPeak?: number;
  /** 桌面 socket 写缓冲的高水位：写入之后超过它，传输层就等 `drain` 再交下一帧。 */
  readonly channelHighWaterMark?: number;
}

/** 把计量写进这个用例的输出目录（`transfer-report.json`，随 Playwright 产物归档）并记进注解。 */
export const archive = async (measure: TransferMeasure): Promise<void> => {
  const mibPerSecond = Math.round((measure.bytes / 2 ** 20 / (measure.elapsedMs / 1000)) * 10) / 10;
  const path = test.info().outputPath('transfer-report.json');
  await writeFile(path, JSON.stringify({ ...measure, mibPerSecond }, null, 2));
  await test.info().attach('transfer-report', { path, contentType: 'application/json' });
  const [sender, receiver] = measure.liveMemoryGrowthMiB;
  test
    .info()
    .annotations.push(
      { type: 'elapsed', description: `${measure.elapsedMs} ms（${mibPerSecond} MiB/s）` },
      { type: 'live-memory-growth', description: `供块端 ${sender} MiB，接收端 ${receiver} MiB` }
    );
};
