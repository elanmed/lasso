import { z } from "zod";

export const MISSING = "__MISSING__";

export const dedicatedSummaryRatio = 0.25;

export const maxTokenCountPerSummary = 5_000;

export const minContextWindow =
  (maxTokenCountPerSummary / dedicatedSummaryRatio) * 2;

const KeySchema = z.object({
  name: z.string().length(1),
  ctrl: z.boolean().optional(),
  meta: z.boolean().optional(),
  shift: z.boolean().optional(),
});

const ModelPricingSchema = z.object({
  inputPerMillion: z.number(),
  outputPerMillion: z.number(),
  cacheReadPerMillion: z.number().optional(),
  cacheWritePerMillion: z.number().optional(),
});

export type ModelPricing = z.infer<typeof ModelPricingSchema>;

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  date: number;
}

export const SpendTrackingSchema = z.strictObject({
  window: z.string().refine(
    (window) => {
      if (window.length < 2) return false;
      const suffix = window.slice(-1);
      if (!["s", "m", "h", "d"].includes(suffix)) return false;
      const prefix = window.slice(0, -1);
      if (Number.isNaN(Number(prefix))) return false;
      if (Number(prefix) < 0) return false;
      return true;
    },
    {
      message: "spendTracking.window must be of the format '[>= 0][s,m,h,d]'",
    },
  ),
  dollarLimit: z.number().optional(),
});

export type SpendTracking = z.infer<typeof SpendTrackingSchema>;

const SdkProviderSchema = z.enum([
  "anthropic",
  "openai-compatible",
  "openai",
  "google",
  MISSING,
]);

export type SdkProvider = z.infer<typeof SdkProviderSchema>;

const TranscriptionSdkProviderSchema = z.enum(["google", "openai"]);

export type TranscriptionSdkProvider = z.infer<
  typeof TranscriptionSdkProviderSchema
>;

const ModelSchema = z.string();

const BaseURLSchema = z.string();

const GatewaySchema = z.enum(["opencode"]);

const PricingPerModelSchema = z.record(
  z.string(),
  ModelPricingSchema.nullable(),
);

const ContextWindowPerModelSchema = z.record(
  z.string(),
  z.number().min(minContextWindow).nullable(),
);

const DefaultedPricingPerModelSchema = z.record(z.string(), ModelPricingSchema);

const DefaultedContextWindowPerModelSchema = z.record(z.string(), z.number());

const KeymapsSchema = z
  .record(z.string(), KeySchema.nullable())
  .refine((keymaps) => keymaps["edit"] !== null, {
    message: "`keymaps.edit` cannot be removed",
  });

const DefaultedKeymapsSchema = z
  .object({ edit: KeySchema })
  .catchall(KeySchema);

const GlobListsSchema = z.strictObject({
  include: z.array(z.string()).optional(),
  exclude: z.array(z.string()).optional(),
});

const DefaultedGlobListsSchema = z.strictObject({
  include: z.array(z.string()),
  exclude: z.array(z.string()),
});

const SubagentModelsSchema = z.array(z.string());

const LoadingStateFrameDurationSchema = z.number();

const LoadingStateFramesSchema = z
  .array(z.string())
  .refine(
    (frames) => {
      if (frames.length === 0) return true;
      return new Set(frames.map((f) => f.length)).size === 1;
    },
    { message: "All loadingStateFrames strings must be the same length" },
  )
  .refine((frames) => frames.length >= 2, {
    message: "loadingStateFrames must be at least length 2",
  });

const PromptPrefixSchema = z.string();

const ApiKeyEnvSchema = z.string().min(1);

const SuppressConfigWarningsSchema = z.boolean();

const SuppressToolEditDiffsSchema = z.boolean();

const EditOnTypeSchema = z.boolean();

const EditorPaneHeightSchema = z.number().int().min(1).nullable();

const DingOnIdleSchema = z.boolean();

const DingCommandSchema = z.string().min(1).nullable();

