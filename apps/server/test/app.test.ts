import { afterEach, describe, expect, it, vi } from "vitest";

import { buildApp } from "../src/app.js";
import { demo101Sources } from "../src/demo101-fixtures.js";
import { createRunRuntime } from "../src/runtime.js";

const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("GET /api/health", () => {
  it("reports a healthy server without exposing configuration", async () => {
    const app = buildApp();
    apps.push(app);

    const response = await app.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });
});

describe("local DEMO101 acceptance", () => {
  it.each([1, 2, 3])("returns the cited deadline and collection receipt on run %i", async () => {
    const app = buildApp({}, createRunRuntime({sources: [...demo101Sources]}));
    apps.push(app);
    const response = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: {
        query: "Did the DEMO101 A2 deadline change?",
        scope: {school: "University of Toronto", campus: "UTSG", term: "Fall 2026",
          course: "DEMO101", section: null, entity: "Assignment 2"},
        mode: "LOCAL_FIXTURE",
      },
    });
    expect(response.statusCode).toBe(202);
    const {runId} = response.json();
    await vi.waitFor(async () => {
      const snapshot = (await app.inject({url: `/api/runs/${runId}`})).json();
      expect(snapshot).toMatchObject({
        status: "partial",
        mode: "LOCAL_FIXTURE",
        viewerUrl: null,
        cleanup: "not_created",
        collectionAttempts: [{mode: "LOCAL_FIXTURE", outcome: "captured", cleanup: "not_created"}],
        answer: {
          keyDates: [{value: {iso: "2026-09-20T17:00:00-04:00"}, status: "confirmed"}],
          conflicts: [{resolution: "explicit_update"}],
        },
      });
      const announcement = snapshot.answer.sources.find((source: {sourceId: string}) => source.sourceId === "demo101-announcement");
      expect(snapshot.answer.evidence).toContainEqual(expect.objectContaining({
        snapshotId: announcement.id,
        authority: "instructor",
        quote: expect.stringMatching(/extend/i),
      }));
      expect(snapshot.answer.unknowns.some((item: string) => /late penalty/i.test(item))).toBe(true);
    });
  });
});
