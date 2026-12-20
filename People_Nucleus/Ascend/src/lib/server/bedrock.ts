import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { AnthropicBedrock, AnthropicBedrockMantle } from "@anthropic-ai/bedrock-sdk";
import type {
  ContentBlockParam,
  Message,
  MessageParam,
  TextBlock,
  Tool,
  ToolResultBlockParam,
  ToolUseBlock,
} from "@anthropic-ai/sdk/resources/messages";
import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";
import { ai, aws, bedrock, compatProfile } from "./config";

/* ==================================================================== *
 * Claude on Amazon Bedrock.
 *
 * Three clients are in play, and picking the wrong one fails in ways that
 * do not look like configuration problems.
 *
 *   · `AnthropicBedrock` — the bedrock-runtime InvokeModel path. Available
 *     in every region Bedrock serves. This is the default here.
 *
 *   · `AnthropicBedrockMantle` — a newer endpoint
 *     (bedrock-mantle.{region}.api.aws) that speaks the Messages API
 *     directly. Nicer, but NOT served in every region: in ap-southeast-2 it
 *     returns `404 the model … does not exist` for every model id,
 *     including ids the account can demonstrably invoke. That error reads
 *     like a bad model name, so it sends you hunting in the wrong place.
 *     Opt in with BEDROCK_API=mantle where the region supports it.
 *
 *   · Titan embeddings are an Amazon model, not an Anthropic one, so they
 *     go through the AWS SDK's InvokeModel directly — no Anthropic client.
 *
 * The two Anthropic clients also spell their credential options
 * differently: Mantle takes `awsSecretAccessKey`, InvokeModel takes
 * `awsSecretKey`. Passing the wrong one does not throw — the SDK warns and
 * silently falls back to the ambient credential chain, which works on a
 * developer's machine and fails on a server that has no ambient chain.
 *
 * Credentials are the vendor's, resolved from the ambient chain in
 * production. Per-tenant attribution happens in llm_call_log, not by
 * swapping credentials per client.
 * ==================================================================== */

type ClaudeClient = AnthropicBedrock | AnthropicBedrockMantle;

let claude: ClaudeClient | null = null;

export function claudeClient(): ClaudeClient {
  if (!claude) {
    // Omitted entirely when undefined, so the SDK falls through to the
    // standard credential chain (IAM role, profile, instance metadata).
    if (bedrock.api === "mantle") {
      claude = new AnthropicBedrockMantle({
        awsRegion: aws.region,
        ...(aws.credentials
          ? {
              awsAccessKey: aws.credentials.accessKeyId,
              awsSecretAccessKey: aws.credentials.secretAccessKey,
              awsSessionToken: aws.credentials.sessionToken,
            }
          : {}),
      });
    } else {
      // Written as two whole objects rather than a spread: this client's
      // options are a union that requires both keys or neither, and a
      // spread of optionals satisfies neither branch.
      claude = aws.credentials
        ? new AnthropicBedrock({
            awsRegion: aws.region,
            awsAccessKey: aws.credentials.accessKeyId,
            awsSecretKey: aws.credentials.secretAccessKey,
            awsSessionToken: aws.credentials.sessionToken,
          })
        : new AnthropicBedrock({ awsRegion: aws.region });
    }
  }
  return claude;
}

/* -------------------- Claude through Anthropic's API -------------------- */

/**
 * With AI_PROVIDER=anthropic the same calls go to Anthropic's API with an
 * API key instead of AWS credentials. The request shape is the same Messages
 * API, so everything below is shared; only the client, the model id and the
 * structured-output strategy differ (see `structured`).
 */
let firstParty: Anthropic | null = null;

function anthropicClient(): Anthropic {
  if (!firstParty) firstParty = new Anthropic({ apiKey: ai.anthropic.apiKey });
  return firstParty;
}

/** Bedrock and the Anthropic API both run the Claude path in this module. */
const onClaude = () => ai.provider === "bedrock" || ai.provider === "anthropic";

/** The model id for whichever Claude endpoint is selected. */
const claudeModel = () => (ai.provider === "anthropic" ? ai.anthropic.model : bedrock.modelId);

/**
 * Structured outputs accept a subset of JSON Schema: no numeric or string
 * length limits, no array sizes beyond 0/1, and every object closed. Our
 * schemas use those limits as guidance for the model, and every result is
 * validated after it comes back, so they are stripped here rather than
 * loosened at the source — the tool-based Bedrock path still sends them.
 */
