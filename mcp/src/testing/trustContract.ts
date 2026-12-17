import assert from "node:assert/strict";

import type { MaybeFact } from "../opportunities/preparation/facts.js";
import { preparedFactsSchema } from "../opportunities/preparation/schema.js";
import {
  evidenceProblems,
  type SourceDocument,
} from "../opportunities/preparation/extraction/runner.js";
import { sharedShapeProblems } from "../opportunities/preparation/vocabulary.js";

/**
 * The quality bar every source's facts must meet. Call this from an
 * extractor's tests with the facts it produced and the documents it read:
 *
 *   assertTrustContract({ facts, documents, retrievedAt, expectedKeys });
 *
 * It checks that:
 * - every expected fact is present, as extracted, conflicting or unknown
 * - every fact is stamped with when the source was read
 * - an unknown fact has no value and says why
 * - every extracted fact has evidence and a confidence level
 * - every piece of evidence can be found in the source it points at
 * - shared keys have the shared value shape
 * - the whole set satisfies the published schema
 */
export function assertTrustContract(options: {
  facts: Record<string, MaybeFact<unknown>>;
  documents: SourceDocument[];
  retrievedAt: string;
  expectedKeys: string[];
}): void {
  const { facts, documents, retrievedAt, expectedKeys } = options;

  for (const key of expectedKeys) {
    assert.ok(key in facts, `missing fact: ${key}`);
  }

  for (const [key, fact] of Object.entries(facts)) {
    assert.equal(fact.checkedAt, retrievedAt, `${key}: wrong checkedAt`);

    if (fact.status === "unknown") {
      assert.equal(
        fact.value,
        null,
        `${key}: an unknown fact must have no value`,
      );
      assert.ok(
        fact.reason.trim().length > 0,
        `${key}: unknown without a reason`,
      );
      continue;
    }

    assert.ok(
      ["high", "medium", "low"].includes(fact.confidence),
      `${key}: bad confidence`,
    );
    assert.deepEqual(
      evidenceProblems(fact, documents),
      [],
      `${key}: evidence problems`,
    );
    assert.notEqual(
      fact.value,
      null,
      `${key}: an extracted fact must have a value`,
    );
  }

  assert.deepEqual(
    sharedShapeProblems(facts),
    [],
    "shared keys must keep the shared shape",
  );
  assert.doesNotThrow(
    () => preparedFactsSchema.parse(facts),
    "facts must satisfy the published schema",
  );
}
