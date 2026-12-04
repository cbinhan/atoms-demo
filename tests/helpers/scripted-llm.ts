import type { MikeOutput } from "@/lib/agents/schemas";
import type {
  Llm,
  LlmCall,
  LlmFinishReason,
  LlmObjectCall,
  LlmObjectResult,
  LlmStreamPart,
  LlmUsage,
} from "@/lib/llm/types";

/**
 * An `Llm` that replays a script, for scenarios the fixed mock cannot
 * produce: broken output, errors in the middle of a stream, odd decisions.
 */

export type ScriptedReply = {
  /** What Alex "writes", in the protocol of SPEC §7. */
  text: string;
  finishReason?: LlmFinishReason;
  /** Thrown after the text has been streamed, instead of finishing. */
  fail?: unknown;
  chunkSize?: number;
  /**
   * Awaited after the first chunk without looking at the abort signal: a
   * model call that is slow to notice that it was cancelled.
   */
  hold?: Promise<void>;
};

export type Script = {
  /** Mike's output, merged over a plain `create` decision; or an error to throw. */
  mike?: Partial<MikeOutput> | Error;
  /** Awaited before Mike answers, without looking at the abort signal. */
  mikeHold?: Promise<void>;
  /** One entry per Alex call, in order. */
  alex?: ScriptedReply[];
};

export const MIKE_USAGE: LlmUsage = { tokensIn: 100, tokensOut: 20 };
export const ALEX_USAGE: LlmUsage = { tokensIn: 1000, tokensOut: 500 };

const DEFAULT_MIKE: MikeOutput = {
  intent: "create",
  reply: "好的，我来安排。",
  brief: "做一个最简单的页面。",
  title: "测试应用",
  icon: "🧪",
  requirements: ["显示一行文字"],
  files: [
    { path: "index.html", purpose: "页面" },
    { path: "js/app.js", purpose: "逻辑" },
  ],
  targetFiles: null,
};

export type ScriptedLlm = Llm & { calls: LlmCall[] };

export function scriptedLlm(script: Script = {}): ScriptedLlm {
  const calls: LlmCall[] = [];
  const replies = [...(script.alex ?? [])];

  return {
    calls,

    async generateObject<T>(call: LlmObjectCall<T>): Promise<LlmObjectResult<T>> {
      calls.push(call);
      call.signal.throwIfAborted();
      if (script.mikeHold) {
        await script.mikeHold;
        call.signal.throwIfAborted();
      }
      if (script.mike instanceof Error) throw script.mike;
      return {
        object: call.schema.parse({ ...DEFAULT_MIKE, ...script.mike }),
        model: "test/mike",
        usage: MIKE_USAGE,
      };
    },

    async *streamText(call: LlmCall): AsyncGenerator<LlmStreamPart, void, void> {
      calls.push(call);
      const reply = replies.shift();
      if (!reply) throw new Error("scripted LLM: no reply left for Alex");

      const size = reply.chunkSize ?? 24;
      for (let offset = 0; offset < reply.text.length; offset += size) {
        call.signal.throwIfAborted();
        // Yield to the event loop, as a real stream would between chunks.
        await Promise.resolve();
        yield { type: "text", text: reply.text.slice(offset, offset + size) };
        if (offset === 0 && reply.hold) await reply.hold;
      }
      call.signal.throwIfAborted();
      if (reply.fail !== undefined) throw reply.fail;
      yield {
        type: "finish",
        model: "test/alex",
        usage: ALEX_USAGE,
        finishReason: reply.finishReason ?? "stop",
      };
    },
  };
}

/** Builds a reply in Alex's protocol from a file map. */
export function alexReply(
  files: Record<string, string>,
  options: { intro?: string; summary?: string | null } = {},
): string {
  const parts: string[] = [];
  if (options.intro) parts.push(options.intro);
  for (const [path, content] of Object.entries(files)) {
    parts.push(`<file path="${path}">\n${content}\n</file>`);
  }
  if (options.summary !== null) parts.push(`<summary>${options.summary ?? "写好了。"}</summary>`);
  return parts.join("\n");
}
