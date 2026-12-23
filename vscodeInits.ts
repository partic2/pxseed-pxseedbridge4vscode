//Initializers executed once after VS Code extension plugin service is connected.

import type { VscodeConnectionInitContext } from './utils';
import { initInlineRun } from './inlineRun';

export type VscodeConnectionInit = (ctx: VscodeConnectionInitContext) => Promise<void>;

export let vscodeConnectionInits: VscodeConnectionInit[] = [
    initInlineRun
];
