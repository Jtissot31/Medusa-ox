export {
  ALIAS_OWNERSHIP_PREFIX,
  ALIAS_REGEN_PREFIX,
  DEFAULT_ALIAS_SERVER_SALT,
  buildOwnershipMessage,
  buildRegenMessage,
  computeBlindIndex,
  formatAliasDisplay,
  generateRandomAlias,
  normalizeOxAlias,
  signAliasOwnership,
  signAliasRegeneration,
} from './AliasManager';
export type { AliasStatus } from './AliasManager';

export {
  loadOxAliasProfile,
  peekOxAliasCache,
  saveOxAliasProfile,
  subscribeOxAlias,
  wipeOxAliasProfile,
} from './AliasState';
export type { OxAliasProfile } from './AliasState';
