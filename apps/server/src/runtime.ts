import OpenAI from "openai";
import { createWebResearchPlanner, createSemanticAnswer } from "./web-research.js";
import { collectPages as collectWithSteel, MissingSteelKeyError, type CredentialResolver } from "@allabout/browser";
import type {
  BrowserBatch,
  BrowserEmitter,
  BuildAnswer,
  CollectPages,
  SourceConfig,
  QueryPlan,
} from "@allabout/contracts";
import { buildAnswer as buildWithEvidence } from "@allabout/evidence";

import { collectFixturePages, shouldCollectFixtures } from "./fixture-collect.js";
import { createOpenAiRunPlanner } from "./openai-planner.js";
import { createDefaultPlan, RunExecutor, type RunPlanner } from "./run-executor.js";
import { RunStore } from "./run-store.js";

export interface RuntimeOptions {
  sources: SourceConfig[];
  apiKey?: string;
  model?: string;
  runStore?: RunStore;
  planRun?: RunPlanner;
  collectPages?: CollectPages;
  buildAnswer?: BuildAnswer;
  resolveCredential?: CredentialResolver;
}

export interface RunRuntime {
  sources: SourceConfig[];
  runStore: RunStore;
  runExecutor: RunExecutor;
}

export function createRunRuntime(options: RuntimeOptions): RunRuntime {
  if (options.sources.length === 0) {
    throw new Error("At least one source is required to configure run execution.");
  }
  const client = options.apiKey && options.model ? new OpenAI({ apiKey: options.apiKey }) : null;
  const semanticAnswer = client ? createSemanticAnswer(client, options.model!) : null;
  const planRun = options.planRun ?? createConfiguredOpenAiPlanner(options);
  const runStore = options.runStore ?? new RunStore();
  const collectPages =
    options.collectPages ??
    createFixtureAwareCollector(runStore, (plan, emit, signal) =>
      collectWithSteel(plan, emit, signal, options.resolveCredential));
  return {
    sources: options.sources,
    runStore,
    runExecutor: new RunExecutor({
      runStore,
      sources: options.sources,
      planRun,
      collectPages,
      buildAnswer: options.buildAnswer ?? ((plan, batch, signal) =>
        plan.input.mode === "LIVE_WEB" && semanticAnswer
          ? semanticAnswer(plan, batch, signal) : buildWithEvidence(plan, batch, signal)),
    }),
  };
}

export function createFixtureAwareCollector(
  runStore: RunStore,
  collectLive: (plan: QueryPlan, emit: BrowserEmitter, signal: AbortSignal) => Promise<BrowserBatch>,
): CollectPages {
  return async (plan, emit, signal) => {
    if (shouldCollectFixtures(plan)) {
      return recordCollection(runStore, collectFixturePages, plan, emit, signal);
    }
    if (plan.input.mode !== "LIVE_FIXTURE") {
      return recordCollection(runStore, collectLive, plan, emit, signal);
    }
    try {
      const live = await recordCollection(runStore, collectLive, plan, emit, signal);
      signal.throwIfAborted();
      if (live.pages.length > 0) return live;
    } catch (error) {
      if (signal.aborted) throw error;
    }
    const localPlan: QueryPlan = {...plan, input: {...plan.input, mode: "LOCAL_FIXTURE"}};
    runStore.setMode(plan.runId, "LOCAL_FIXTURE");
    plan.input = localPlan.input;
    const first = plan.targets[0];
    if (first) emit({ type: "step", sourceId: first.id, action: "local_fixture_fallback" });
    return recordCollection(runStore, collectFixturePages, localPlan, emit, signal);
  };
}

async function recordCollection(
  runStore: RunStore,
  collect: CollectPages,
  plan: QueryPlan,
  emit: BrowserEmitter,
  signal: AbortSignal,
): Promise<BrowserBatch> {
  const startedAt = new Date().toISOString();
  let batch: BrowserBatch | undefined;
  let missingKey = false;
  try {
    batch = await collect(plan, emit, signal);
    return batch;
  } catch (error) {
    missingKey = error instanceof MissingSteelKeyError;
    throw error;
  } finally {
    const outcome = signal.aborted ? "cancelled"
      : missingKey ? "not_configured"
      : batch ? (batch.pages.length > 0 ? "captured" : "no_pages")
      : "collector_error";
    runStore.appendEvent(plan.runId, "collection_attempt_finished", {
      mode: plan.input.mode,
      startedAt,
      finishedAt: new Date().toISOString(),
      outcome,
      sourceIds: [...new Set(batch?.pages.map(page => page.sourceId) ?? [])],
      failures: batch?.failures.map(({sourceId, code}) => ({sourceId, code})) ?? [],
      cleanup: missingKey ? "not_created" : batch?.cleanup ?? null,
    });
  }
}

function createConfiguredOpenAiPlanner(options: RuntimeOptions): RunPlanner {
  if (options.apiKey === undefined || options.model === undefined) {
    return (runId, input, sources) => {
      if (input.mode === "LIVE_WEB") throw new Error("Live research requires a configured OpenAI API key and model.");
      return createDefaultPlan(runId, input, sources);
    };
  }
  const discover = createWebResearchPlanner(new OpenAI({ apiKey: options.apiKey }), options.model);
  const openai = createOpenAiRunPlanner({ apiKey: options.apiKey, model: options.model });
  return async (runId, input, sources, signal) => {
    if (input.mode === "LIVE_WEB" && !input.sourceIds?.some(id => sources.some(s => s.id === id && s.access === "authorized"))) {
      return discover(runId, input, sources, signal);
    }
    if (input.sourceIds !== undefined && input.sourceIds.length > 0) {
      return createDefaultPlan(runId, input, sources);
    }
    try {
      return await openai(runId, input, sources, signal);
    } catch (error) {
      if (signal.aborted) throw error;
      return createDefaultPlan(runId, input, sources);
    }
  };
}
