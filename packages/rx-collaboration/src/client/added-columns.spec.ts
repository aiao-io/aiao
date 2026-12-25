/** ADMIN-US-292：旧副本补列的套件，Node 里的 SQLite。 */
import { addedColumnsSuite } from './added-columns.suite.testing.js';
import { nodeCopyBench } from './copy-host-node.testing.js';

addedColumnsSuite(nodeCopyBench);
