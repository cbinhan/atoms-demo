import { describe, expect, it } from "vitest";

import { isCurrentNewerThanPublished, publishState } from "@/lib/publish-state";

const versions = [
  { id: "v3", number: 3 },
  { id: "v2", number: 2 },
  { id: "v1", number: 1 },
];

describe("publishState", () => {
  it("unpublished: nothing to update", () => {
    const project = { currentVersionId: "v2", publishedVersionId: null };
    expect(publishState(project, versions)).toEqual({ published: false });
    expect(isCurrentNewerThanPublished(project, versions)).toBe(false);
  });

  it("published and current: up to date", () => {
    const project = { currentVersionId: "v2", publishedVersionId: "v2" };
    expect(publishState(project, versions)).toEqual({
      published: true,
      publishedVersionId: "v2",
      publishedNumber: 2,
      currentNumber: 2,
      outdated: false,
    });
  });

  it("a newer current version can be published", () => {
    const project = { currentVersionId: "v3", publishedVersionId: "v1" };
    expect(publishState(project, versions)).toMatchObject({
      publishedNumber: 1,
      currentNumber: 3,
      outdated: true,
    });
  });

  it("a restore counts as newer: it is a new version, even with old files", () => {
    // v3 is a restored copy of v1, which is what is published.
    const project = { currentVersionId: "v3", publishedVersionId: "v1" };
    expect(isCurrentNewerThanPublished(project, versions)).toBe(true);
  });

  it("a current version older than the published one is not an update", () => {
    const project = { currentVersionId: "v1", publishedVersionId: "v2" };
    expect(isCurrentNewerThanPublished(project, versions)).toBe(false);
  });

  it("no current version: nothing to update", () => {
    const project = { currentVersionId: null, publishedVersionId: "v1" };
    expect(publishState(project, versions)).toMatchObject({ currentNumber: null, outdated: false });
  });

  it("falls back to comparing ids when a number is unknown", () => {
    const project = { currentVersionId: "v3", publishedVersionId: "gone" };
    expect(publishState(project, versions)).toMatchObject({
      publishedNumber: null,
      currentNumber: 3,
      outdated: true,
    });
    expect(isCurrentNewerThanPublished({ currentVersionId: "v1", publishedVersionId: "v1" }, [])).toBe(false);
  });
});
