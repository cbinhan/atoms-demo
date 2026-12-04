"use client";

import { Loader2Icon } from "lucide-react";
import { useEffect, useRef } from "react";

import { Composer } from "@/components/chat/composer";
import { ErrorCard, MessageItem } from "@/components/chat/message-item";
import { progressText, useWorkspace } from "@/stores/workspace-store";

/** How close to the bottom still counts as "following the conversation". */
const STICK_THRESHOLD_PX = 80;

export function ChatPanel() {
  const messages = useWorkspace((state) => state.messages);
  const notice = useWorkspace((state) => state.notice);
  const idle = useWorkspace((state) => state.phase === "idle");
  const progress = useWorkspace(progressText);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  // Keep the newest content in view, unless the user scrolled up to read.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller && stickRef.current) scroller.scrollTop = scroller.scrollHeight;
  }, [messages, notice, progress]);

  return (
    <section className="flex h-full min-w-0 flex-col" aria-label="对话">
      <div
        ref={scrollerRef}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          stickRef.current = scrollHeight - scrollTop - clientHeight < STICK_THRESHOLD_PX;
        }}
        data-testid="message-list"
      >
        {messages.length === 0 && !progress && (
          <p className="pt-10 text-center text-sm text-muted-foreground">
            描述你想要的应用，Mike 会制定计划，Alex 会把它写出来。
          </p>
        )}
        {messages.map((message, index) => (
          <MessageItem key={message.id} message={message} isLast={index === messages.length - 1} />
        ))}
        {notice && <ErrorCard text={notice.message} request={notice.request} canRetry={idle} />}
        {progress && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status" data-testid="progress">
            <Loader2Icon className="size-3.5 animate-spin" />
            {progress}
          </p>
        )}
      </div>
      <Composer />
    </section>
  );
}
