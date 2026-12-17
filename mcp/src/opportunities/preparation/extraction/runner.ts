import {
  excerptOf,
  unknownFact,
  type Confidence,
  type Fact,
  type FactEvidence,
  type MaybeFact,
  type SourcePageKind,
} from "../facts.js";
import { linesOf, squash } from "./text.js";

/**
 * The reusable extraction layer.
 *
 * A source (Devpost, RemoteOK, Grants.gov, and any future one) describes how
 * to read its facts by writing an extractor: one small function per fact. The
 * runner does the work that must be the same for every source:
 *
 * - runs each fact on its own, so one bad rule cannot break the others
 * - turns a failure into an "unknown" fact with a reason, never a guess
 * - stamps every fact with when the source was read
 * - checks each fact's evidence against the source it points at, and lowers
 *   the confidence of any fact whose evidence cannot be found there
 *
 * Source pages are described as SourceDocuments, which can hold page text,
 * a structured record, or both.
 */

export interface SourceDocument {
  url: string;
  kind: SourcePageKind;
  title?: string;
  /** Page text. */
  text?: string;
  /** Structured data, for sources that give a record instead of page text. */
  record?: Record<string, unknown>;
}

/** Read a dotted path such as "synopsis.awardCeiling" from a record. */
export function getPath(record: unknown, path: string): unknown {
  let current: unknown = record;
  for (const key of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? String(value);
}

export interface FactOptions {
  status?: "extracted" | "conflicting";
  note?: string;
}

export class ExtractionContext<I = Record<string, never>> {
  private readonly memo = new Map<string, unknown>();
  private readonly lineCache = new Map<SourceDocument, string[]>();
  readonly results = new Map<string, MaybeFact<unknown>>();

  constructor(
    readonly documents: SourceDocument[],
    readonly checkedAt: string,
    readonly input: I,
  ) {}

  /** The first document of a kind. */
  doc(kind: SourcePageKind): SourceDocument | undefined {
    return this.documents.find((d) => d.kind === kind);
  }

  /** The non-empty lines of a document's text. */
  lines(doc: SourceDocument | undefined): string[] {
    if (!doc?.text) return [];
    let lines = this.lineCache.get(doc);
    if (!lines) {
      lines = linesOf(doc.text);
      this.lineCache.set(doc, lines);
    }
    return lines;
  }

  /** Compute something once and share it between facts. */
  once<T>(key: string, compute: () => T): T {
    if (!this.memo.has(key)) this.memo.set(key, compute());
    return this.memo.get(key) as T;
  }

  /** The result of an earlier fact, for facts that build on others. */
  get<T>(key: string): MaybeFact<T> | undefined {
    return this.results.get(key) as MaybeFact<T> | undefined;
  }

  /** Evidence quoted from a document's text. */
  textEvidence(doc: SourceDocument, text: string | string[], location?: string): FactEvidence {
    return {
      url: doc.url,
      page: doc.kind,
      excerpt: excerptOf(text),
      ...(location ? { location } : {}),
    };
  }

  /** Evidence read from a field of a document's structured record. */
  fieldEvidence(doc: SourceDocument, path: string): FactEvidence {
    return {
      url: doc.url,
      page: doc.kind,
      excerpt: excerptOf(`${path}: ${stringify(getPath(doc.record, path))}`),
      field: path,
    };
  }

  /** The value of a field of a document's record. */
  field(doc: SourceDocument | undefined, path: string): unknown {
    return doc?.record ? getPath(doc.record, path) : undefined;
  }

  fact<T>(
    value: T,
    confidence: Confidence,
    evidence: FactEvidence[],
    options: FactOptions = {},
  ): Fact<T> {
    return {
      status: options.status ?? "extracted",
      value,
      confidence,
      evidence,
      checkedAt: this.checkedAt,
      ...(options.note ? { note: options.note } : {}),
    };
  }

  unknown(reason: string) {
    return unknownFact(reason, this.checkedAt);
  }
}

export type FactFn<I> = (ctx: ExtractionContext<I>) => MaybeFact<any>;

export interface Extractor<I, F extends Record<string, FactFn<I>>> {
  provider: string;
  /** One function per fact, run in the order written. */
  facts: F;
}

/**
 * Define an extractor. The input type is given first and the facts are
 * inferred, so each fact's value type is kept:
 *
 *   const extractor = extractorFor<MyInput>()("mysource", {
 *     closes: (ctx) => ...,
 *   });
 */
export function extractorFor<I = Record<string, never>>() {
  return function define<F extends Record<string, FactFn<I>>>(
    provider: string,
    facts: F,
  ): Extractor<I, F> {
    return { provider, facts };
  };
}

export type FactsOf<E> = E extends Extractor<any, infer F>
  ? { [K in keyof F]: ReturnType<F[K]> }
  : never;

export interface RunInput<I> {
  documents: SourceDocument[];
  /** ISO time the documents were read. */
  retrievedAt: string;
  input: I;
}

/** Run every fact of an extractor over the documents. */
export function runExtractor<I, F extends Record<string, FactFn<I>>>(
  extractor: Extractor<I, F>,
  run: RunInput<I>,
): { [K in keyof F]: ReturnType<F[K]> } {
  const ctx = new ExtractionContext<I>(run.documents, run.retrievedAt, run.input);

  for (const [key, fn] of Object.entries(extractor.facts)) {
    let result: MaybeFact<unknown>;

    try {
      result = fn(ctx);
    } catch (error) {
      console.error(
        `[route] ${extractor.provider}.${key} could not be read:`,
        error instanceof Error ? error.message : error,
      );
      result = ctx.unknown("Route could not read this fact from the source.");
    }

    ctx.results.set(key, verifyEvidence(result, run.documents));
  }

  return Object.fromEntries(ctx.results) as { [K in keyof F]: ReturnType<F[K]> };
}

// ---------- evidence checking ----------

const MIN_CHECK_CHARS = 12;

/**
 * Problems with a fact's evidence: evidence missing, pointing at a page that
 * was not read, or quoting text the page does not contain.
 */
export function evidenceProblems(fact: MaybeFact<unknown>, documents: SourceDocument[]): string[] {
  if (fact.status === "unknown") return [];

  if (fact.evidence.length === 0) return ["there is no evidence"];

  const problems: string[] = [];

  for (const e of fact.evidence) {
    const doc = documents.find((d) => d.url === e.url && d.kind === e.page);
    if (!doc) {
      problems.push(`the evidence points at a page that was not read (${e.url})`);
      continue;
    }

    if (e.field) {
      const actual = getPath(doc.record, e.field);
      const wanted = squash(e.excerpt.replace(/…$/, ""));
      if (actual === undefined || !wanted.includes(squash(stringify(actual)).slice(0, 80))) {
        problems.push(`the field ${e.field} does not hold the quoted value`);
      }
      continue;
    }

    // Evidence from a part of the page that is not in the text says so.
    if (e.location) continue;

    const haystack = squash(`${doc.text ?? ""} ${doc.title ?? ""}`);
    const quoted = squash(e.excerpt.replace(/…$/, "")).split("\n")[0]!.slice(0, 80);

    if (quoted.length >= MIN_CHECK_CHARS && !haystack.includes(quoted)) {
      problems.push(`the quoted text was not found on the ${e.page} page`);
    }
  }

  return problems;
}

/** Lower the confidence of a fact whose evidence cannot be found. */
export function verifyEvidence(fact: MaybeFact<unknown>, documents: SourceDocument[]): MaybeFact<unknown> {
  const problems = evidenceProblems(fact, documents);
  if (problems.length === 0 || fact.status === "unknown") return fact;

  const warning = `Evidence could not be verified: ${problems.join("; ")}.`;
  return {
    ...fact,
    confidence: "low",
    note: fact.note ? `${fact.note} ${warning}` : warning,
  };
}
