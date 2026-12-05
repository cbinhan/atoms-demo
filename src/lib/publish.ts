import "server-only";

import { isUniqueViolation, type PublishedApp, type Repo } from "@/lib/db/repo";
import type { ProjectDTO } from "@/lib/sse/events";
import { createSlug, isValidSlug } from "@/lib/slug";

/**
 * Publishing (SPEC §9): the current version goes public at `/p/<slug>`, an
 * update publishes a newer current version under the same slug, and taking
 * it offline keeps the slug for a later publish.
 */

export const NO_VERSION_TEXT = "还没有可以发布的版本，生成出第一个版本后再发布。";

/** New slugs tried before giving up; a collision is rare to begin with. */
export const MAX_SLUG_ATTEMPTS = 5;

export type PublishOutcome =
  | { ok: true; project: ProjectDTO }
  | { ok: false; code: "validation_error"; message: string };

export type PublishInput = {
  /** The project, already checked to belong to the caller. */
  project: ProjectDTO;
  now?: Date;
  makeSlug?: (title: string) => string;
};

export async function publishProject(repo: Repo, input: PublishInput): Promise<PublishOutcome> {
  const { project } = input;
  const now = input.now ?? new Date();
  const makeSlug = input.makeSlug ?? ((title: string) => createSlug(title));

  for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt++) {
    // The update keeps a slug the project already has; a new one only counts
    // for the first publish.
    const slug = project.slug ?? makeSlug(project.title);
    try {
      const published = await repo.publishProject(project.id, { slug, now });
      if (!published) return { ok: false, code: "validation_error", message: NO_VERSION_TEXT };
      return { ok: true, project: published };
    } catch (error) {
      // Another project has this slug: draw another one.
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error(`no free slug after ${MAX_SLUG_ATTEMPTS} attempts`);
}

export function unpublishProject(repo: Repo, project: ProjectDTO): Promise<ProjectDTO> {
  return repo.unpublishProject(project.id);
}

/** What `/p/[slug]` shows; null for a slug that is malformed, unknown or offline. */
export async function loadPublishedApp(repo: Repo, slug: string): Promise<PublishedApp | null> {
  if (!isValidSlug(slug)) return null;
  return repo.getPublishedApp(slug);
}