function forStructuredOutputs(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(forStructuredOutputs);
  if (!schema || typeof schema !== "object") return schema;
  const DROP = new Set(["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "pattern", "uniqueItems"]);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (DROP.has(key)) continue;
    if ((key === "minItems" || key === "maxItems") && typeof value === "number" && value > 1) continue;
    if (key === "minItems" && value === 1) {
      out[key] = value;
      continue;
    }
    if (key === "maxItems") continue;
    out[key] = key === "properties"
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, forStructuredOutputs(v)]))
      : forStructuredOutputs(value);
  }
  if (out.type === "object") out.additionalProperties = false;
  return out;
}

let runtime: BedrockRuntimeClient | null = null;

function runtimeClient(): BedrockRuntimeClient {
  if (!runtime) {
    runtime = new BedrockRuntimeClient({
      region: aws.region,
      ...(aws.credentials ? { credentials: aws.credentials } : {}),
    });
  }
  return runtime;
}

/* ------------------------------ Errors ------------------------------ */

/**
 * The model declined, rather than failing. Distinguished from a transport
 * error because the two call for different words to the user: a refusal is
 * "I can't answer that", an outage is "try again shortly". Collapsing them
 * into one message makes the product look broken when it is working.
 */
export class RefusalError extends Error {
  constructor(purpose: string) {
    super(`Bedrock declined the request (${purpose}).`);
    this.name = "RefusalError";
  }
}

/**
 * Short, user-showable description of why a call failed.
 *
 * The provider errors that actually happen — no credit, throttled, no model
 * access — arrive as a JSON blob inside a message string. Left raw they read
 * as "the product is broken" when the fix is a billing page or a wait, so
 * the common ones are named.
 */
export function describeError(error: unknown): string {
  if (error instanceof RefusalError) return "the request was declined";

  const status = (error as { status?: number }).status;
  const raw = error instanceof Error ? error.message : String(error);

  // The provider's own message, dug out of whatever wraps it.
  let detail = raw;
  const json = raw.match(/\{[\s\S]*\}/);
  if (json) {
    try {
      const parsed = JSON.parse(json[0]) as { error?: { message?: string } };
      if (parsed.error?.message) detail = parsed.error.message;
    } catch {
      /* leave it as it was */
    }
  }

  if (/credit balance is too low/i.test(detail)) {
    return "the Anthropic account has no credit — add credits, or switch discovery to a search provider";
  }
  if (/rate limit|too many requests/i.test(detail) || status === 429) {
    return "the provider is rate-limiting right now — try again shortly";
  }
  if (/invalid x-api-key|authentication/i.test(detail) || status === 401) {
    return "the API key was rejected";
  }
  if (/access denied|not authorized|AccessDenied/i.test(detail) || status === 403) {
    return "access was denied — check model access is enabled for this account and region";
  }

  const first = detail.split("\n")[0].slice(0, 200);
  return status ? `${status} ${first}` : first;
}

/* ------------------------------ Usage ------------------------------ */

export interface CallUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  toolCalls: number;
  latencyMs: number;
}

/** Where a call's cost is charged. Every entry point takes one. */
export interface CallContext {
  tenantId: string;
  userId?: string;
  /** Free-text label — "assessment.generate", "plan.assemble", … */
  purpose: string;
}

/**
 * Records a call for per-tenant cost attribution. Injected rather than
 * imported so this module does not depend on the database layer and can be
 * exercised in isolation.
 */
export type UsageRecorder = (
  ctx: CallContext,
  usage: CallUsage,
  outcome: { ok: boolean; error?: string },
) => Promise<void>;

let recordUsage: UsageRecorder = async () => {};

export function setUsageRecorder(fn: UsageRecorder) {
  recordUsage = fn;
}

/* ------------------------------ Retries ----------------------------- */

/**
 * Bedrock throttles per-account, and this platform's account is shared by
 * every tenant — so one client's crawler backfill is exactly the thing that
 * will 429 another client's diagnostic. Retrying with jitter is not
 * belt-and-braces here, it is the normal path under load.
 *
 * Full jitter rather than fixed backoff: without it, a throttled batch
 * retries in lockstep and re-throttles itself.
 */
