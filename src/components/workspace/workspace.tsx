"use client";

import { useEffect, useRef, useState } from "react";

import { ChatPanel } from "@/components/chat/chat-panel";
import { MobilePaneSwitch } from "@/components/workspace/mobile-pane-switch";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CodePanel } from "@/components/workspace/code-panel";
import { PreviewPanel } from "@/components/workspace/preview-panel";
import { TopBar } from "@/components/workspace/top-bar";
import { VersionsPanel } from "@/components/workspace/versions-panel";
import { ViewingBanner } from "@/components/workspace/viewing-banner";
import { useIsNarrow } from "@/hooks/use-media-query";
import { refreshQuota } from "@/hooks/use-quota";
import { RunController, RunControllerContext, takePendingPrompt } from "@/hooks/use-run";
import { VersionController, VersionControllerContext } from "@/hooks/use-versions";
import type { WorkspaceDTO } from "@/lib/sse/events";
import {
  createWorkspaceStore,
  useWorkspace,
  WorkspaceStoreContext,
  type WorkspaceTab,
} from "@/stores/workspace-store";

// Both panes stay mounted, so switching tabs does not reload the preview.
const PANE = "min-h-0 flex-1 data-[state=inactive]:hidden";

// The preview iframe is a separate document: mouse movement over it never
// reaches this page, so a drag from the divider towards the preview would not
// even start. While the divider is hovered or dragged, the iframe is made
// transparent to the pointer.
const PANELS = [
  "min-h-0 flex-1",
  "has-[[data-separator=hover]]:[&_iframe]:pointer-events-none",
  "has-[[data-separator=active]]:[&_iframe]:pointer-events-none",
].join(" ");

function RightPane() {
  const tab = useWorkspace((state) => state.tab);
  const setTab = useWorkspace((state) => state.setTab);
  const versionCount = useWorkspace((state) => state.versions.length);

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as WorkspaceTab)} className="h-full gap-0">
      <div className="flex h-10 shrink-0 items-center border-b px-2">
        <TabsList>
          <TabsTrigger value="preview">预览</TabsTrigger>
          <TabsTrigger value="code">代码</TabsTrigger>
          <TabsTrigger value="versions" data-testid="versions-tab">
            版本{versionCount > 0 ? ` ${versionCount}` : ""}
          </TabsTrigger>
        </TabsList>
      </div>
      <ViewingBanner />
      <TabsContent value="preview" forceMount className={PANE}>
        <PreviewPanel />
      </TabsContent>
      <TabsContent value="code" forceMount className={PANE}>
        <CodePanel />
      </TabsContent>
      <TabsContent value="versions" className={PANE}>
        <VersionsPanel />
      </TabsContent>
    </Tabs>
  );
}

/** Wide screens: chat and the right pane side by side, the divider movable. */
function SideBySide() {
  return (
    <ResizablePanelGroup orientation="horizontal" className={PANELS}>
      <ResizablePanel defaultSize="38%" minSize="320px">
        <ChatPanel />
      </ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel defaultSize="62%" minSize="360px">
        <RightPane />
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

/**
 * Narrow screens (SPEC §1.2): one pane at a time, switched at the top. Both
 * stay mounted, so switching neither reloads the preview nor loses a draft.
 */
function OneAtATime() {
  const pane = useWorkspace((state) => state.mobilePane);
  return (
    <>
      <MobilePaneSwitch />
      <div className={pane === "chat" ? "flex min-h-0 flex-1 flex-col" : "hidden"} data-testid="mobile-chat-pane">
        <ChatPanel />
      </div>
      <div className={pane === "preview" ? "flex min-h-0 flex-1 flex-col" : "hidden"} data-testid="mobile-preview-pane">
        <RightPane />
      </div>
    </>
  );
}

/** The project workspace: chat on the left, preview and code on the right. */
export function Workspace({ initial }: { initial: WorkspaceDTO }) {
  const projectId = initial.project.id;
  const [store] = useState(() => createWorkspaceStore(initial));
  const [controller] = useState(() => new RunController(store, projectId));
  const [versions] = useState(() => new VersionController(store, projectId));

  // Once per workspace, not once per effect run: development double-mounts
  // and a route coming back from the background must not repeat it.
  const initialised = useRef(false);
  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;

    // A prompt handed over by the home page starts the first run. It is
    // removed as it is read, so a reload does not start another one.
    const prompt = takePendingPrompt(projectId);
    if (prompt) controller.start({ trigger: "message", message: prompt });
    else if (store.getState().phase === "settling") controller.settle();
    void refreshQuota();
  }, [controller, store, projectId]);

  const narrow = useIsNarrow();

  return (
    <WorkspaceStoreContext.Provider value={store}>
      <RunControllerContext.Provider value={controller}>
        <VersionControllerContext.Provider value={versions}>
          <div className="flex h-dvh flex-col overflow-hidden bg-background">
            <TopBar />
            {narrow ? <OneAtATime /> : <SideBySide />}
          </div>
        </VersionControllerContext.Provider>
      </RunControllerContext.Provider>
    </WorkspaceStoreContext.Provider>
  );
}
