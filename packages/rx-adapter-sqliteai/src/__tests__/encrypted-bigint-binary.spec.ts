import { runBigIntBinaryEncryptedSuite } from '@aiao/rx-test/encrypted';

import { sqliteaiEncryptedFactory } from './sqliteai-factory.js';

runBigIntBinaryEncryptedSuite({ factory: sqliteaiEncryptedFactory });
