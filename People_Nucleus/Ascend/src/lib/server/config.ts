import "server-only";

/* ==================================================================== *
 * Typed configuration, read once at module load.
 *
 * Everything the server needs comes through here rather than through
 * scattered `process.env` reads, so a missing value fails at startup with
 * the variable's name instead of at 3am as `undefined is not a string`.
 * ==================================================================== */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is not set. Copy .env.example to .env.local and fill it in.`,
    );
  }
  return value;
}

function optional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, got "${raw}"`);
  return n;
}

/**
 * Bedrock runs on OUR AWS account for every tenant — these are the vendor's
 * credentials, never a client's. Per-tenant content-library keys live
 * encrypted in `content_source`, not here.
 *
 * The credential pair is deliberately optional: in production the AWS
 * credential chain resolves an IAM role, and setting the env vars would
 * override it with a long-lived secret.
 */
export const aws = {
  region: optional("AWS_REGION", "us-east-1"),
  /** Undefined means "use the ambient credential chain" — the production path. */
  credentials:
    process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
      ? {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
          sessionToken: process.env.AWS_SESSION_TOKEN,
        }
      : undefined,
} as const;

export const bedrock = {
  /**
   * Which Bedrock endpoint to use. `invoke` is bedrock-runtime InvokeModel
   * and works in every Bedrock region; `mantle` is the newer Messages-API
   * endpoint, which is not served everywhere. See lib/server/bedrock.ts.
   */
  api: optional("BEDROCK_API", "invoke") === "mantle" ? ("mantle" as const) : ("invoke" as const),
  /**
   * Either a foundation model id (`anthropic.claude-opus-5`) or — usually —
   * a cross-region inference profile (`au.anthropic.claude-opus-5`,
   * `global.anthropic.…`). Newer models are frequently reachable ONLY
   * through a profile even though the plain model id is listed by
   * ListFoundationModels, so a bare id can 404 on an account that clearly
   * has access. The bare first-party id (`claude-opus-5`, no vendor
   * segment) is never right on Bedrock.
   */
  modelId: optional("BEDROCK_MODEL_ID", "global.anthropic.claude-opus-5"),
  embedModelId: optional("BEDROCK_EMBED_MODEL_ID", "amazon.titan-embed-text-v2:0"),
  embedDimensions: int("BEDROCK_EMBED_DIMENSIONS", 1024),
} as const;

/**
 * The AI provider. Four are supported:
 *
 *   · `bedrock`     — Claude on Amazon Bedrock (the original path).
 *   · `anthropic`   — Claude through Anthropic's API, with ANTHROPIC_API_KEY.
 *   · `openai`      — OpenAI directly (gpt-5 etc.), OpenAI-compatible API.
 *   · `openrouter`  — Claude (or any model) via OpenRouter, also OpenAI-compatible.
 *
 * Selection is implicit by which key is present — OpenAI wins over OpenRouter
 * wins over Anthropic wins over Bedrock — and AI_PROVIDER forces it. openai and openrouter share
 * one adapter (see compatProfile); they differ only in base URL, auth, the
 * token-limit field name, and how reasoning effort is expressed.
 */
export const ai = {
  provider: (process.env.AI_PROVIDER ??
    (process.env.OPENAI_API_KEY
      ? "openai"
      : process.env.OPENROUTER_API_KEY
        ? "openrouter"
        : process.env.ANTHROPIC_API_KEY
          ? "anthropic"
          : "bedrock")) as "anthropic" | "openai" | "openrouter" | "bedrock",
  /**
   * Claude through Anthropic's own API rather than Bedrock: same model
   * family, same request shape, an API key instead of AWS credentials.
   */
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY ?? "",
    model: optional("ANTHROPIC_MODEL", "claude-opus-5-5"),
    /**
     * The low-cost model for high-volume work: cold-start clustering, profile
     * pre-fill, tag and request suggestions. Everything a person reviews
     * before it counts, so a cheaper model is the right trade.
     */
    lightModel: optional("ANTHROPIC_LIGHT_MODEL", "claude-haiku-5-5"),
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY ?? "",
    /** Any model your account can access. Change OPENAI_MODEL to switch. */
    model: optional("OPENAI_MODEL", "gpt-5"),
    baseUrl: optional("OPENAI_BASE_URL", "https://api.openai.com/v1"),
    /**
     * Empty by default: no reasoning_effort is sent, which is safe for both
     * reasoning models (they default to medium) and non-reasoning ones (which
     * reject the field). Set OPENAI_REASONING_EFFORT=low|medium|high to send it.
     */
    reasoning: process.env.OPENAI_REASONING_EFFORT ?? "",
  },
  openrouter: {
    apiKey: process.env.OPENROUTER_API_KEY ?? "",
    model: optional("OPENROUTER_MODEL", "anthropic/claude-sonnet-5"),
    baseUrl: optional("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1"),
  },
} as const;

/** True when the selected provider has what it needs to make model calls. */
export function aiConfigured(): boolean {
  if (ai.provider === "anthropic") return Boolean(ai.anthropic.apiKey);
  if (ai.provider === "openai") return Boolean(ai.openai.apiKey);
  if (ai.provider === "openrouter") return Boolean(ai.openrouter.apiKey);
  return bedrockConfigured();
}

