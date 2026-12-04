import {
  MOCK_APP_FILES,
  MOCK_APP_INTRO,
  MOCK_APP_JS_RUNTIME_ERROR,
  MOCK_APP_JS_SYNTAX_ERROR,
  MOCK_APP_SUMMARY,
  MOCK_REPAIR_SUMMARY,
} from "@/lib/llm/mock-app";
import type {
  Llm,
  LlmCall,
  LlmObjectCall,
  LlmObjectResult,
  LlmStreamPart,
  LlmUsage,
} from "@/lib/llm/types";

/**
 * Local stand-in for the models (`MOCK_LLM=1`, SPEC §11). Mike returns a fixed
 * decision and Alex streams a fixed ledger app in small, delayed chunks.
 * Keywords in the user's message select a scenario.
 */

export const MOCK_KEYWORDS = {
  /** Mike treats the message as a question. */
  question: "[mock:question]",
  /** Alex's first output has a syntax error; the repair fixes it. */
  syntaxError: "[mock:syntax-error]",
  /** The generated app throws when it starts. */
  runtimeError: "[mock:runtime-error]",
} as const;

export const MOCK_MODELS = { mike: "mock/mike", alex: "mock/alex" } as const;

export type MockLlmOptions = {
  /** Range of the pause between chunks, in ms; null streams without pauses. */
  chunkDelayMs?: readonly [number, number] | null;
  /** Pause before Mike answers, in ms. */
  planDelayMs?: number;
  /** Characters per chunk. */
  chunkSize?: number;
};

const DEFAULTS = { chunkDelayMs: [20, 50] as const, planDelayMs: 600, chunkSize: 40 };

const MIKE_CREATE = {
  intent: "create",
  reply: "收到，我来安排：先做一个能记录收支、查看本月概览的记账本，交给 Alex 实现。",
  brief:
    "实现一个单页记账本：用表单记录收入或支出（金额、分类、日期、备注），按时间倒序列出账目并支持删除；顶部显示本月收入、支出和结余，下方按分类汇总本月支出。数据存在 localStorage，首次打开写入几条示例数据。",
  title: "记账本",
  icon: "💰",
  requirements: [
    "可以记录一笔收入或支出，包含金额、分类、日期和备注",
    "按时间倒序查看全部账目，可以删除某一笔",
    "顶部显示本月收入、支出和结余",
    "按分类汇总本月支出，并用条形显示占比",
    "数据保存在本地，刷新页面后不会丢失",
  ],
  files: [
    { path: "index.html", purpose: "页面结构：概览、记账表单、分类汇总、账目列表" },
    { path: "styles.css", purpose: "表单控件和条形图的补充样式" },
    { path: "js/store.js", purpose: "账目数据的读取、保存和示例数据" },
    { path: "js/app.js", purpose: "渲染界面并处理表单和删除操作" },
  ],
  targetFiles: null,
};

const MIKE_QUESTION = {
  intent: "question",
  reply:
    "数据保存在你当前浏览器的本地存储里，平台会按项目自动保存，所以刷新页面或重新打开都还在。它不会上传到服务器，换一个浏览器或设备就看不到了。",
  brief: "",
  title: null,
  icon: null,
  requirements: [],
  files: null,
  targetFiles: null,
};

const estimate = (text: string) => Math.ceil(text.length / 3);

function usageOf(call: LlmCall, output: string): LlmUsage {
  return { tokensIn: estimate(call.system) + estimate(call.prompt), tokensOut: estimate(output) };
}

/** Resolves after `ms`, or rejects with the signal's reason as soon as it aborts. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** The parser drops one newline after the opening tag and one before the closing tag. */
const fileTag = (path: string, content: string) => `<file path="${path}">\n${content}\n</file>\n`;

/** What Alex "writes" for a call, in the protocol of SPEC §7. */
export function mockAlexOutput(call: Pick<LlmCall, "purpose" | "userMessage">): string {
  if (call.purpose === "repair") {
    return `${fileTag("js/app.js", MOCK_APP_FILES["js/app.js"])}<summary>${MOCK_REPAIR_SUMMARY}</summary>\n`;
  }

  let appJs = MOCK_APP_FILES["js/app.js"];
  if (call.userMessage.includes(MOCK_KEYWORDS.syntaxError)) appJs = MOCK_APP_JS_SYNTAX_ERROR;
  else if (call.userMessage.includes(MOCK_KEYWORDS.runtimeError)) appJs = MOCK_APP_JS_RUNTIME_ERROR;

  const files = { ...MOCK_APP_FILES, "js/app.js": appJs };
  const body = Object.entries(files)
    .map(([path, content]) => fileTag(path, content))
    .join("");
  return `${MOCK_APP_INTRO}\n${body}<summary>${MOCK_APP_SUMMARY}</summary>\n`;
}

export function createMockLlm(options: MockLlmOptions = {}): Llm {
  const chunkDelayMs = options.chunkDelayMs === undefined ? DEFAULTS.chunkDelayMs : options.chunkDelayMs;
  const planDelayMs = options.planDelayMs ?? DEFAULTS.planDelayMs;
  const chunkSize = options.chunkSize ?? DEFAULTS.chunkSize;

  return {
    async generateObject<T>(call: LlmObjectCall<T>): Promise<LlmObjectResult<T>> {
      call.signal.throwIfAborted();
      if (planDelayMs > 0) await sleep(planDelayMs, call.signal);

      const decision = call.userMessage.includes(MOCK_KEYWORDS.question) ? MIKE_QUESTION : MIKE_CREATE;
      return {
        // Validating here keeps the fixed decisions in step with the schema.
        object: call.schema.parse(decision),
        model: MOCK_MODELS.mike,
        usage: usageOf(call, JSON.stringify(decision)),
      };
    },

    async *streamText(call: LlmCall): AsyncGenerator<LlmStreamPart, void, void> {
      const output = mockAlexOutput(call);
      for (let offset = 0; offset < output.length; offset += chunkSize) {
        call.signal.throwIfAborted();
        if (chunkDelayMs) {
          const [min, max] = chunkDelayMs;
          await sleep(min + Math.random() * (max - min), call.signal);
        }
        yield { type: "text", text: output.slice(offset, offset + chunkSize) };
      }
      call.signal.throwIfAborted();
      yield {
        type: "finish",
        model: MOCK_MODELS.alex,
        usage: usageOf(call, output),
        finishReason: "stop",
      };
    },
  };
}
