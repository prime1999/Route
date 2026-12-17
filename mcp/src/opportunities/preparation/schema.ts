import { z } from "zod";

import { OPPORTUNITY_TYPES } from "../types.js";

/**
 * Schema for an important preparation-related date.
 */
export const preparationDateSchema = z.object({
  label: z.string(),
  value: z.string(),
});

/**
 * Schema for a requirement extracted from the opportunity source.
 */
export const preparationRequirementSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
});

/**
 * Schema for eligibility information.
 */
export const preparationEligibilitySchema = z.object({
  title: z.string(),
  description: z.string().optional(),
});

/**
 * Schema for participation or preparation constraints.
 */
export const preparationConstraintSchema = z.object({
  title: z.string(),
  description: z.string().optional(),
});

/**
 * Schema for opportunity categories, tracks, or themes.
 */
export const preparationCategorySchema = z.object({
  name: z.string(),
  description: z.string().optional(),
});

/**
 * Schema for submission information.
 */
export const preparationSubmissionSchema = z.object({
  requirements: z.array(z.string()).optional(),
  instructions: z.string().optional(),
  submissionUrl: z.url().optional(),
});

/**
 * Schema for source content retrieved for preparation.
 *
 * The content is preserved as source material instead of being
 * summarized inside Route.
 */
const sourcePageKindSchema = z.enum([
  "overview",
  "rules",
  "resources",
  "updates",
  "update",
  "dates",
  "listing",
  "api",
  "other",
]);

export const preparationSourceContentSchema = z.object({
  title: z.string().optional(),
  content: z.string(),
  url: z.url(),
  kind: sourcePageKindSchema.optional(),
});

/**
 * Schema for evidence-backed facts (see facts.ts).
 */
const factEvidenceSchema = z.object({
  url: z.url(),
  page: sourcePageKindSchema,
  excerpt: z.string(),
  location: z.string().optional(),
  field: z.string().optional(),
});

const confidenceSchema = z.enum(["high", "medium", "low"]);

const extractedFactSchema = z.object({
  status: z.enum(["extracted", "conflicting"]),
  value: z.unknown(),
  confidence: confidenceSchema,
  evidence: z.array(factEvidenceSchema),
  checkedAt: z.string(),
  note: z.string().optional(),
});

const unknownFactSchema = z.object({
  status: z.literal("unknown"),
  value: z.null(),
  reason: z.string(),
  checkedAt: z.string(),
});

export const preparedFactsSchema = z.record(
  z.string(),
  z.union([extractedFactSchema, unknownFactSchema]),
);

/**
 * Schema describing where the preparation context came from.
 */
export const preparationSourceSchema = z.object({
  provider: z.string(),
  url: z.url(),
  retrievedAt: z.string(),
});

/**
 * Complete runtime validation schema for prepare_opportunity.
 *
 * The existing Opportunity schema will be reused here rather than
 * creating another definition of an Opportunity.
 */
export const opportunityPreparationContextSchema = z.object({
  opportunity: z.object({
    id: z.string(),
    title: z.string(),
    type: z.enum(OPPORTUNITY_TYPES),
    organization: z.string(),
    description: z.string(),
    url: z.url(),
    source: z.string(),
    sourceUrl: z.url(),
    location: z.string().optional(),
    remote: z.boolean().optional(),
    deadline: z.string().optional(),
    prize: z.string().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),

  preparation: z.object({
    importantDates: z.array(preparationDateSchema).optional(),

    requirements: z.array(preparationRequirementSchema).optional(),

    eligibility: z.array(preparationEligibilitySchema).optional(),

    constraints: z.array(preparationConstraintSchema).optional(),

    categories: z.array(preparationCategorySchema).optional(),

    submission: preparationSubmissionSchema.optional(),

    facts: preparedFactsSchema.optional(),
  }),

  sourceContent: z.array(preparationSourceContentSchema).optional(),

  source: preparationSourceSchema,
});
