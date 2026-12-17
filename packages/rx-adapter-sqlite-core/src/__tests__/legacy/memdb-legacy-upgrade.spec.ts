/**
 * 旧名升级共享套件在 sqlite-core 自己的 memdb 后端（官方 sqlite-wasm 的 oo1 引擎）上跑一遍；
 * 各适配器包再用自己的存储跑同一组套件。
 */
import { legacyUpgradeSuite } from '../../testing.js';
import { memdbBackupHarness } from '../backup/memdb-harness.js';

legacyUpgradeSuite(memdbBackupHarness);