export interface CompatProfile {
  apiKey: string;
  model: string;
  baseUrl: string;
  /** OpenAI's newer models require max_completion_tokens; OpenRouter uses max_tokens. */
  tokenParam: "max_tokens" | "max_completion_tokens";
  /** How reasoning effort is expressed, or "none" to omit it entirely. */
  reasoningStyle: "openrouter" | "openai" | "none";
  headers: Record<string, string>;
}

/** The request profile for whichever OpenAI-compatible provider is selected. */
export function compatProfile(): CompatProfile {
  if (ai.provider === "openai") {
    return {
      apiKey: ai.openai.apiKey,
      model: ai.openai.model,
      baseUrl: ai.openai.baseUrl,
      tokenParam: "max_completion_tokens",
      reasoningStyle: ai.openai.reasoning ? "openai" : "none",
      headers: {},
    };
  }
  return {
    apiKey: ai.openrouter.apiKey,
    model: ai.openrouter.model,
    baseUrl: ai.openrouter.baseUrl,
    tokenParam: "max_tokens",
    reasoningStyle: "openrouter",
    headers: { "HTTP-Referer": "https://ascend.jazz.com.pk", "X-Title": "Ascend LXP" },
  };
}

export const db = {
  /**
   * The APPLICATION role — `ascend_app`, which owns nothing and has no
   * BYPASSRLS. Pointing this at the schema owner would let the app turn
   * FORCE ROW LEVEL SECURITY off, which is the whole tenant boundary.
   */
  url: optional(
    "DATABASE_URL",
    "postgresql://ascend_app:ascend_app_dev_password@localhost:5432/ascend",
  ),
  /** The OWNER role, used only by scripts/migrate.mjs. */
  adminUrl: optional("DATABASE_ADMIN_URL", "postgresql://ascend:ascend_dev_password@localhost:5432/ascend"),
  poolMax: int("DATABASE_POOL_MAX", 10),
} as const;

export const redis = {
  url: optional("REDIS_URL", "redis://localhost:6379"),
} as const;

export const storage = {
  endpoint: optional("S3_ENDPOINT", "http://localhost:9000"),
  region: optional("S3_REGION", "us-east-1"),
  accessKeyId: optional("S3_ACCESS_KEY_ID", "ascend_minio"),
  secretAccessKey: optional("S3_SECRET_ACCESS_KEY", "ascend_minio_dev_password"),
  bucket: optional("S3_BUCKET", "ascend"),
  /** MinIO needs path-style addressing; real S3 does not. */
  forcePathStyle: optional("S3_FORCE_PATH_STYLE", "true") === "true",
} as const;

export const secrets = {
  auth: () => required("AUTH_SECRET"),
  /** Envelope key for per-tenant connector credentials. */
  data: () => required("SECRETS_KEY"),
} as const;

/** True once AWS credentials resolve — either explicit or via an IAM role. */
export function bedrockConfigured(): boolean {
  return Boolean(aws.credentials || process.env.AWS_ROLE_ARN || process.env.AWS_PROFILE);
}

/**
 * Called at startup. Reports every problem at once rather than making the
 * operator rediscover them one restart at a time.
 */
export function validateConfig(): { ok: boolean; problems: string[] } {
  const problems: string[] = [];

  // The Bedrock model-id and credential rules only apply when Bedrock is the
  // selected provider. On OpenRouter, the only requirement is the key.
  if (ai.provider === "bedrock") {
    // Accepts a foundation model id (anthropic.…) or a cross-region inference
    // profile (au.anthropic.…, global.anthropic.…, apac.anthropic.…). Rejects
    // the bare first-party id, which is the mistake that actually happens.
    if (!/^([a-z0-9-]+\.)?anthropic\./.test(bedrock.modelId)) {
      problems.push(
        `BEDROCK_MODEL_ID "${bedrock.modelId}" is not a Bedrock model id. Use the ` +
          `foundation model ("anthropic.claude-opus-5") or, more often, an inference ` +
          `profile for your region ("au.anthropic.claude-opus-5", "global.anthropic.claude-opus-5"). ` +
          `The bare first-party id is not valid on Bedrock.`,
      );
    }
    if (!bedrockConfigured()) {
      problems.push(
        "No AWS credentials resolved. Set AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY for " +
          "local development, or attach an IAM role in production.",
      );
    }
  }
  if (ai.provider === "anthropic" && !ai.anthropic.apiKey) {
    problems.push("AI_PROVIDER is anthropic but ANTHROPIC_API_KEY is not set.");
  }
  if (!process.env.AUTH_SECRET) {
    problems.push("AUTH_SECRET is not set — sessions would be signed with a known key.");
  }
  if (!process.env.SECRETS_KEY) {
    problems.push("SECRETS_KEY is not set — per-tenant connector credentials cannot be sealed.");
  } else if (Buffer.from(process.env.SECRETS_KEY, "base64").length !== 32) {
    problems.push(
      "SECRETS_KEY must be 32 bytes, base64-encoded. Generate one with: " +
        `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`,
    );
  }
  if (db.url === db.adminUrl) {
    problems.push(
      "DATABASE_URL and DATABASE_ADMIN_URL point at the same role. The app must " +
        "connect as ascend_app; a table owner can disable FORCE ROW LEVEL SECURITY " +
        "and with it the tenant boundary.",
    );
  }
  return { ok: problems.length === 0, problems };
}