const DingDelaySchema = z.number().int().min(0);

const AsciiOnlySchema = z.boolean();

const SuppressStartupDurationsSchema = z.boolean();

const MessageQueueDelimiterSchema = z.string().refine(
  (delimiter) => {
    if (delimiter.length === 0) return false;
    if (delimiter.includes("\n")) return false;
    return delimiter === delimiter.trim();
  },
  {
    message:
      "messageQueueDelimiter must be one non-blank line with no surrounding whitespace",
  },
);

const ReasoningSchema = z.enum([
  "provider-default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);

export type Reasoning = z.infer<typeof ReasoningSchema>;

const McpHeadersSchema = z.record(z.string(), z.string());

const McpSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("http"),
    url: z.string(),
    protocolVersion: z.string().optional(),
    headers: McpHeadersSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("sse"),
    url: z.string(),
    protocolVersion: z.string().optional(),
    headers: McpHeadersSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("stdio"),
    command: z.string(),
    args: z.array(z.string()).optional(),
  }),
]);

const McpsSchema = z.record(z.string(), McpSchema.nullable());

const DefaultedMcpsSchema = z.record(z.string(), McpSchema);

export type Mcp = z.infer<typeof McpSchema>;

export const ConfigSchema = z.strictObject({
  model: ModelSchema.optional(),
  baseURL: BaseURLSchema.optional(),
  sdkProvider: SdkProviderSchema.optional(),
  apiKeyEnv: ApiKeyEnvSchema.optional(),
  transcriptionSdkProvider: TranscriptionSdkProviderSchema.optional(),
  transcriptionApiKeyEnv: ApiKeyEnvSchema.optional(),
  transcriptionModel: ModelSchema.optional(),
  transcriptionBaseURL: BaseURLSchema.optional(),
  gateway: GatewaySchema.optional(),
  pricingPerModel: PricingPerModelSchema.optional(),
  contextWindowPerModel: ContextWindowPerModelSchema.optional(),
  keymaps: KeymapsSchema.optional(),
  skillGlobs: GlobListsSchema.optional(),
  slashCommandGlobs: GlobListsSchema.optional(),
  contextFileGlobs: GlobListsSchema.optional(),
  subagentModels: SubagentModelsSchema.optional(),
  loadingStateFrameDuration: LoadingStateFrameDurationSchema.optional(),
  loadingStateFrames: LoadingStateFramesSchema.optional(),
  promptPrefix: PromptPrefixSchema.optional(),
  suppressConfigWarnings: SuppressConfigWarningsSchema.optional(),
  asciiOnly: AsciiOnlySchema.optional(),
  suppressStartupDurations: SuppressStartupDurationsSchema.optional(),
  suppressToolEditDiffs: SuppressToolEditDiffsSchema.optional(),
  editOnType: EditOnTypeSchema.optional(),
  editorPaneHeight: EditorPaneHeightSchema.optional(),
  dingOnIdle: DingOnIdleSchema.optional(),
  dingCommand: DingCommandSchema.optional(),
  dingDelay: DingDelaySchema.optional(),
  messageQueueDelimiter: MessageQueueDelimiterSchema.optional(),
  reasoning: ReasoningSchema.optional(),
  mcps: McpsSchema.optional(),
  spendTracking: SpendTrackingSchema.optional(),
});

export type Config = z.infer<typeof ConfigSchema>;

export type ConfigKey = keyof Config;

