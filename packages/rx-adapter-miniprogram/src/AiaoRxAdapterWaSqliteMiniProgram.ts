import type { AiaoRx } from '@aiao/rx';
import { AiaoRxAdapterSqliteBase, type SqliteClientLike } from '@aiao/rx-adapter-sqlite-core';
import { createWaSqliteMiniProgramClient } from './create-client.js';
import { ADAPTER_NAME, type WaSqliteMiniProgramAdapterOptions } from './mini-program.interface.js';

/** 微信小程序单连接 wa-sqlite adapter。 */
export class AiaoRxAdapterWaSqliteMiniProgram extends AiaoRxAdapterSqliteBase {
  readonly #dbName: string;
  override readonly name: string = ADAPTER_NAME;

  constructor(
    rx: AiaoRx,
    readonly options: WaSqliteMiniProgramAdapterOptions
  ) {
    super(rx, options);
    this.#dbName = rx.config.dbName;
  }

  protected override createClient(): Promise<SqliteClientLike> {
    return createWaSqliteMiniProgramClient(this.#dbName, this.options);
  }
}

declare module '@aiao/rx' {
  interface AiaoRxAdapters {
    [ADAPTER_NAME]: AiaoRxAdapterWaSqliteMiniProgram;
  }
}
