import type { OpenStage } from '../stage.js';
import type { AdminShellCase } from '../titles.js';

/** 一条用例：自己决定什么时候挂载外壳。 */
export type CaseBody = (open: OpenStage) => Promise<void>;

/** 一组用例，标题只能取自 {@link AdminShellCase}。 */
export type CaseGroup = Partial<Record<AdminShellCase, CaseBody>>;