async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 4): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const status = (error as { status?: number }).status;
      const name = (error as { name?: string }).name ?? "";
      const retryable =
        status === 429 ||
        status === 408 ||
        (status !== undefined && status >= 500) ||
        name === "ThrottlingException" ||
        name === "ServiceUnavailableException" ||
        name === "ModelTimeoutException";

      // A 400 means the request itself is wrong — retrying just burns
      // latency and hides the real error behind an attempt count.
      if (!retryable || attempt === attempts - 1) throw error;

      const ceiling = Math.min(30_000, 500 * 2 ** attempt);
      await new Promise((resolve) => setTimeout(resolve, Math.random() * ceiling));
      console.warn(`[bedrock] ${label} retry ${attempt + 1}/${attempts - 1} after ${name || status}`);
    }
  }

  throw lastError;
}

/* ---------------------------- Embeddings ---------------------------- */

/**
 * Titan embeddings, invoked directly through the AWS SDK. Vectors are
 * generated and stored by us — there is no managed vector service in this
 * architecture, just pgvector.
 */
export async function embed(text: string, ctx: CallContext): Promise<number[]> {
  const started = Date.now();
  const command = new InvokeModelCommand({
    modelId: bedrock.embedModelId,
    contentType: "application/json",
    accept: "application/json",
    body: JSON.stringify({
      inputText: text,
      dimensions: bedrock.embedDimensions,
      normalize: true,
    }),
  });

  try {
    const response = await withRetry("embed", () => runtimeClient().send(command));
    const parsed = JSON.parse(new TextDecoder().decode(response.body)) as {
      embedding: number[];
      inputTextTokenCount?: number;
    };

    if (parsed.embedding?.length !== bedrock.embedDimensions) {
      // Caught here rather than at INSERT, where pgvector's error names a
      // column instead of the setting that is actually wrong.
      throw new Error(
        `Embedding is ${parsed.embedding?.length} dimensions but the schema ` +
          `expects ${bedrock.embedDimensions}. BEDROCK_EMBED_DIMENSIONS and the ` +
          `vector(N) column in 001_core.sql must agree.`,
      );
    }

    await recordUsage(
      { ...ctx, purpose: `${ctx.purpose}.embed` },
      {
        inputTokens: parsed.inputTextTokenCount ?? 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        toolCalls: 0,
        latencyMs: Date.now() - started,
      },
      { ok: true },
    );

    return parsed.embedding;
  } catch (error) {
    await recordUsage(
      { ...ctx, purpose: `${ctx.purpose}.embed` },
      {
        inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
        cacheWriteTokens: 0, toolCalls: 0, latencyMs: Date.now() - started,
      },
      { ok: false, error: error instanceof Error ? error.message : String(error) },
    );
    throw error;
  }
}

/* ----------------------------- Streaming ---------------------------- */

/**
 * Every Claude call in this file streams, then waits for the final message.
 *
 * Not for progressive rendering — nothing here renders progressively. It is
 * to survive the request timeout. A multi-week plan at 32k max_tokens with
 * adaptive thinking runs well past the SDK's non-streaming HTTP deadline,
 * and the failure is a socket timeout after two minutes of successful
 * generation, which is both slow and invisible.
 */
type CreateParams = Parameters<ClaudeClient["messages"]["stream"]>[0];

