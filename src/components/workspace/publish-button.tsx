"use client";

import { CopyIcon, ExternalLinkIcon, GlobeIcon, Loader2Icon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { requestPublish, type PublishRequest } from "@/hooks/use-publish";
import { copyText } from "@/lib/copy-text";
import { publishState, type PublishState } from "@/lib/publish-state";
import { publicPath } from "@/lib/slug";
import { useWorkspace, useWorkspaceStore } from "@/stores/workspace-store";

/**
 * Publishing in the top bar (SPEC §9): one click publishes the current
 * version; once published, the popover has the link, "update" when the
 * current version is newer, and taking it offline after a confirmation.
 */
export function PublishButton() {
  const store = useWorkspaceStore();
  const projectId = useWorkspace((state) => state.project.id);
  const project = useWorkspace((state) => state.project);
  const versions = useWorkspace((state) => state.versions);
  const hasVersion = useWorkspace((state) => state.version !== null);
  // A restore is about to change the current version.
  const restoring = useWorkspace((state) => state.restoringId !== null);

  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<PublishRequest | null>(null);
  const [confirmingOffline, setConfirmingOffline] = useState(false);

  const state = publishState(project, versions);

  const send = async (request: PublishRequest) => {
    if (pending) return;
    const wasPublished = state.published;
    setPending(request);
    const result = await requestPublish(projectId, request);
    setPending(null);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    store.getState().publishChanged(result.project);
    setConfirmingOffline(false);
    if (request === "unpublish") {
      setOpen(false);
      toast.success("已下线，公开链接现在会显示“应用不存在”");
      return;
    }
    const number = versions.find((version) => version.id === result.project.publishedVersionId)?.number;
    toast.success(
      wasPublished
        ? `已更新发布，公开链接现在显示 v${number ?? "?"}`
        : "已发布，任何人打开链接即可使用",
    );
    setOpen(true);
  };

  const onOpenChange = (next: boolean) => {
    // Not published yet: the button publishes, and the popover opens with
    // the link once that worked.
    if (next && !state.published) {
      void send("publish");
      return;
    }
    setOpen(next);
    if (!next) setConfirmingOffline(false);
  };

  const label = state.published ? "已发布" : "发布";
  return (
    <Popover open={open && state.published} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant={state.published ? "outline" : "default"}
          disabled={(!state.published && (!hasVersion || restoring)) || pending === "publish"}
          title={hasVersion ? undefined : "生成出第一个版本后才能发布"}
          data-testid="publish-button"
          data-published={state.published}
        >
          {pending === "publish" && !state.published ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <GlobeIcon />
          )}
          {label}
          {state.published && state.outdated && (
            <span className="size-1.5 rounded-full bg-amber-500" aria-label="有新版本未发布" />
          )}
        </Button>
      </PopoverTrigger>
      {state.published && project.slug && (
        <PopoverContent align="end" className="w-80" data-testid="publish-popover">
          <PublishPanel
            slug={project.slug}
            state={state}
            pending={pending}
            restoring={restoring}
            confirmingOffline={confirmingOffline}
            setConfirmingOffline={setConfirmingOffline}
            send={(request) => void send(request)}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}

function PublishPanel({
  slug,
  state,
  pending,
  restoring,
  confirmingOffline,
  setConfirmingOffline,
  send,
}: {
  slug: string;
  state: Extract<PublishState, { published: true }>;
  pending: PublishRequest | null;
  restoring: boolean;
  confirmingOffline: boolean;
  setConfirmingOffline: (value: boolean) => void;
  send: (request: PublishRequest) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Only rendered in the browser: the popover content mounts when opened.
  const path = publicPath(slug);
  const url = new URL(path, window.location.origin).href;
  const { publishedNumber, currentNumber, outdated } = state;

  const copy = async () => {
    if (await copyText(url, inputRef.current)) {
      toast.success("链接已复制");
    } else {
      inputRef.current?.select();
      toast.error("没能自动复制，链接已选中，请手动复制");
    }
  };

  return (
    <>
      <PopoverHeader>
        <PopoverTitle>已发布{publishedNumber !== null ? ` v${publishedNumber}` : ""}</PopoverTitle>
        <PopoverDescription className="text-xs">
          任何人打开链接即可使用，无需注册。每位访问者的数据保存在各自的浏览器里。
        </PopoverDescription>
      </PopoverHeader>

      <div className="flex items-center gap-1">
        <Input
          ref={inputRef}
          readOnly
          value={url}
          aria-label="公开链接"
          onFocus={(event) => event.currentTarget.select()}
          className="h-7 text-xs md:text-xs"
          data-testid="public-url"
        />
        <Button size="icon-sm" variant="outline" onClick={() => void copy()} title="复制链接" aria-label="复制链接">
          <CopyIcon />
        </Button>
        <Button size="icon-sm" variant="outline" asChild>
          <a href={path} target="_blank" rel="noopener noreferrer" title="在新标签页打开" aria-label="在新标签页打开">
            <ExternalLinkIcon />
          </a>
        </Button>
      </div>

      {outdated ? (
        <p className="rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900" data-testid="publish-outdated">
          当前版本 v{currentNumber ?? "?"} 比已发布的 v{publishedNumber ?? "?"} 新。点“更新发布”后，公开链接会显示 v
          {currentNumber ?? "?"}。
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">公开链接显示的就是当前版本。</p>
      )}

      {confirmingOffline ? (
        <div className="space-y-2 rounded-md border border-destructive/30 p-2" data-testid="offline-confirm">
          <p className="text-xs">下线后，公开链接会显示“应用不存在”。链接地址会保留，之后可以重新发布。</p>
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="outline" onClick={() => setConfirmingOffline(false)} disabled={pending !== null}>
              取消
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => send("unpublish")}
              disabled={pending !== null}
              data-testid="confirm-offline"
            >
              {pending === "unpublish" && <Loader2Icon className="animate-spin" />}
              确认下线
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-1.5">
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={() => setConfirmingOffline(true)}
            disabled={pending !== null}
            data-testid="offline-button"
          >
            下线
          </Button>
          <Button
            size="sm"
            onClick={() => send("publish")}
            disabled={!outdated || pending !== null || restoring}
            data-testid="update-publish"
          >
            {pending === "publish" && <Loader2Icon className="animate-spin" />}
            {outdated ? "更新发布" : "已是最新"}
          </Button>
        </div>
      )}
    </>
  );
}
