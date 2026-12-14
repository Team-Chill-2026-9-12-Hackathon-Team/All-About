import {
  QueryPlanSchema,
  BrowserBatchSchema,
  SourceConfigSchema,
  type BrowserBatch,
  type BrowserSignal,
  type BuildAnswer,
  type CollectPages,
  type QueryInput,
  type QueryPlan,
  type RunStatus,
  type SourceConfig,
} from "@allabout/contracts";

import { validateAnswerBundle } from "./answer-validator.js";
import { isTerminalRunStatus, RunStore } from "./run-store.js";

export interface RunExecutorDependencies {
  runStore: RunStore;
  sources: SourceConfig[];
  collectPages: CollectPages;
  buildAnswer: BuildAnswer;
  planRun?: RunPlanner;
  timeoutMs?: number;
  clarificationTimeoutMs?: number;
}

export interface ClarificationPlan {
  question: string;
  missingFields: string[];
}

export type RunPlanner = (
  runId: string,
  input: QueryInput,
  sources: SourceConfig[],
  signal: AbortSignal,
) => QueryPlan | ClarificationPlan | Promise<QueryPlan | ClarificationPlan>;

class ExecutionTimeoutError extends Error {
  constructor() {
    super("Run exceeded its active processing time budget.");
  }
}

export class RunExecutor {
  readonly #runStore: RunStore;
  readonly #sources: SourceConfig[];
  readonly #collectPages: CollectPages;
  readonly #buildAnswer: BuildAnswer;
  readonly #planRun: RunPlanner;
  readonly #timeoutMs: number;
  readonly #clarificationTimeoutMs: number;
  readonly #controllers = new Map<string, AbortController>();
  readonly #tasks = new Map<string, Promise<void>>();
  readonly #collections = new Map<string, Promise<BrowserBatch>>();
  readonly #clarificationTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(dependencies: RunExecutorDependencies) {
    this.#runStore = dependencies.runStore;
    this.#sources = dependencies.sources;
    this.#collectPages = dependencies.collectPages;
    this.#buildAnswer = dependencies.buildAnswer;
    this.#planRun = dependencies.planRun ?? ((runId, input, sources) =>
      createDefaultPlan(runId, input, sources));
    this.#timeoutMs = dependencies.timeoutMs ?? 270_000;
    this.#clarificationTimeoutMs = dependencies.clarificationTimeoutMs ?? 300_000;
  }

  start(runId: string): void {
    if (this.#controllers.has(runId)) return;
    const status = this.#runStore.getSnapshot(runId).status;
    if (status !== "queued" && status !== "planning") return;
    this.#clearClarificationTimer(runId);
    const controller = new AbortController();
    this.#controllers.set(runId, controller);
    const task = this.#execute(runId, controller).finally(() => {
      this.#controllers.delete(runId);
      this.#tasks.delete(runId);
    });
    this.#tasks.set(runId, task);
  }

  async cancel(runId: string) {
    this.#clearClarificationTimer(runId);
    this.#controllers.get(runId)?.abort();
    this.#runStore.cancel(runId);
    await this.#collections.get(runId)?.catch(() => undefined);
    await this.#tasks.get(runId);
    return this.#runStore.getSnapshot(runId);
  }

  async #execute(runId: string, controller: AbortController): Promise<void> {
    let errorCode: "NAVIGATION_FAILED" | "MODEL_FAILED" = "MODEL_FAILED";
    const timeout = setTimeout(
      () => controller.abort(new ExecutionTimeoutError()),
      this.#timeoutMs,
    );
    try {
      this.#runStore.transition(runId, "planning");
      const input = this.#runStore.getInput(runId);
      const sources = sourcesForInput(input, this.#sources);
      let planningResult: QueryPlan | ClarificationPlan;
      try {
        planningResult = await this.#withAbort(
          Promise.resolve(this.#planRun(runId, input, sources, controller.signal)),
          controller.signal,
        );
      } catch (error) {
        if (controller.signal.aborted || input.mode === "LIVE_WEB") throw error;
        planningResult = createDefaultPlan(runId, input, sources);
      }
      if ("question" in planningResult) {
        const allowlisted = createDefaultPlan(runId, input, sources);
        if (allowlisted.targets.length > 0 && (input.sourceIds?.length ?? 0) > 0) {
          planningResult = allowlisted;
        } else {
          this.#runStore.transition(runId, "needs_input");
          this.#runStore.appendEvent(runId, "clarification_needed", planningResult);
          this.#scheduleClarificationTimeout(runId);
          return;
        }
      }
      const plan = QueryPlanSchema.parse(planningResult);
      if (!this.#isWritable(runId)) return;

      this.#runStore.transition(runId, "browsing");
      const primary = plan.targets[0];
      if (primary) {
        this.#runStore.appendEvent(runId, "browser_step", {
          sourceId: primary.id,
          action: "detect_sites",
          url: primary.entryUrl,
        });
        this.#runStore.appendEvent(runId, "browser_step", {
          sourceId: primary.id,
          action: "split_panes",
          url: primary.entryUrl,
        });
      }
      errorCode = "NAVIGATION_FAILED";
      const collection = this.#collectPages(
          plan,
          (signal) => this.#mapBrowserSignal(runId, signal),
          controller.signal,
        ).then((candidate) => BrowserBatchSchema.parse(candidate));
      this.#collections.set(runId, collection);
      void collection.then(
        () => this.#collections.delete(runId),
        () => this.#collections.delete(runId),
      );
      void collection.then(
        (batch) => this.#runStore.setCleanup(runId, batch.cleanup),
        () => undefined,
      );
      const batch = await this.#withAbort(collection, controller.signal);
      if (!this.#isWritable(runId)) return;

      const { cleanup } = this.#runStore.getSnapshot(runId);
      this.#runStore.appendEvent(runId, "viewer_closed", {
        reason:
          cleanup === "released"
            ? "released"
            : cleanup === "release_failed"
              ? "failed"
              : "unavailable",
      });
      this.#runStore.transition(runId, "synthesizing");
      errorCode = "MODEL_FAILED";
      const candidateAnswer = await this.#withAbort(
        this.#buildAnswer(plan, batch, controller.signal),
        controller.signal,
      );
      if (!this.#isWritable(runId)) return;

      const answer = validateAnswerBundle(plan, batch, candidateAnswer);
      this.#runStore.setAnswer(runId, answer);
      const finalStatus: RunStatus =
        batch.failures.length > 0 || answer.unknowns.length > 0
          ? "partial"
          : "completed";
      this.#runStore.transition(runId, finalStatus);
    } catch (error) {
      if (!this.#isWritable(runId)) return;
      const timedOut = error instanceof ExecutionTimeoutError;
      this.#runStore.appendEvent(runId, "run_error", {
        code: timedOut ? "TIMEOUT" : errorCode,
        message: error instanceof Error ? error.message : "Run execution failed.",
        retryable: timedOut,
      });
      this.#runStore.transition(runId, "failed");
    } finally {
      clearTimeout(timeout);
    }
  }

  #mapBrowserSignal(runId: string, signal: BrowserSignal): void {
    if (!this.#isWritable(runId)) return;
    switch (signal.type) {
      case "session_ready":
        const interactive = new URL(signal.viewerUrl).searchParams.get("interactive") === "true";
        this.#runStore.appendEvent(runId, "viewer_ready", {
          viewerUrl: signal.viewerUrl,
          interactive,
        });
        break;
      case "step":
        this.#runStore.appendEvent(runId, "browser_step", {
          sourceId: signal.sourceId,
          action: signal.action,
          ...(signal.url === undefined ? {} : { url: signal.url }),
        });
        break;
      case "page_read":
        this.#runStore.appendEvent(runId, "source_checked", {
          sourceId: signal.snapshot.sourceId,
          snapshotId: signal.snapshot.id,
          title: signal.snapshot.title,
          url: signal.snapshot.url,
          ...(signal.snapshot.screenshotRef === undefined ? {} : { screenshotRef: signal.snapshot.screenshotRef }),
        });
        break;
      case "source_failed":
        this.#runStore.appendEvent(runId, "source_failed", signal.failure);
        break;
    }
  }

  #isWritable(runId: string): boolean {
    return !isTerminalRunStatus(this.#runStore.getSnapshot(runId).status);
  }

  #withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      promise.then(
        (value) => {
          signal.removeEventListener("abort", onAbort);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener("abort", onAbort);
          reject(error);
        },
      );
    });
  }

  #scheduleClarificationTimeout(runId: string): void {
    this.#clearClarificationTimer(runId);
    const timer = setTimeout(() => {
      this.#clarificationTimers.delete(runId);
      if (this.#runStore.getSnapshot(runId).status !== "needs_input") return;
      this.#runStore.appendEvent(runId, "run_error", {
        code: "TIMEOUT",
        message: "Clarification was not received before the waiting deadline.",
        retryable: true,
      });
      this.#runStore.transition(runId, "failed");
    }, this.#clarificationTimeoutMs);
    this.#clarificationTimers.set(runId, timer);
  }

  #clearClarificationTimer(runId: string): void {
    const timer = this.#clarificationTimers.get(runId);
    if (timer !== undefined) clearTimeout(timer);
    this.#clarificationTimers.delete(runId);
  }
}

