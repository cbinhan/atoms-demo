import { issueKey, type Issue } from "@/lib/runtime/bridge-messages";

/**
 * Which errors of a preview count as runtime errors (SPEC §8.6): those that
 * happen while a document loads, up to 4 seconds after its `ready`. Later
 * errors are left alone. A new document (another version, or a refresh)
 * starts over. Pure: callers keep the state, e.g. in React state.
 */

export const RUNTIME_ISSUE_WINDOW_MS = 4000;
/** The preview's iframe runs untrusted code that can report without end. */
export const MAX_RUNTIME_ISSUES = 20;

export type RuntimeIssues = {
  /** The document the issues belong to: version and refresh count. */
  key: string;
  /** When the document last said it was ready; null before that. */
  readyAt: number | null;
  issues: Issue[];
};

export function runtimeIssues(key: string): RuntimeIssues {
  return { key, readyAt: null, issues: [] };
}

const forDocument = (state: RuntimeIssues, key: string) =>
  state.key === key ? state : runtimeIssues(key);

/** The document (or one it reloaded itself into) has loaded. */
export function documentReady(state: RuntimeIssues, key: string, now: number): RuntimeIssues {
  return { ...forDocument(state, key), readyAt: now };
}

/**
 * Adds an issue if it falls within the window and is new. Returns `state`
 * itself when nothing changes, so React can skip the update.
 */
export function collectIssue(state: RuntimeIssues, key: string, issue: Issue, now: number): RuntimeIssues {
  const base = forDocument(state, key);
  if (base.readyAt !== null && now - base.readyAt > RUNTIME_ISSUE_WINDOW_MS) return base;
  if (base.issues.length >= MAX_RUNTIME_ISSUES) return base;
  const id = issueKey(issue);
  if (base.issues.some((known) => issueKey(known) === id)) return base;
  return { ...base, issues: [...base.issues, issue] };
}

/** The issues shown for a document; none if the state is for another one. */
export function issuesOf(state: RuntimeIssues, key: string): Issue[] {
  return state.key === key ? state.issues : [];
}
