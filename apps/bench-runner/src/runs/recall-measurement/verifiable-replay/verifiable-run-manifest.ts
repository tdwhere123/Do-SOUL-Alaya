import { createHash } from "node:crypto";
import { z } from "zod";

export const VERIFIABLE_RUN_MANIFEST_CONTRACT = "c54-wp1-verifiable-run-manifest-v1";
export const EXECUTION_MODES = ["native_public", "diagnostic_fixture"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];
const Sha256PinSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/u);

export function sha256Utf8(text: string): `sha256:${string}` {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

const DigestPinSchema = z.object({
  pin_id: z.string().min(1),
  digest: Sha256PinSchema
}).strict();

export const ReaderModelSpecSchema = z.object({
  model_id: z.string().min(1),
  temperature: z.number().min(0).max(2),
  top_p: z.number().min(0).max(1),
  max_tokens: z.number().int().positive(),
  prompt_digest: Sha256PinSchema
}).strict();

export const JudgeSpecSchema = z.object({
  judge_id: z.string().min(1),
  spec_digest: Sha256PinSchema
}).strict();

export const ResourceBudgetSchema = z.object({
  max_total_tokens: z.number().int().nonnegative(),
  max_total_tokens_unit: z.literal("utf8_bytes"),
  max_actions: z.number().int().nonnegative().optional()
}).strict();

export const VerifiableRunManifestSchema = z.object({
  contract: z.literal(VERIFIABLE_RUN_MANIFEST_CONTRACT),
  producer_digest: Sha256PinSchema,
  consumer_digest: Sha256PinSchema,
  dirty_patch_digest: Sha256PinSchema,
  dataset_id: z.string().min(1),
  cohort_manifest_digest: Sha256PinSchema,
  task_contract_version: z.string().min(1),
  index_generation: z.string().min(1),
  source_snapshot_pins: z.array(DigestPinSchema).readonly(),
  candidate_pool_digest: Sha256PinSchema,
  encoder_id: z.string().min(1),
  decoder_id: z.string().min(1),
  reader_model_spec: ReaderModelSpecSchema,
  judge_spec: JudgeSpecSchema,
  resource_budget: ResourceBudgetSchema,
  cache_protocol: z.string().min(1),
  execution_mode: z.enum(EXECUTION_MODES)
}).strict();

export type ReaderModelSpec = z.infer<typeof ReaderModelSpecSchema>;
export type JudgeSpec = z.infer<typeof JudgeSpecSchema>;
export type ResourceBudget = z.infer<typeof ResourceBudgetSchema>;
export type VerifiableRunManifest = z.infer<typeof VerifiableRunManifestSchema>;

export type ManifestIdentity = {
  readonly producer_digest: VerifiableRunManifest["producer_digest"];
  readonly consumer_digest: VerifiableRunManifest["consumer_digest"];
  readonly dirty_patch_digest: VerifiableRunManifest["dirty_patch_digest"];
  readonly dataset_id: string;
  readonly cohort_manifest_digest: VerifiableRunManifest["cohort_manifest_digest"];
  readonly task_contract_version: string;
  readonly index_generation: string;
};

export function manifestIdentity(manifest: VerifiableRunManifest): ManifestIdentity {
  return {
    producer_digest: manifest.producer_digest,
    consumer_digest: manifest.consumer_digest,
    dirty_patch_digest: manifest.dirty_patch_digest,
    dataset_id: manifest.dataset_id,
    cohort_manifest_digest: manifest.cohort_manifest_digest,
    task_contract_version: manifest.task_contract_version,
    index_generation: manifest.index_generation
  };
}