export function createDefaultPlan(
  runId: string,
  input: QueryInput,
  sources: SourceConfig[],
): QueryPlan {
  const orderedIds = input.sourceIds ?? sources.map((source) => source.id);
  const targets = orderedIds
    .map((id) => sources.find((source) => source.id === id))
    .filter(
      (source): source is SourceConfig =>
        source !== undefined &&
        source.access !== "unconfigured" &&
        sourceMatchesExecutionMode(source, input.mode),
    )
    .slice(0, 3);

  return QueryPlanSchema.parse({
    runId,
    input,
    targets,
    requestedFields: defaultRequestedFields(input),
    budget: browserPlanBudget(targets),
  });
}

export function sourcesForInput(input: QueryInput, sources: SourceConfig[]): SourceConfig[] {
  if (input.mode !== "LIVE_WEB") return sources;
  const course = normalizeCalendarCourse(input.scope.course);
  if (course === null) return sources;

  return sources.map((source) =>
    source.id === "academic-calendar-course-search"
      ? SourceConfigSchema.parse({
          ...source,
          label: `A&S Academic Calendar — ${course}`,
          entryUrl: `https://artsci.calendar.utoronto.ca/course/${course.toLowerCase()}`,
          scope: {...source.scope, course, entity: null},
        })
      : source,
  );
}

