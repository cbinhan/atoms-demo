"use client";

import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef } from "react";

function languageFor(path: string) {
  const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (extension === ".html" || extension === ".svg") return [html()];
  if (extension === ".css") return [css()];
  if (extension === ".js") return [javascript()];
  if (extension === ".json") return [json()];
  return [];
}

const SETUP = {
  foldGutter: false,
  highlightActiveLine: false,
  highlightActiveLineGutter: false,
  autocompletion: false,
  searchKeymap: false,
} as const;

/**
 * Read-only code view (SPEC §1.2). Loaded on demand: CodeMirror is large and
 * only needed once the code tab is opened.
 */
export function CodeView({ path, value, follow }: { path: string; value: string; follow: boolean }) {
  const editorRef = useRef<ReactCodeMirrorRef>(null);
  const extensions = useMemo(() => languageFor(path), [path]);

  // While the file is being written, keep its newest lines in view.
  useEffect(() => {
    if (!follow) return;
    const frame = requestAnimationFrame(() => {
      const scroller = editorRef.current?.view?.scrollDOM;
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [follow, value]);

  return (
    <CodeMirror
      ref={editorRef}
      value={value}
      height="100%"
      className="h-full text-[13px]"
      theme="light"
      editable={false}
      readOnly
      basicSetup={SETUP}
      extensions={extensions}
    />
  );
}