async function send(label: string, params: CreateParams) {
  return withRetry(label, async () => {
    // The light model has no server-side fallback; it is called plainly.
    if (ai.provider === "anthropic" && params.model === ai.anthropic.lightModel) {
      return (await anthropicClient().messages.stream(params as never).finalMessage()) as unknown as Message;
    }
    if (ai.provider === "anthropic") {
      // Server-side fallback: if the model declines on a safety classifier,
      // the API re-runs the request on a fallback model inside the same call
      // instead of returning an empty refusal.
      const stream = anthropicClient().beta.messages.stream({
        ...(params as Anthropic.Beta.MessageCreateParamsStreaming),
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      return (await stream.finalMessage()) as unknown as Message;
    }
    const stream = claudeClient().messages.stream(params);
    return stream.finalMessage();
  });
}

/** Accumulates one response's usage into a running total. */
function addUsage(usage: CallUsage, response: { usage?: Message["usage"] }) {
  usage.inputTokens += response.usage?.input_tokens ?? 0;
  usage.outputTokens += response.usage?.output_tokens ?? 0;
  usage.cacheReadTokens += response.usage?.cache_read_input_tokens ?? 0;
  usage.cacheWriteTokens += response.usage?.cache_creation_input_tokens ?? 0;
}

const emptyUsage = (): CallUsage => ({
  inputTokens: 0, outputTokens: 0, cacheReadTokens: 0,
  cacheWriteTokens: 0, toolCalls: 0, latencyMs: 0,
});

const textOf = (response: Message) =>
  response.content
    .filter((block): block is TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");

/* ==================================================================== *
 * The OpenAI-compatible path — OpenAI and OpenRouter both.
 *
 * When ai.provider is not "bedrock", complete/structured/runAgent delegate
 * here. Both providers speak the OpenAI Chat Completions shape; compatProfile()
 * supplies the two or three things that differ — base URL, auth, the
 * token-limit field name (max_tokens vs max_completion_tokens), and how
 * reasoning effort is expressed.
 *
 * Structured output is a FORCED function call — the OpenAI equivalent of
 * Bedrock's forced tool use. Kept in this file rather than a separate module
 * so it shares the usage recorder, the retry policy and the error types
 * without a circular import.
 * ==================================================================== */

/** Token-limit field, named for whichever provider is active. */
function tokenLimit(n: number): Record<string, number> {
  return { [compatProfile().tokenParam]: n };
}

/** Reasoning-effort fields, in the active provider's dialect (or none). */
function reasoning(effort: string): Record<string, unknown> {
  const style = compatProfile().reasoningStyle;
  if (style === "openrouter") return { reasoning: { effort: reasoningEffort(effort) } };
  if (style === "openai") return { reasoning_effort: reasoningEffort(effort) };
  return {};
}

type OrMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: OrToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

interface OrToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface OrResponse {
  choices: {
    finish_reason: string | null;
    message: { content: string | null; tool_calls?: OrToolCall[] };
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
  };
  error?: { message?: string; code?: number };
}

/**
 * Repairs a known OpenRouter quirk: when Claude answers a forced function
 * call, it sometimes serialises array- and object-typed properties as JSON
 * *strings* rather than as JSON values — so `options` arrives as "[{...}]"
 * instead of [{...}]. Left alone, the caller's `raw.options.map(...)` throws.
 *
 * This walks the value against its schema and JSON-parses any string sitting
 * where the schema declares an array or object. It is schema-driven rather
 * than a blind deep-parse, so a legitimate string field (a stem, a rationale)
 * is never touched even if it happens to start with a bracket.
 */
function coerceToSchema(value: unknown, schema: Record<string, unknown> | undefined): unknown {
  if (!schema) return value;
  const type = schema.type as string | undefined;

  if ((type === "array" || type === "object") && typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return value; // genuinely a string; leave it
    }
  }
  if (type === "object" && value && typeof value === "object") {
    const props = schema.properties as Record<string, Record<string, unknown>> | undefined;
    if (props) {
      for (const [key, sub] of Object.entries(props)) {
        if (key in (value as Record<string, unknown>)) {
          (value as Record<string, unknown>)[key] = coerceToSchema(
            (value as Record<string, unknown>)[key],
            sub,
          );
        }
      }
    }
  }
  if (type === "array" && Array.isArray(value)) {
    const items = schema.items as Record<string, unknown> | undefined;
    return value.map((el) => coerceToSchema(el, items));
  }
  return value;
}

/** Maps our effort scale onto OpenRouter's reasoning effort. */
const reasoningEffort = (effort: string): "low" | "medium" | "high" =>
  effort === "low" ? "low" : effort === "medium" ? "medium" : "high";

/** finish_reason (OpenAI) → stop_reason (Anthropic), so callers are unchanged. */
function orStopReason(finish: string | null): string | null {
  if (finish === "stop" || finish === "tool_calls") return "end_turn";
  if (finish === "length") return "max_tokens";
  if (finish === "content_filter") return "refusal";
  return finish;
}

function addOrUsage(usage: CallUsage, data: OrResponse) {
  usage.inputTokens += data.usage?.prompt_tokens ?? 0;
  usage.outputTokens += data.usage?.completion_tokens ?? 0;
  usage.cacheReadTokens += data.usage?.prompt_tokens_details?.cached_tokens ?? 0;
  usage.cacheWriteTokens += data.usage?.prompt_tokens_details?.cache_write_tokens ?? 0;
}

/** One chat call to the active OpenAI-compatible provider, with retries. */
async function orChat(label: string, body: Record<string, unknown>): Promise<OrResponse> {
  const profile = compatProfile();
  return withRetry(label, async () => {
    const res = await fetch(`${profile.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${profile.apiKey}`,
        "Content-Type": "application/json",
        ...profile.headers,
      },
      body: JSON.stringify({ model: profile.model, ...body }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      const err = new Error(`OpenRouter ${res.status}: ${text.slice(0, 300)}`) as Error & {
        status?: number;
      };
      err.status = res.status;
      throw err;
    }
    const data = (await res.json()) as OrResponse;
    if (data.error) {
      const err = new Error(`OpenRouter: ${data.error.message ?? "unknown error"}`) as Error & {
        status?: number;
      };
      err.status = data.error.code;
      throw err;
    }
    return data;
  });
}

async function orComplete(options: CompleteOptions, ctx: CallContext): Promise<CompleteResult> {
  const { system, prompt, maxTokens = 4000, effort = "high" } = options;
  const started = Date.now();
  const usage = emptyUsage();
  try {
    const data = await orChat(ctx.purpose, {
      ...tokenLimit(maxTokens),
      ...reasoning(effort),
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ] satisfies OrMessage[],
    });
    addOrUsage(usage, data);
    usage.latencyMs = Date.now() - started;
    await recordUsage(ctx, usage, { ok: true });
    const choice = data.choices[0];
    return {
      text: choice?.message?.content ?? "",
      stopReason: orStopReason(choice?.finish_reason ?? null),
      usage,
    };
  } catch (error) {
    usage.latencyMs = Date.now() - started;
    await recordUsage(ctx, usage, { ok: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

async function orStructured<T>(options: StructuredOptions, ctx: CallContext): Promise<T> {
  const { system, prompt, schema, maxTokens = 16000 } = options;
  const started = Date.now();
  const usage = emptyUsage();
  try {
    // Forced function call. No reasoning here: Anthropic (upstream) rejects
    // reasoning when a tool is forced, exactly as the Bedrock path disables
    // thinking when it pins tool_choice.
    const data = await orChat(ctx.purpose, {
      ...tokenLimit(maxTokens),
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ] satisfies OrMessage[],
      tools: [
        {
          type: "function",
          function: {
            name: EMIT,
            description: "Return the result. Call this exactly once, with the full result.",
            parameters: schema,
          },
        },
      ],
      tool_choice: { type: "function", function: { name: EMIT } },
    });
    addOrUsage(usage, data);
    usage.latencyMs = Date.now() - started;

    const choice = data.choices[0];
    if (choice?.finish_reason === "content_filter") throw new RefusalError(ctx.purpose);
    if (choice?.finish_reason === "length") {
      throw new Error(
        `${ctx.purpose} hit max_tokens (${maxTokens}) mid-object, so the result is ` +
          `truncated. Raise maxTokens or narrow the schema.`,
      );
    }

    const call = choice?.message?.tool_calls?.[0];
    const raw = call ? call.function.arguments : (choice?.message?.content ?? "");
    await recordUsage(ctx, usage, { ok: true });
    return coerceToSchema(JSON.parse(raw), schema as Record<string, unknown>) as T;
  } catch (error) {
    usage.latencyMs = Date.now() - started;
    await recordUsage(ctx, usage, { ok: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

async function orRunAgent(options: AgentRunOptions, ctx: CallContext): Promise<AgentRunResult> {
  const { system, tools = [], maxTokens = 16000, effort = "high", maxIterations = 12 } = options;
  const byName = new Map(tools.map((t) => [t.name, t]));
  const started = Date.now();
  const usage = emptyUsage();
  const toolCalls: AgentRunResult["toolCalls"] = [];
  let stopReason: string | null = null;
  let text = "";

  // opts.messages are Anthropic-shaped {role, content:string} — compatible.
  const messages: OrMessage[] = [
    { role: "system", content: system },
    ...options.messages.map(
      (m) => ({ role: m.role, content: m.content as string }) as OrMessage,
    ),
  ];

  const mappedTools = tools.length
    ? tools.map((t) => ({
        type: "function" as const,
        function: { name: t.name, description: t.description, parameters: t.inputSchema },
      }))
    : undefined;

  try {
    for (let i = 0; i < maxIterations; i++) {
      const data = await orChat(`${ctx.purpose}#${i}`, {
        ...tokenLimit(maxTokens),
        ...reasoning(effort),
        messages,
        ...(mappedTools ? { tools: mappedTools } : {}),
      });
      addOrUsage(usage, data);
      const choice = data.choices[0];
      stopReason = orStopReason(choice?.finish_reason ?? null);
      if (choice?.finish_reason === "content_filter") throw new RefusalError(ctx.purpose);

      if (choice?.message?.content) text += choice.message.content;
      const calls = choice?.message?.tool_calls ?? [];
      if (!calls.length) break;

      messages.push({
        role: "assistant",
        content: choice.message.content,
        tool_calls: calls,
      });

      for (const call of calls) {
        usage.toolCalls += 1;
        const tool = byName.get(call.function.name);
        if (!tool) {
          messages.push({ role: "tool", tool_call_id: call.id, content: `No tool named ${call.function.name}.` });
          continue;
        }
        try {
          const input = JSON.parse(call.function.arguments || "{}") as Record<string, unknown>;
          const output = await tool.run(input, ctx);
          toolCalls.push({ name: call.function.name, input, output });
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(output ?? null) });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          toolCalls.push({ name: call.function.name, input: call.function.arguments, output: { error: message } });
          messages.push({ role: "tool", tool_call_id: call.id, content: message });
        }
      }
    }
    usage.latencyMs = Date.now() - started;
    await recordUsage(ctx, usage, { ok: true });
    return { text, toolCalls, usage, stopReason };
  } catch (error) {
    usage.latencyMs = Date.now() - started;
    await recordUsage(ctx, usage, { ok: false, error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

/* ------------------------- Plain text completion -------------------- */

export interface CompleteOptions {
  system: string;
  prompt: string;
  maxTokens?: number;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface CompleteResult {
  text: string;
  /** "refusal" and "max_tokens" both need handling by the caller. */
  stopReason: string | null;
  usage: CallUsage;
}

/**
 * One call, prose back. For the coach, where the answer is meant to be read
 * by a person rather than parsed.
 *
 * Returns the stop reason rather than throwing on a refusal: the coach falls
 * back to a written answer, and a thrown error would lose the distinction
 * between "declined" and "the network broke".
 */
export async function complete(
  options: CompleteOptions,
  ctx: CallContext,
): Promise<CompleteResult> {
  if (!onClaude()) return orComplete(options, ctx);
  const { system, prompt, maxTokens = 4000, effort = "high" } = options;
  const started = Date.now();
  const usage = emptyUsage();

  try {
    const response = await send(ctx.purpose, {
      model: claudeModel(),
      max_tokens: maxTokens,
      system,
      thinking: { type: "adaptive" },
      output_config: { effort },
      messages: [{ role: "user", content: prompt }],
    });

    addUsage(usage, response);
    usage.latencyMs = Date.now() - started;
    await recordUsage(ctx, usage, { ok: true });

    return { text: textOf(response), stopReason: response.stop_reason ?? null, usage };
  } catch (error) {
    usage.latencyMs = Date.now() - started;
    const message = error instanceof Error ? error.message : String(error);
    await recordUsage(ctx, usage, { ok: false, error: message });
    throw error;
  }
}

/* --------------------------- The agent loop ------------------------- */

/**
 * A tool we implement. Claude decides when to call it; the function body is
 * entirely ours, which is what keeps crawler guardrails, licence rules and
 * tenant scoping enforceable rather than advisory.
 */
export interface AgentTool {
  name: string;
  /** Say WHEN to call it, not only what it does — that drives call rate. */
  description: string;
  inputSchema: Tool["input_schema"];
  run: (input: Record<string, unknown>, ctx: CallContext) => Promise<unknown>;
}

export interface AgentRunOptions {
  system: string;
  messages: MessageParam[];
  tools?: AgentTool[];
  maxTokens?: number;
  /** low | medium | high | xhigh | max. Defaults to high. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Backstop against a tool loop that never converges. */
  maxIterations?: number;
}

export interface AgentRunResult {
  text: string;
  toolCalls: { name: string; input: unknown; output: unknown }[];
  usage: CallUsage;
  stopReason: string | null;
}

/**
 * The self-coded orchestration loop: we own the tool functions and the
 * control flow, Claude decides which tool to call and when. No managed
 * agent service is involved.
 *
 * Deliberately not the SDK's tool runner — the crawler and planner need to
 * inspect and veto individual tool calls against per-tenant guardrails
 * between turns, and owning the loop keeps that a plain `if`.
 */
export async function runAgent(
  options: AgentRunOptions,
  ctx: CallContext,
): Promise<AgentRunResult> {
  if (!onClaude()) return orRunAgent(options, ctx);
  const {
    system,
    tools = [],
    maxTokens = 16000,
    effort = "high",
    maxIterations = 12,
  } = options;

  const byName = new Map(tools.map((t) => [t.name, t]));
  const messages: MessageParam[] = [...options.messages];

  const usage = emptyUsage();
  const toolCalls: AgentRunResult["toolCalls"] = [];
  const started = Date.now();
  let stopReason: string | null = null;
  let text = "";

  try {
    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const response = await send(`${ctx.purpose}#${iteration}`, {
        model: claudeModel(),
        max_tokens: maxTokens,
        system,
        // Adaptive thinking: `budget_tokens` is rejected with a 400 on this
        // model tier. Depth is controlled by effort instead.
        thinking: { type: "adaptive" },
        output_config: { effort },
        ...(tools.length
          ? {
              tools: tools.map(
                (t): Tool => ({
                  name: t.name,
                  description: t.description,
                  input_schema: t.inputSchema,
                }),
              ),
            }
          : {}),
        messages,
      });

      addUsage(usage, response);
      stopReason = response.stop_reason ?? null;

      // Safety classifiers can decline with a 200 and an empty/partial body.
      // Checking stop_reason before reading content keeps that from
      // surfacing as an index error on content[0].
      if (stopReason === "refusal") throw new RefusalError(ctx.purpose);

      for (const block of response.content) {
        if (block.type === "text") text += block.text;
      }

      const requested = response.content.filter(
        (block): block is ToolUseBlock => block.type === "tool_use",
      );

      if (!requested.length) break;

      // Preserve the assistant turn whole — thinking and tool_use blocks are
      // both load-bearing, and dropping either breaks the pairing the next
      // request validates.
      messages.push({
        role: "assistant",
        content: response.content as unknown as ContentBlockParam[],
      });

      // Every tool_result goes back in ONE user message. Splitting them
      // across messages trains the model out of parallel tool calls.
      const results = await Promise.all(
        requested.map(async (call): Promise<ToolResultBlockParam> => {
          const tool = byName.get(call.name);
          usage.toolCalls += 1;
          if (!tool) {
            return {
              type: "tool_result",
              tool_use_id: call.id,
              content: `No tool named ${call.name} is available.`,
              is_error: true,
            };
          }
          try {
            const output = await tool.run(call.input as Record<string, unknown>, ctx);
            toolCalls.push({ name: call.name, input: call.input, output });
            return {
              type: "tool_result",
              tool_use_id: call.id,
              content: JSON.stringify(output ?? null),
            };
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            toolCalls.push({ name: call.name, input: call.input, output: { error: message } });
            // Returned as a result rather than thrown: the model can often
            // recover by trying a different tool, and dropping the result
            // would leave an unanswered tool_use block.
            return {
              type: "tool_result",
              tool_use_id: call.id,
              content: message,
              is_error: true,
            };
          }
        }),
      );

      messages.push({ role: "user", content: results });
    }

    usage.latencyMs = Date.now() - started;
    await recordUsage(ctx, usage, { ok: true });
    return { text, toolCalls, usage, stopReason };
  } catch (error) {
    usage.latencyMs = Date.now() - started;
    const message = error instanceof Error ? error.message : String(error);
    await recordUsage(ctx, usage, { ok: false, error: message });
    throw error;
  }
}

/* -------------------------- Structured output ----------------------- */

export interface StructuredOptions {
  system: string;
  prompt: string;
  /** JSON Schema. Constrains generation — not merely validated afterwards. */
  schema: Record<string, unknown>;
  maxTokens?: number;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /**
   * Run on the low-cost model (Claude Haiku) instead of the default one.
   * For high-volume drafting that a person reviews before it counts.
   */
  light?: boolean;
  /**
   * Whether the model may think before answering. Defaults to true.
   *
   * This is a real quality lever, not a knob. Pinning `tool_choice` to a
   * single tool requires thinking to be OFF, so the strictest way to get
   * structured output is also the least considered one. For a generation
   * with hard constraints — schedule a plan using only these 52 exact
   * resource ids, inside this weekly capacity — that trade is the wrong way
   * round, and the symptom is a plan that fails validation and silently
   * falls back to the rule-based planner.
   *
   * With thinking on, the tool is offered rather than forced. The model
   * still calls it in practice; when it answers in prose instead, the text
   * is parsed as JSON, and only then does a forced retry run.
   *
   * Turn it off for short interactive calls where latency is the point.
   */
  thinking?: boolean;
}

/** Name of the synthetic tool used to shape output on the InvokeModel path. */
const EMIT = "emit_result";

const hasEmitCall = (response: Message) =>
  response.content.some((block) => block.type === "tool_use" && block.name === EMIT);

function parsesAsJson(text: string): boolean {
  if (!text.trim()) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A single call that returns typed JSON. Most of this platform's AI work —
 * building an assessment from a blueprint, scoring per sub-skill, sequencing
 * a plan — is one shot of structured data rather than a conversation, and
 * that shape is worth a dedicated entry point.
 *
 * Two strategies, because the endpoints differ:
 *
 *   · Mantle accepts `output_config.format`, which constrains decoding
 *     directly — the response text is the object.
 *
 *   · InvokeModel rejects that field outright (`400 output_config.format:
 *     Extra inputs are not permitted`). There, the equivalent is a forced
 *     tool call: one tool whose input_schema IS the desired schema, with
 *     tool_choice pinned to it. The model fills the schema instead of
 *     writing prose, and the arguments arrive already parsed.
 *
 * Either way the schema constrains generation rather than merely validating
 * afterwards, so retrying a malformed result would be the wrong instinct: a
 * failure here means truncation, and a retry hits the same ceiling.
 */
export async function structured<T>(
  options: StructuredOptions,
  ctx: CallContext,
): Promise<T> {
  if (!onClaude()) return orStructured<T>(options, ctx);
  const { system, prompt, schema, maxTokens = 16000, thinking = true } = options;
  const effort = options.effort ?? "high";
  // A forced emit tool works on Bedrock's InvokeModel path. Anthropic's API
  // (and Mantle) take structured outputs instead, which also suits models
  // that reject a forced tool_choice.
  const viaTool = ai.provider === "bedrock" && bedrock.api !== "mantle";

  const started = Date.now();
  const usage = emptyUsage();

  const emitTool: Tool = {
    name: EMIT,
    description: "Return the result. Call this exactly once, with the full result.",
    input_schema: schema as Tool["input_schema"],
  };

  // Disabling thinking is only valid at effort ≤ high, so a request for more
  // effort without thinking would 400 on a field it does not name.
  const noThinkEffort = effort === "xhigh" || effort === "max" ? "high" : effort;

  const model = options.light && ai.provider === "anthropic" ? ai.anthropic.lightModel : claudeModel();
  const params = (force: boolean) => ({
    model,
    max_tokens: maxTokens,
    system,
    ...(viaTool
      ? force
        ? {
            thinking: { type: "disabled" as const },
            output_config: { effort: noThinkEffort },
            tools: [emitTool],
            tool_choice: { type: "tool" as const, name: EMIT },
          }
        : {
            thinking: { type: "adaptive" as const },
            output_config: { effort },
            tools: [emitTool],
            tool_choice: { type: "auto" as const },
          }
      : {
          thinking: { type: "adaptive" as const },
          output_config: {
            effort,
            format: { type: "json_schema" as const, schema: forStructuredOutputs(schema) as Record<string, unknown> },
          },
        }),
    messages: [{ role: "user", content: prompt }] as MessageParam[],
  });

  try {
    let response = await send(ctx.purpose, params(viaTool && !thinking));

    // Thinking was on, so the tool was offered rather than forced. If the
    // model answered in prose that does not parse, force it — one extra call
    // beats handing the caller a null it has to guess about.
    if (viaTool && thinking && !hasEmitCall(response) && !parsesAsJson(textOf(response))) {
      addUsage(usage, response);
      console.warn(`[bedrock] ${ctx.purpose}: no ${EMIT} call, retrying with forced tool choice`);
      response = await send(`${ctx.purpose}:forced`, params(true));
    }

    addUsage(usage, response);
    usage.latencyMs = Date.now() - started;

    if (response.stop_reason === "refusal") throw new RefusalError(ctx.purpose);
    if (response.stop_reason === "max_tokens") {
      throw new Error(
        `${ctx.purpose} hit max_tokens (${maxTokens}) mid-object, so the result ` +
          `is truncated. Raise maxTokens or narrow the schema.`,
      );
    }

    // Tool arguments arrive already parsed; text has to be parsed. Either is
    // acceptable, which is what lets thinking stay on above.
    const call = response.content.find(
      (block): block is ToolUseBlock => block.type === "tool_use" && block.name === EMIT,
    );
    const value = call ? call.input : JSON.parse(textOf(response));

    await recordUsage(ctx, usage, { ok: true });
    return value as T;
  } catch (error) {
    usage.latencyMs = Date.now() - started;
    const message = error instanceof Error ? error.message : String(error);
    await recordUsage(ctx, usage, { ok: false, error: message });
    throw error;
  }
}
