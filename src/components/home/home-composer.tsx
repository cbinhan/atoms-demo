"use client";

import { ArrowUpIcon, Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { refreshQuota, useQuota } from "@/hooks/use-quota";
import { storePendingPrompt } from "@/hooks/use-run";
import { MAX_USER_MESSAGE_CHARS } from "@/lib/agents/schemas";
import { readApiError } from "@/lib/api-error";
import { quotaHint } from "@/lib/ratelimit";
import { cn } from "@/lib/utils";

// Each of these produced a working first version with the real models,
// without a repair round (Step 7). Re-check them after changing the prompts.
const EXAMPLES = [
  "做一个番茄钟，可以设置专注时长，并统计今天完成的番茄数",
  "做一个记忆翻牌小游戏：4×4 共 8 对卡片，翻开两张相同的就消除，记录步数和用时，并保存最好成绩",
  "做一个个人支出看板：可以录入支出（金额、分类、日期），用图表展示本月各分类占比和最近 30 天的每日支出，首次打开时带一些示例数据",
  "做一个待办清单，支持优先级、截止日期和按完成情况筛选",
  "做一个单位换算器，支持长度、重量和温度，并保留最近的换算记录",
] as const;

/** The home page's input: one sentence becomes a project (SPEC §1.1). */
export function HomeComposer() {
  const router = useRouter();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [requesting, setRequesting] = useState(false);
  const [navigating, startNavigation] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const quota = useQuota();
  const exhausted = quota !== null && quota.remaining === 0;

  // This page stays mounted in the background; coming back to it (or a new
  // day) may change the count.
  useEffect(() => {
    void refreshQuota();
  }, []);

  const prompt = text.trim();
  const creating = requesting || navigating;

  const create = async () => {
    if (!prompt || creating || exhausted) return;
    setRequesting(true);
    setError(null);
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      if (!response.ok) {
        const failure = await readApiError(response);
        if (failure?.code === "rate_limited" || failure?.code === "budget_exceeded") void refreshQuota();
        throw new Error(failure?.message ?? `创建失败（${response.status}），请稍后重试。`);
      }
      const { id } = (await response.json()) as { id: string };
      // The workspace reads this once and starts the first run with it.
      storePendingPrompt(id, prompt);
      // This page stays alive in the background after the navigation, so it
      // has to be left ready for the next visit.
      setText("");
      startNavigation(() => router.push(`/project/${id}`));
    } catch (caught) {
      const message =
        caught instanceof Error && caught.name !== "TypeError"
          ? caught.message
          : "网络连接出了问题，请检查后重试。";
      setError(message);
      toast.error(message);
    } finally {
      setRequesting(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void create();
  };

  return (
    <div className="w-full">
      <form
        className="rounded-2xl border bg-background p-3 shadow-sm focus-within:ring-2 focus-within:ring-ring/30"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <Textarea
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_USER_MESSAGE_CHARS}
          rows={3}
          disabled={creating}
          aria-label="描述你想要的应用"
          placeholder="用一句话描述你想要的应用，例如：做一个番茄钟…"
          className="min-h-20 resize-none border-0 p-1 shadow-none focus-visible:ring-0"
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span className="max-md:hidden">Enter 开始生成，Shift + Enter 换行</span>
            {quota && (
              <span className={cn(exhausted && "text-destructive")} data-testid="quota-hint">
                {quotaHint(quota)}
              </span>
            )}
          </p>
          <Button type="submit" disabled={!prompt || creating || exhausted} className="shrink-0">
            {creating ? <Loader2Icon className="animate-spin" /> : <ArrowUpIcon />}
            {creating ? "正在创建" : "开始生成"}
          </Button>
        </div>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="mt-4">
        <p className="mb-2 text-xs text-muted-foreground">没想好？试试这些：</p>
        <ul className="flex flex-wrap gap-2">
          {EXAMPLES.map((example) => (
            <li key={example}>
              <button
                type="button"
                disabled={creating}
                onClick={() => {
                  setText(example);
                  inputRef.current?.focus();
                }}
                data-testid="example"
                className="rounded-full border bg-background px-3 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
