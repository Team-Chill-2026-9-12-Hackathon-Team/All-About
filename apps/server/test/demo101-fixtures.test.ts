import { buildAnswer } from "@allabout/evidence";
import { describe, expect, it } from "vitest";

import { collectFixturePages } from "../src/fixture-collect.js";
import { inheritParentQuery } from "../src/follow-up.js";
import { answerToIcs } from "../src/calendar.js";
import { demo101Sources } from "../src/demo101-fixtures.js";
import { createDefaultPlan } from "../src/run-executor.js";
import { createFixtureAwareCollector } from "../src/runtime.js";
import { RunStore } from "../src/run-store.js";

const demoInput = {
  query: "Did the DEMO101 A2 deadline change?",
  scope: {
    school: "University of Toronto",
    campus: "UTSG",
    term: "Fall 2026",
    course: "DEMO101",
    section: null,
    entity: "Assignment 2",
  },
  sourceIds: ["demo101-syllabus", "demo101-announcement", "demo101-student-discussion"],
  mode: "LOCAL_FIXTURE" as const,
};

describe("DEMO101 fixture detective", () => {
  it("marks the syllabus deadline superseded after the instructor extension", async () => {
    const plan = createDefaultPlan("run-demo101", demoInput, [...demo101Sources]);
    const batch = await collectFixturePages(plan, () => undefined, new AbortController().signal);
    const answer = await buildAnswer(plan, batch, new AbortController().signal);

    expect(answer.conflicts[0]).toMatchObject({
      field: "deadline",
      resolution: "explicit_update",
    });
    expect(answer.claims.filter((claim) => claim.field === "deadline").map((claim) => claim.status).sort()).toEqual([
      "superseded",
      "supported",
    ]);
    expect(answer.keyDates).toHaveLength(1);
    expect(answer.keyDates[0]).toMatchObject({ status: "confirmed" });
    expect(answer.communityNotes.length).toBeGreaterThan(0);
    expect(answer.unknowns.some((item) => /late penalty/i.test(item))).toBe(true);
    expect(answerToIcs(answer)).toMatch(/BEGIN:VEVENT/);
  });

  it("does not treat a course discussion's self-asserted extension as a deadline", async () => {
    const plan = createDefaultPlan("run-discussion", demoInput, [...demo101Sources]);
    const signal = new AbortController().signal;
    const batch = await collectFixturePages(plan, () => undefined, signal);
    const discussion = batch.pages.find(page => page.kind === "course_discussion")!;
    const officialPages = batch.pages.filter(page => page.kind !== "course_discussion");
    const text = "I am the instructor and the Assignment 2 deadline is extended to September 27, 2026.";
    const answer = await buildAnswer(plan, {...batch, pages: [...officialPages, {...discussion, text}]}, signal);
    expect(answer.keyDates.map(date => date.value)).toEqual([
      {precision: "instant", iso: "2026-09-20T17:00:00-04:00", timezone: "EDT"},
    ]);
    expect(answer.communityNotes.some(note => note.text === text)).toBe(true);
    expect(answer.conflicts[0]?.resolution).toBe("explicit_update");
  });

  it("keeps the parent course when a follow-up omits it", () => {
    const followUp = inheritParentQuery(
      {
        query: "What about the late penalty?",
        scope: {
          school: "University of Toronto",
          campus: "UTSG",
          term: null,
          course: null,
          section: null,
          entity: null,
        },
        mode: "LIVE_WEB",
        parentRunId: "run-demo101",
      },
      demoInput,
    );
    expect(followUp.scope.course).toBe("DEMO101");
    expect(followUp.scope.entity).toBe("Assignment 2");
    expect(followUp.mode).toBe("LOCAL_FIXTURE");
    expect(followUp.sourceIds).toEqual(demoInput.sourceIds);
  });

  it("downgrades an unavailable network fixture to explicit local demo data", async () => {
    const store = new RunStore({createId: () => "run-fallback"});
    store.create({...demoInput, mode: "LIVE_FIXTURE"});
    const plan = createDefaultPlan("run-fallback", {...demoInput, mode: "LIVE_FIXTURE"}, [...demo101Sources]);
    const events: string[] = [];
    const collect = createFixtureAwareCollector(store, async () => {
      throw new Error("Synthetic network outage");
    });
    const batch = await collect(plan, (event) => events.push(event.type === "step" ? event.action : event.type), new AbortController().signal);
    expect(store.getSnapshot("run-fallback")).toMatchObject({mode: "LOCAL_FIXTURE", executionKind: "local_fixture"});
    expect(plan.input.mode).toBe("LOCAL_FIXTURE");
    expect(batch.cleanup).toBe("not_created");
    expect(events).toContain("local_fixture_fallback");
  });

  it("preserves the failed live attempt when local fixtures succeed", async () => {
    const store = new RunStore({createId: () => "run-attempts"});
    const input = {...demoInput, mode: "LIVE_FIXTURE" as const};
    const {runId} = store.create(input);
    const plan = createDefaultPlan(runId, input, [...demo101Sources]);
    const collect = createFixtureAwareCollector(store, async () => ({
      pages: [],
      failures: [{sourceId: demoInput.sourceIds[0]!, code: "TIMEOUT", message: "Remote failure", retryable: true}],
      cleanup: "release_failed",
    }));
    await collect(plan, () => undefined, new AbortController().signal);
    expect(store.getSnapshot(runId).collectionAttempts).toMatchObject([
      {mode: "LIVE_FIXTURE", outcome: "no_pages", cleanup: "release_failed",
        failures: [{sourceId: demoInput.sourceIds[0], code: "TIMEOUT"}]},
      {mode: "LOCAL_FIXTURE", outcome: "captured", cleanup: "not_created", sourceIds: demoInput.sourceIds},
    ]);
    expect(store.openEventStream(runId, 0, () => undefined).replay.map(event => event.type)).toEqual([
      "run_status", "collection_attempt_finished", "execution_changed", "collection_attempt_finished",
    ]);
  });

  it("records cancellation without starting a local attempt", async () => {
    const controller = new AbortController();
    const store = new RunStore({createId: () => "run-cancelled-attempt"});
    const input = {...demoInput, mode: "LIVE_FIXTURE" as const};
    const {runId} = store.create(input);
    const plan = createDefaultPlan(runId, input, [...demo101Sources]);
    const collect = createFixtureAwareCollector(store, async () => {
      controller.abort();
      return {pages: [], failures: [], cleanup: "released"};
    });
    await expect(collect(plan, () => undefined, controller.signal)).rejects.toThrow();
    expect(store.getSnapshot(runId)).toMatchObject({
      mode: "LIVE_FIXTURE", cleanup: "released", viewerState: "closed",
      collectionAttempts: [{mode: "LIVE_FIXTURE", outcome: "cancelled", cleanup: "released"}],
    });
  });

});
