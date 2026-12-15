/**
 * 密钥环单例表在 SQLite 里的物理名。
 *
 * @remarks
 * 单独成一个文件，是为了让密钥环存储与旧名升级（`system/legacy-system-upgrade.ts`）共用同一个名字而不互相 import：
 * 存储要在读路径上调升级里的护栏，升级又要知道现名表叫什么，两边各写一份字面量就是两份会漂移的落盘名。
 *
 * 这张表没有实体元数据，名字不带命名空间前缀，是裸表名。
 */
export const SQLITE_KEYRING_TABLE = 'rx_db_keyring';
