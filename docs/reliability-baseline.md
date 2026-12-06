# AllAbout Campus reliability baseline

Recorded December 6, 2026 from `main` at `5b9dd9c268f6fa59f43476d7c881b4fecbec8271`. Node.js 22.22.3, npm 10.9.8.

The baseline used the frontend's `buildQueryInput`, then submitted its payload to the real Fastify routes through `app.inject`. The environment denied both the frontend TCP listener and the backend watch process's IPC listener. The isolated checkout used no OpenAI or Steel credentials. The timings below cover only the local request through the terminal run status.

| Question | Sent term | Planned sources | Observed result |
| --- | --- | --- | --- |
| Who teaches CSC148 in Winter 2027? | Fall 2026 | `academic-calendar-csc148`, `cs-undergrad-courses` | Failed at live planning without OpenAI configuration, about 17 ms. No answer, actual page visits, or session cleanup receipt. |
| What is the Soldiers’ Tower carillon? | Fall 2026 | `alumni-carillon-recital`, `soldiers-tower-features` | Failed at live planning without OpenAI configuration, about 3 ms. No answer, actual page visits, or session cleanup receipt. |
| Did the DEMO101 A2 deadline change? | Fall 2026 | Syllabus, announcement, student discussion | Requested `LIVE_FIXTURE`, returned a partial `LOCAL_FIXTURE` answer in about 34 ms. All three fixture sources were in the answer. Late penalty remained unknown. Cleanup reported `not_created`. |

## Demo discrepancies

- The archived answer screenshot shows a 2024 deadline at 11:59 p.m. The saved live fixture acceptance record shows September 20, 2026 at 5 p.m. EDT. Regenerate the screenshot and runbook from the same validated run.
- The runbook describes six preflight checks. The script currently checks only isolated backend health and the frontend HTTP response.
- The runbook references a DEMO101 starter. Use the question text manually until the starter is restored.
- Browser interaction and fresh live Steel acceptance still need a machine that can start both services with the live configuration.

## Repeatable offline checks

Run from the repository root. These test entry points work without a listening TCP port or the tsx command-line IPC socket.

```sh
npm run typecheck
node node_modules/vitest/vitest.mjs run apps/server/test packages/contracts/test
node --import tsx --test packages/{browser,evidence}/test/*.ts apps/web/tests/*.mjs
```

Baseline results were 92 Vitest tests and 57 Node tests passed, with a successful type check. The first fix adds three routing regression tests covering explicit terms, inherited follow-up terms, and questions that need no current-term filter.
