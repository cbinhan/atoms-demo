import { z } from "zod";

import { addUsage, StructuredOutputError, ZERO_USAGE, type LlmUsage } from "@/lib/llm/types";

/**
 * Structured output with a fallback (SPEC §5.2): first the SDK's object
 * generation; if the model cannot do that, ask for JSON as plain text,
 * validate it with zod, and retry once with the validation error.
 *
 * The two ways of calling the model are passed in, which keeps this module
 * independent of the SDK and easy to test.
 */

export type StructuredRequest<T> = {
  schema: z.ZodType<T>;
  /** Parses the text fallback; defaults to `schema`. */
  lenientSchema?: z.ZodType<T>;
  system: string;
  prompt: string;
  signal: AbortSignal;
  /** Object generation; throws `StructuredOutputError` when it is not usable. */
  native: () => Promise<{ object: T; usage: LlmUsage }>;
  /** Plain text generation. */
  text: (request: { system: string; prompt: string }) => Promise<{ text: string; usage: LlmUsage }>;
};

export type StructuredResult<T> = {
  object: T;
  usage: LlmUsage;
  mode: "native" | "json";
};

const MAX_ECHOED_OUTPUT_CHARS = 2000;

/** Pulls the JSON value out of a reply that may be fenced or have prose around it. */
export function extractJson(text: string): unknown {
  let body = text.trim();
  const fenced = /^```[a-zA-Z]*\n([\s\S]*?)\n?```$/.exec(body);
  if (fenced) body = fenced[1].trim();
  if (!body.startsWith("{") && !body.startsWith("[")) {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start !== -1 && end > start) body = body.slice(start, end + 1);
  }
  return JSON.parse(body);
}

function describeProblem(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.join(".") || "(根对象)"}：${issue.message}`)
      .join("；");
  }
  return error instanceof Error ? `不是合法的 JSON（${error.message}）` : "不是合法的 JSON";
}

function jsonInstructions(schema: z.ZodType): string {
  return [
    "# 输出要求",
    "只输出一个 JSON 对象：不要用 ``` 包裹，不要写任何解释。所有字段都必须出现，没有内容的字段填 null 或空数组。",
    "它必须符合这个 JSON Schema：",
    JSON.stringify(z.toJSONSchema(schema)),
  ].join("\n");
}

export async function generateStructured<T>(request: StructuredRequest<T>): Promise<StructuredResult<T>> {
  let usage = ZERO_USAGE;

  try {
    const result = await request.native();
    return { object: result.object, usage: result.usage, mode: "native" };
  } catch (error) {
    // A cancelled or failed call must not turn into more calls.
    if (request.signal.aborted || !(error instanceof StructuredOutputError)) throw error;
    usage = addUsage(usage, error.usage);
  }

  const parser = request.lenientSchema ?? request.schema;
  const system = `${request.system}\n\n${jsonInstructions(request.schema)}`;
  let prompt = request.prompt;
  let problem = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    request.signal.throwIfAborted();
    const reply = await request.text({ system, prompt });
    usage = addUsage(usage, reply.usage);

    try {
      const object = parser.parse(extractJson(reply.text));
      return { object, usage, mode: "json" };
    } catch (error) {
      problem = describeProblem(error);
      prompt = [
        request.prompt,
        "## 上一次的输出不合格",
        `你上一次输出的是：\n${reply.text.slice(0, MAX_ECHOED_OUTPUT_CHARS)}`,
        `问题：${problem}`,
        "请重新输出完整的 JSON 对象。",
      ].join("\n\n");
    }
  }

  throw new StructuredOutputError("模型没有按要求的格式输出，请重试。", {
    usage,
    cause: new Error(problem),
  });
}
