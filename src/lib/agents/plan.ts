import {
  MAX_PLAN_REQUIREMENTS,
  type MikeDecision,
  type PlannedFile,
  type ProjectPlan,
} from "@/lib/agents/schemas";

/**
 * Keeps `projects.plan` in step with what Mike decided and what Alex actually
 * wrote (SPEC §5.2). Pure.
 */

export const EMPTY_PLAN: ProjectPlan = { requirements: [], files: [] };

/** Two requirements are the same if they only differ in spacing, case or final punctuation. */
function requirementKey(text: string): string {
  return text
    .replace(/\s+/g, "")
    .replace(/[。．.！!？?；;，,、：:]+$/u, "")
    .toLowerCase();
}

function nextRequirementNumber(plan: ProjectPlan): number {
  let max = 0;
  for (const { id } of plan.requirements) {
    const match = /^R(\d+)$/.exec(id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max + 1;
}

function dedupeFiles(files: readonly PlannedFile[]): PlannedFile[] {
  const seen = new Set<string>();
  const result: PlannedFile[] = [];
  for (const file of files) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    result.push({ path: file.path, purpose: file.purpose });
  }
  return result;
}

/**
 * - `decision` with intent `create` replaces the plan: requirements get the
 *   ids R1, R2, … and the planned files are taken over.
 * - `decision` with intent `edit` appends the requirements that are new; ids
 *   keep counting up and are never reused.
 * - `filePaths`, the project's files after Alex's changes, syncs the file
 *   list: files that do not exist are dropped, unplanned ones are added with
 *   an empty purpose.
 *
 * At most `MAX_PLAN_REQUIREMENTS` requirements are kept, the newest ones.
 */
export function mergePlan(
  plan: ProjectPlan | null,
  decision: Pick<MikeDecision, "intent" | "requirements" | "files"> | null,
  filePaths: readonly string[] | null,
): ProjectPlan {
  const isCreate = decision?.intent === "create";
  const base = isCreate ? EMPTY_PLAN : (plan ?? EMPTY_PLAN);

  let requirements = base.requirements.map((item) => ({ ...item }));
  if (decision && decision.intent !== "question") {
    const seen = new Set(requirements.map((item) => requirementKey(item.text)));
    let number = nextRequirementNumber({ requirements, files: [] });
    for (const raw of decision.requirements) {
      const text = raw.trim();
      const key = requirementKey(text);
      if (key === "" || seen.has(key)) continue;
      seen.add(key);
      requirements.push({ id: `R${number++}`, text });
    }
  }
  if (requirements.length > MAX_PLAN_REQUIREMENTS) {
    requirements = requirements.slice(-MAX_PLAN_REQUIREMENTS);
  }

  let files = dedupeFiles(isCreate ? (decision.files ?? []) : base.files);
  if (filePaths) {
    const existing = new Set(filePaths);
    files = files.filter((file) => existing.has(file.path));
    const planned = new Set(files.map((file) => file.path));
    for (const path of filePaths) {
      if (planned.has(path)) continue;
      planned.add(path);
      files.push({ path, purpose: "" });
    }
  }

  return { requirements, files };
}
