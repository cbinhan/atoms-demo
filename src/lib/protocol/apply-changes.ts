import type { Issue } from "@/lib/runtime/bridge-messages";
import {
  ALLOWED_EXTENSIONS,
  MAX_FILES,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
} from "@/lib/runtime/contract";

/**
 * Merges Alex's file changes into the previous snapshot (SPEC §7).
 * Pure: never mutates its inputs and never truncates content.
 */

export type FileMap = Record<string, string>;

export type FileChange =
  | { type: "write"; path: string; content: string }
  | { type: "delete"; path: string };

/** Thrown when a change set breaks the runtime contract (SPEC §8.1). */
export class ApplyChangesError extends Error {
  readonly issues: Issue[];

  constructor(issues: Issue[]) {
    super(issues.map((issue) => issue.message).join("；"));
    this.name = "ApplyChangesError";
    this.issues = issues;
  }
}

const MAX_PATH_LENGTH = 120;
const SEGMENT = /^[A-Za-z0-9._-]+$/;

type PathResult = { ok: true; path: string } | { ok: false; reason: string };

function checkPath(input: string): PathResult {
  let path = input.trim();
  while (path.startsWith("./")) path = path.slice(2);

  if (path === "") return { ok: false, reason: "路径为空" };
  if (path.length > MAX_PATH_LENGTH) return { ok: false, reason: "路径过长" };
  if (path.includes("\\")) return { ok: false, reason: "不能使用反斜杠" };
  if (path.startsWith("/")) return { ok: false, reason: "不能使用绝对路径" };

  const segments = path.split("/");
  for (const segment of segments) {
    if (segment === "") return { ok: false, reason: "路径中有空的目录名" };
    if (segment === "..") return { ok: false, reason: "不能包含 .." };
    if (segment === ".") return { ok: false, reason: "不能包含 ." };
    if (!SEGMENT.test(segment)) {
      return { ok: false, reason: "只能使用字母、数字、点、下划线和连字符" };
    }
  }

  const name = segments[segments.length - 1];
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot).toLowerCase() : "";
  if (!(ALLOWED_EXTENSIONS as readonly string[]).includes(extension)) {
    return { ok: false, reason: `只允许 ${ALLOWED_EXTENSIONS.join(" ")} 文件` };
  }
  return { ok: true, path };
}

/**
 * Returns the canonical form of a project file path: no leading "./", no
 * absolute paths, no "..", an allowed extension. Throws `ApplyChangesError`
 * for anything else.
 */
export function normalizePath(input: string): string {
  const result = checkPath(input);
  if (!result.ok) throw new ApplyChangesError([invalidPathIssue(input, result.reason)]);
  return result.path;
}

function invalidPathIssue(path: string, reason: string): Issue {
  return { kind: "contract", message: `文件路径不合法：“${path.slice(0, 80)}”（${reason}）` };
}

const encoder = new TextEncoder();

/** Size in UTF-8 bytes, the unit of the contract's file limits. */
export function byteLength(content: string): number {
  return encoder.encode(content).length;
}

const kb = (bytes: number) => `${Math.ceil(bytes / 1024)}KB`;

export function applyChanges(prev: FileMap, changes: readonly FileChange[]): FileMap {
  const next: FileMap = { ...prev };
  const issues: Issue[] = [];

  for (const change of changes) {
    const result = checkPath(change.path);
    if (!result.ok) {
      issues.push(invalidPathIssue(change.path, result.reason));
      continue;
    }
    if (change.type === "delete") {
      delete next[result.path];
    } else {
      // One line-ending convention everywhere, so that line numbers agree
      // between the static check, the code view and the assembled preview.
      next[result.path] = change.content.replace(/\r\n?/g, "\n");
    }
  }

  const paths = Object.keys(next);
  if (paths.length > MAX_FILES) {
    issues.push({
      kind: "contract",
      message: `文件数量为 ${paths.length} 个，超过上限 ${MAX_FILES} 个`,
    });
  }

  let total = 0;
  for (const path of paths) {
    const size = byteLength(next[path]);
    total += size;
    if (size > MAX_FILE_BYTES) {
      issues.push({
        kind: "contract",
        file: path,
        message: `${path} 大小为 ${kb(size)}，超过单个文件上限 ${kb(MAX_FILE_BYTES)}`,
      });
    }
  }
  if (total > MAX_TOTAL_BYTES) {
    issues.push({
      kind: "contract",
      message: `所有文件合计 ${kb(total)}，超过上限 ${kb(MAX_TOTAL_BYTES)}`,
    });
  }

  if (issues.length > 0) throw new ApplyChangesError(issues);
  return next;
}