export const DefaultedConfigSchema = z.strictObject({
  model: ModelSchema,
  baseURL: BaseURLSchema.optional(),
  sdkProvider: SdkProviderSchema,
  apiKeyEnv: ApiKeyEnvSchema,
  transcriptionSdkProvider: TranscriptionSdkProviderSchema.optional(),
  transcriptionApiKeyEnv: ApiKeyEnvSchema,
  transcriptionModel: ModelSchema.optional(),
  transcriptionBaseURL: BaseURLSchema.optional(),
  gateway: GatewaySchema.optional(),
  pricingPerModel: DefaultedPricingPerModelSchema,
  contextWindowPerModel: DefaultedContextWindowPerModelSchema,
  keymaps: DefaultedKeymapsSchema,
  skillGlobs: DefaultedGlobListsSchema,
  slashCommandGlobs: DefaultedGlobListsSchema,
  contextFileGlobs: DefaultedGlobListsSchema,
  subagentModels: SubagentModelsSchema,
  loadingStateFrameDuration: LoadingStateFrameDurationSchema,
  loadingStateFrames: LoadingStateFramesSchema,
  promptPrefix: PromptPrefixSchema,
  suppressConfigWarnings: SuppressConfigWarningsSchema,
  asciiOnly: AsciiOnlySchema,
  suppressStartupDurations: SuppressStartupDurationsSchema,
  suppressToolEditDiffs: SuppressToolEditDiffsSchema,
  editOnType: EditOnTypeSchema,
  editorPaneHeight: EditorPaneHeightSchema,
  dingOnIdle: DingOnIdleSchema,
  dingCommand: DingCommandSchema,
  dingDelay: DingDelaySchema,
  messageQueueDelimiter: MessageQueueDelimiterSchema,
  reasoning: ReasoningSchema,
  mcps: DefaultedMcpsSchema,
  spendTracking: SpendTrackingSchema.optional(),
});

export type DefaultedConfig = z.infer<typeof DefaultedConfigSchema>;

export type Key = z.infer<typeof KeySchema>;

export function isSameKey(a: Key, b: Key) {
  return (
    a.name === b.name &&
    (a.ctrl ?? false) === (b.ctrl ?? false) &&
    (a.meta ?? false) === (b.meta ?? false) &&
    (a.shift ?? false) === (b.shift ?? false)
  );
}

export const defaultConfig: DefaultedConfig = {
  model: MISSING,
  sdkProvider: MISSING,
  apiKeyEnv: "LASSO_API_KEY",
  transcriptionSdkProvider: undefined,
  transcriptionApiKeyEnv: "LASSO_TRANSCRIPTION_API_KEY",
  transcriptionModel: undefined,
  transcriptionBaseURL: undefined,
  gateway: undefined,
  pricingPerModel: {},
  contextWindowPerModel: {},
  keymaps: {
    edit: {
      name: "g",
      ctrl: true,
    },
  },
  skillGlobs: { include: [], exclude: [] },
  slashCommandGlobs: { include: [], exclude: [] },
  contextFileGlobs: { include: [], exclude: [] },
  subagentModels: [],
  loadingStateFrameDuration: 80,
  loadingStateFrames: ["|", "/", "-", "\\"],
  promptPrefix: "> ",
  suppressConfigWarnings: false,
  asciiOnly: false,
  suppressStartupDurations: false,
  suppressToolEditDiffs: false,
  editOnType: false,
  editorPaneHeight: null,
  dingOnIdle: false,
  dingCommand: null,
  dingDelay: 3000,
  messageQueueDelimiter: "..",
  reasoning: "provider-default",
  mcps: {},
  spendTracking: undefined,
};

export const ModelSummarySchema = z.strictObject({
  compacted: z.string(),
  compactedAt: z.number(),
  tokens: z.number(),
});

export type ModelSummary = z.infer<typeof ModelSummarySchema>;

export const ModelMessageSchema = z.looseObject({
  role: z.string(),
  content: z.any(),
});

export type ModelMessage = z.infer<typeof ModelMessageSchema>;

export interface ToolEditDiff {
  fileName: string;
  diffStdout: string;
}

export const TranscriptEntrySchema = z.strictObject({
  timestamp: z.number(),
  role: z.enum(["user", "assistant"]),
  message: z.string(),
});

export type TranscriptEntry = z.infer<typeof TranscriptEntrySchema>;

export const interruptContent = "[Interrupted before a response was generated]";
