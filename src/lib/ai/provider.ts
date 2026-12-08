/**
 * Model-agnostic provider interface. Add another vendor by implementing
 * `AnalysisProvider` and registering it in getProvider().
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AnalysisSchema, type Analysis } from "./schema";
import { SYSTEM_PROMPT } from "./prompt";

export interface ProviderResult {
  status: "completed" | "refused" | "failed";
  output?: Analysis;
  model: string;
  error?: string;
  usage?: Record<string, unknown>;
}

export interface AnalysisProvider {
  name: string;
  model: string;
  analyze(userPrompt: string): Promise<ProviderResult>;
}

export class AnthropicProvider implements AnalysisProvider {
  name = "anthropic";
  private client: Anthropic;
  constructor(apiKey: string, public model: string) {
    this.client = new Anthropic({ apiKey, timeout: 10 * 60 * 1000 });
  }

  async analyze(userPrompt: string): Promise<ProviderResult> {
    try {
      const res = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "medium", format: betaZodOutputFormat(AnalysisSchema) },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userPrompt }],
      });
      const usage = res.usage as unknown as Record<string, unknown>;
      if (res.stop_reason === "refusal") return { status: "refused", model: res.model, error: "Model declined to analyze this document", usage };
      if (res.stop_reason === "max_tokens") return { status: "failed", model: res.model, error: "Output truncated (max_tokens)", usage };
      const parsed = AnalysisSchema.safeParse(res.parsed_output);
      if (!parsed.success) return { status: "failed", model: res.model, error: `Schema validation failed: ${parsed.error.issues[0]?.path.join(".")} ${parsed.error.issues[0]?.message}`, usage };
      return { status: "completed", output: parsed.data, model: res.model, usage };
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) return { status: "failed", model: this.model, error: "Rate limited by AI provider" };
      if (e instanceof Anthropic.AuthenticationError) return { status: "failed", model: this.model, error: "AI provider authentication failed — check ANTHROPIC_API_KEY" };
      if (e instanceof Anthropic.APIError) return { status: "failed", model: this.model, error: `AI provider error ${e.status ?? ""}: ${e.message}`.slice(0, 400) };
      return { status: "failed", model: this.model, error: (e as Error).message.slice(0, 400) };
    }
  }
}

let override: AnalysisProvider | null = null;
/** Test hook: inject a deterministic provider. */
export function setProviderForTesting(p: AnalysisProvider | null) { override = p; }

export function getProvider(): AnalysisProvider | null {
  if (override) return override;
  const provider = process.env.AI_PROVIDER ?? "anthropic";
  if (provider === "anthropic" && process.env.ANTHROPIC_API_KEY) {
    return new AnthropicProvider(process.env.ANTHROPIC_API_KEY, process.env.AI_MODEL ?? "claude-opus-5-5");
  }
  return null;
}
