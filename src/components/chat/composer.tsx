"use client";

import { ArrowUpIcon, SquareIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useQuota } from "@/hooks/use-quota";
import { useRun } from "@/hooks/use-run";
import { MAX_USER_MESSAGE_CHARS } from "@/lib/agents/schemas";
import { quotaHint } from "@/lib/ratelimit";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/stores/workspace-store";

/** Message input: send while idle, stop while a run is in progress. */
export function Composer() {
  const { start, stop } = useRun();
  const phase = useWorkspace((state) => state.phase);
  const stopping = useWorkspace((state) => state.stopping);
  const hasVersion = useWorkspace((state) => state.version !== null);
  // A restore changes the current version; a run must not start from the old one.
  const restoring = useWorkspace((state) => state.restoringId !== null);
  const quota = useQuota();
  // Known to be used up: keep the typed text instead of sending it to a 429.
  const exhausted = quota !== null && quota.remaining === 0;
  const [text, setText] = useState("");

  const message = text.trim();
  const canSend = phase === "idle" && !restoring && !exhausted && message.length > 0;

  const send = () => {
    if (!canSend) return;
    start({ trigger: "message", message });
    setText("");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends; Shift+Enter breaks the line. An Enter that only confirms
    // an input-method candidate must not send.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  };

  return (
    <form
      className="border-t p-3"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <div className="flex items-end gap-2">
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_USER_MESSAGE_CHARS}
          rows={2}
          aria-label="消息"
          placeholder={hasVersion ? "继续提问，或者说说想怎么改…" : "描述你想要的应用…"}
          className="max-h-40 min-h-16 flex-1 resize-none"
        />
        {phase === "running" ? (
          <Button type="button" variant="destructive" onClick={stop} disabled={stopping} aria-label="停止生成">
            <SquareIcon />
            {stopping ? "正在停止" : "停止"}
          </Button>
        ) : (
          <Button type="submit" disabled={!canSend} aria-label="发送">
            <ArrowUpIcon />
            发送
          </Button>
        )}
      </div>
      <p className="mt-1.5 flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
        {phase === "settling" ? (
          <span>正在等待上一次生成结束，稍后就可以继续…</span>
        ) : (
          // A phone has no Enter / Shift key hint worth showing.
          <span className="max-md:hidden">Enter 发送，Shift + Enter 换行</span>
        )}
        {quota && (
          <span className={cn(exhausted && "text-destructive")} data-testid="quota-hint">
            {quotaHint(quota)}
          </span>
        )}
      </p>
    </form>
  );
}
