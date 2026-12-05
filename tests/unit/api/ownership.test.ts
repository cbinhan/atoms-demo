import { describe, expect, it } from "vitest";

import { findOwnedProject } from "@/lib/api-server";

import { FakeRepo } from "../../helpers/fake-repo";

/** Every route that touches one project asks this first (SPEC §4). */

const PROJECT_ID = "7b0f5a0e-58a5-4d4e-9d7c-2f6f3a1b9c10";

function setup() {
  const repo = new FakeRepo();
  repo.seedProject({ id: PROJECT_ID, ownerId: "alice" });
  return repo;
}

describe("findOwnedProject", () => {
  it("returns the project to its owner", async () => {
    const repo = setup();
    expect(await findOwnedProject(repo, PROJECT_ID, "alice")).toMatchObject({ id: PROJECT_ID });
  });

  it("returns null for someone else's project, exactly as for a missing one", async () => {
    const repo = setup();
    expect(await findOwnedProject(repo, PROJECT_ID, "bob")).toBeNull();
    expect(await findOwnedProject(repo, crypto.randomUUID(), "alice")).toBeNull();
  });

  it("never reaches the database without an identity or with a malformed id", async () => {
    const repo = setup();
    expect(await findOwnedProject(repo, PROJECT_ID, null)).toBeNull();
    expect(await findOwnedProject(repo, PROJECT_ID, "")).toBeNull();
    expect(await findOwnedProject(repo, "../../etc/passwd", "alice")).toBeNull();
    expect(await findOwnedProject(repo, `${PROJECT_ID}' or '1'='1`, "alice")).toBeNull();
    expect(repo.calls).toEqual([]);
  });

  it("does not hand out the owner id", async () => {
    const repo = setup();
    expect(JSON.stringify(await findOwnedProject(repo, PROJECT_ID, "alice"))).not.toContain("alice");
  });
});
