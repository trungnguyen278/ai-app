// SPDX-License-Identifier: MIT
// The phone's own lock before a sensitive action (docs/architecture.md, Modules; ai-platform
// ADR-0025). What other modules may import of it.
export { askLock } from './lock';
export type { LockPrompt } from './lock';
