import type { ProjectDTO, VersionDTO } from "@/lib/sse/events";

/**
 * Where a project stands with publishing (SPEC §9). Shared by the server and
 * the browser, so this module must stay free of server-only imports.
 */

export type PublishState =
  | { published: false }
  | {
      published: true;
      publishedVersionId: string;
      /** Null when the published version is not in `versions`. */
      publishedNumber: number | null;
      currentNumber: number | null;
      /** The current version is newer than the published one: "update" applies. */
      outdated: boolean;
    };

type PublishFields = Pick<ProjectDTO, "currentVersionId" | "publishedVersionId">;
type VersionNumber = Pick<VersionDTO, "id" | "number">;

const numberOf = (versions: readonly VersionNumber[], id: string | null): number | null =>
  id === null ? null : (versions.find((version) => version.id === id)?.number ?? null);

/**
 * Whether the current version is newer than the published one. Versions only
 * grow, so a different current version normally has a higher number; a
 * restore is no exception, as it adds a new version. When a number is unknown,
 * a different id is enough.
 */
export function isCurrentNewerThanPublished(
  project: PublishFields,
  versions: readonly VersionNumber[],
): boolean {
  const { currentVersionId, publishedVersionId } = project;
  if (publishedVersionId === null || currentVersionId === null) return false;
  if (currentVersionId === publishedVersionId) return false;
  const current = numberOf(versions, currentVersionId);
  const published = numberOf(versions, publishedVersionId);
  return current === null || published === null ? true : current > published;
}

export function publishState(project: PublishFields, versions: readonly VersionNumber[]): PublishState {
  const { currentVersionId, publishedVersionId } = project;
  if (publishedVersionId === null) return { published: false };
  return {
    published: true,
    publishedVersionId,
    publishedNumber: numberOf(versions, publishedVersionId),
    currentNumber: numberOf(versions, currentVersionId),
    outdated: isCurrentNewerThanPublished(project, versions),
  };
}
