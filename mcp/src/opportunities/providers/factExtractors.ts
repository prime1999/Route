import { devpostExtractor } from "./devpostFacts.js";
import { grantsGovExtractor } from "./grantsGovFacts.js";
import { remoteOkExtractor } from "./remoteOkFacts.js";

/**
 * Every source's fact extractor.
 *
 * Register a new source here. The shared tests read this list, so a new
 * extractor is automatically checked against the shared vocabulary: every
 * key reported by two or more sources must be registered in vocabulary.ts,
 * and every source must report the keys that apply to all opportunities.
 *
 * See docs/adding-a-source.md.
 */
export const FACT_EXTRACTORS = {
  devpost: devpostExtractor,
  remoteok: remoteOkExtractor,
  grantsgov: grantsGovExtractor,
} as const;

/** Facts every source must report, whatever the kind of opportunity. */
export const UNIVERSAL_FACT_KEYS = ["name", "opens", "closes", "status", "applyUrl"] as const;
