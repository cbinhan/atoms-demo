import { MAX_FIX_ISSUES, type RunRequest } from "@/lib/agents/schemas";
import type { Issue } from "@/lib/runtime/bridge-messages";
import { collapseWhitespace, truncateChars } from "@/lib/text";

/**
 * The words that stand for a fix run in the chat (SPEC §6.3): a fix request
 * has no message typed by the user, so one is written from its issues. The
 * server stores it as the run's user message; the browser shows the same text
 * while the request is on its way. Shared, so it must stay free of
 * server-only imports.
 */

const MAX_LISTED_MESSAGE_CHARS = 200;

export function issueLocation(issue: Issue): string {
  if (!issue.file) return "";
  return issue.line ? `${issue.file}:${issue.line}` : issue.file;
}

export function fixRequestText(issues: readonly Issue[], message?: string): string {
  const lines = issues.map((issue) => {
    const location = issueLocation(issue);
    const text = truncateChars(collapseWhitespace(issue.message), MAX_LISTED_MESSAGE_CHARS, "…");
    return `- ${location ? `${location} ` : ""}${text}`;
  });
  const head = message?.trim() || `请修复以下 ${issues.length} 个问题：`;
  return [head, ...lines].join("\n");
}

/**
 * The run request for "let Alex fix it": at most `MAX_FIX_ISSUES` issues,
 * without stacks, which the context does not use (SPEC §5.4).
 */
export function fixRequest(issues: readonly Issue[]): Extract<RunRequest, { trigger: "fix" }> {
  return {
    trigger: "fix",
    issues: issues.slice(0, MAX_FIX_ISSUES).map((issue) => {
      const { stack: _stack, ...rest } = issue;
      void _stack;
      return rest;
    }),
  };
}