function normalizeCalendarCourse(course: string | null): string | null {
  if (course === null) return null;
  const normalized = course.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-Z]{3}\d{3}(?:H1|Y1)$/.test(normalized) ? normalized : null;
}

export function browserPlanBudget(targets: SourceConfig[]): QueryPlan["budget"] {
  const needsLogin = targets.some((target) => target.access === "authorized");
  return {
    maxPages: 3,
    maxSteps: needsLogin ? 12 : 8,
    timeoutMs: needsLogin ? 240_000 : 90_000,
  };
}

function defaultRequestedFields(input: QueryInput): QueryPlan["requestedFields"] {
  if (input.mode === "LIVE_FIXTURE" || input.mode === "LOCAL_FIXTURE") {
    return ["deadline", "submission_format", "late_penalty"];
  }
  const ids = input.sourceIds ?? [];
  const query = input.query;
  if (/syllabus|course outline/i.test(query)) {
    return ["syllabus"];
  }
  if (
    ids.some((id) => id.startsWith("reddit-")) ||
    /reddit|student discussion|what are students saying/i.test(query)
  ) {
    return ["community_note"];
  }
  if (
    ids.includes("artsci-exam-conflicts") ||
    ids.includes("academic-calendar-sessional-dates") ||
    /exam|deferred|conflict/i.test(query)
  ) {
    return ["eligibility", "requirements", "deadline", "event_date"];
  }
  if (
    ids.includes("alumni-carillon-recital") ||
    ids.includes("uoft-events") ||
    /event|recital|carillon/i.test(query)
  ) {
    return ["event_date", "location", "event_description", "eligibility"];
  }
  return ["requirements", "eligibility"];
}

function sourceMatchesExecutionMode(source: SourceConfig, mode: QueryInput["mode"]): boolean {
  if (mode === "LIVE_FIXTURE" || mode === "LOCAL_FIXTURE") {
    return source.contentMode === "fixture";
  }
  if (mode === "REPLAY") return source.contentMode === "cached";
  return source.contentMode === "live" || source.contentMode === "user_provided";
}
