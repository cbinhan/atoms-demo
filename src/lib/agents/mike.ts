import {
  MAX_REQUIREMENTS_PER_TURN,
  MAX_TITLE_CHARS,
  type MikeDecision,
  type MikeOutput,
  type PlannedFile,
} from "@/lib/agents/schemas";
import { ApplyChangesError, normalizePath } from "@/lib/protocol/apply-changes";
import { MAX_FILES } from "@/lib/runtime/contract";
import { collapseWhitespace, truncateChars } from "@/lib/text";

/**
 * Mike's side of a turn (SPEC §5.1): cleaning up what the model returned and
 * settling the intent against the state of the project.
 */

const MAX_PURPOSE_CHARS = 120;
const MAX_ICON_LENGTH = 16;
const MAX_FALLBACK_REQUIREMENT_CHARS = 80;

function safePath(path: string): string | null {
  try {
    return normalizePath(path);
  } catch (error) {
    if (error instanceof ApplyChangesError) return null;
    throw error;
  }
}

/** The first user-perceived character: an emoji may span several code points. */
function firstGrapheme(text: string): string {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  for (const { segment } of segmenter.segment(text.trim())) return segment;
  return "";
}

function uniquePaths(paths: readonly string[]): string[] {
  const result: string[] = [];
  for (const raw of paths) {
    const path = safePath(raw);
    if (path && !result.includes(path)) result.push(path);
  }
  return result.slice(0, MAX_FILES);
}

/** Turns the model's raw output into a `MikeDecision` within SPEC §5.2's bounds. */
export function normalizeDecision(output: MikeOutput): MikeDecision {
  const requirements: string[] = [];
  for (const raw of output.requirements) {
    const text = collapseWhitespace(raw);
    if (text && !requirements.includes(text)) requirements.push(text);
  }

  const decision: MikeDecision = {
    intent: output.intent,
    reply: output.reply.trim(),
    brief: output.brief.trim(),
    requirements: requirements.slice(0, MAX_REQUIREMENTS_PER_TURN),
  };

  const title = truncateChars(collapseWhitespace(output.title ?? ""), MAX_TITLE_CHARS);
  if (title) decision.title = title;

  const icon = firstGrapheme(output.icon ?? "");
  if (icon && icon.length <= MAX_ICON_LENGTH) decision.icon = icon;

  if (output.files) {
    const files: PlannedFile[] = [];
    for (const file of output.files) {
      const path = safePath(file.path);
      if (!path || files.some((item) => item.path === path)) continue;
      files.push({ path, purpose: truncateChars(collapseWhitespace(file.purpose), MAX_PURPOSE_CHARS) });
    }
    if (files.length > 0) decision.files = files.slice(0, MAX_FILES);
  }

  if (output.targetFiles) {
    const targetFiles = uniquePaths(output.targetFiles);
    if (targetFiles.length > 0) decision.targetFiles = targetFiles;
  }

  return decision;
}

/**
 * Makes the intent fit the project (SPEC §5.3): a project without a version
 * can only be created, and one that has a version cannot be created again,
 * which would throw away its title and plan. An edit always has a brief.
 */
export function settleIntent(
  decision: MikeDecision,
  context: { hasVersion: boolean; userMessage: string },
): MikeDecision {
  if (!context.hasVersion) {
    const fallback = truncateChars(
      collapseWhitespace(context.userMessage),
      MAX_FALLBACK_REQUIREMENT_CHARS,
      "…",
    );
    return {
      ...decision,
      intent: "create",
      // A decision made as "question" or "edit" has no usable task for Alex.
      brief: decision.brief || context.userMessage,
      requirements: decision.requirements.length > 0 ? decision.requirements : [fallback],
    };
  }
  const intent = decision.intent === "create" ? "edit" : decision.intent;
  if (intent === "edit") {
    // Alex needs a task; without one, the user's words are the best there is.
    return { ...decision, intent, brief: decision.brief || context.userMessage };
  }
  return decision;
}
