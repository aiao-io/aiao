import { readMigrations } from '@aiao/rx-collaboration/server';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 商城的应用目录：订单命令在它的迁移里，装临时库时要给出它。 */
export const shopRoot = fileURLToPath(new URL('../../../../packages/rx-collaboration/shop', import.meta.url));

/** 商城的迁移，按执行的次序。 */
export const shopMigrations = () => readMigrations(join(shopRoot, 'migrations'));
