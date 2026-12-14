# AllAbout Campus Demo Runbook

Live acceptance was recorded on 2026-09-12. Local browser verification was repeated on 2026-12-14. Use the execution mode shown in the completed answer when presenting the result.

## Start and preflight

```bash
npm run dev
npm run demo:preflight
```

Run the preflight in a second terminal. It starts isolated services on ports 31991 and 51991. Seven checks cover backend health, the frontend proxy, the three-source receipt, all five quotes against the served documents, deadline resolution and the missing late penalty, calendar export, and event replay.

Use `npm run demo:preflight -- --live` to additionally require the three live settings. This checks configuration presence only. It does not create a paid session or validate credentials.

## One-click reviewer path

1. Open [the local demo](http://127.0.0.1:5174/?demo=deadline) or select **Interactive demo** on the home page. No university login is required.
2. Show the original and revised deadlines. Click citations 1, 3 and 5 to compare the syllabus, announcement and student discussion. Select **Read full demo document** to inspect the local text.
3. Show that one PDF is required, the late penalty is unknown and the calendar contains only September 20 at 5 p.m. EDT (21:00 UTC).
4. Expand **How was this verified?**. This direct route runs one `LOCAL_FIXTURE` collection with no browser session. It is separate from the optional live starter.

## Optional Steel walkthrough

From [the home page](http://127.0.0.1:5174/), select **Open U of T desk**, then **Skip for now**. Use this path to test the Steel adapter.

1. Click **Demo · DEMO101 A2 deadline update**.
2. When the Steel viewer appears, point to `LIVE_FIXTURE` and explain that Steel is visiting public pages with explicitly fictional course content.
3. If the final result says `LOCAL_FIXTURE`, explain that the result uses the bundled fictional demo data. Open **How was this verified?** to show the live attempt and local collection receipts.
4. At the answer, show September 18 → September 20, the instructor update basis, and the late-penalty unknown.
5. Show the initial syllabus in the Evidence Workspace. Click **View citation 3** and **View citation 5** to switch to the instructor announcement and student discussion. Expand **Original wording** to show all three source excerpts together.
6. Show the three coverage receipts. For a live run, confirm the viewer was released.

The archived September 12 live trial took about 22 seconds. Three consecutive runs completed without intervention. On December 14, the live configuration was absent. The local browser run and mocked failure tests do not revalidate those live results.

## December 6 browser verification (historical)

| Check | Observed result |
| --- | --- |
| DEMO101 starter | `LOCAL_FIXTURE`, 3 of 3 sources, 5 evidence items. The deadline changed from September 18 to September 20, 2026 at 5 p.m. EDT. The late penalty remained unknown. |
| Evidence navigation | The workspace initially showed the syllabus. Citations 3 and 5 opened the instructor announcement and student discussion respectively. **Original wording** showed all three sources. |
| Collection receipts | **How was this verified?** showed a `LIVE_FIXTURE` collector error with cleanup unconfirmed, followed by successful `LOCAL_FIXTURE` collection with no browser created. |
| Carillon starter | `LIVE_WEB` stopped with the message that an OpenAI API key and model were required. Zero sources were read and no viewer was created. |

The current implementation reports missing Steel configuration as `not_configured` with no session created. A fresh live browser run and updated screenshots are pending. Configure `STEEL_API_KEY` for the live fixture and `OPENAI_API_KEY` plus `OPENAI_MODEL` for public web planning, then restart the backend before repeating the browser verification.

## CSC148 Winter 2027 reference result

On December 6, 2026, the [University of Toronto Timetable Builder](https://ttb.utoronto.ca/) listed these lecture instructors for **Faculty of Arts and Science → CSC148H1 S → Winter 2027**.

| Lecture | Instructor |
| --- | --- |
| LEC0101 | Jonathan Calver |
| LEC0201 | Jiessie Tie |
| LEC0401 | Sadia Sharmin |
| LEC0402 | Sadia Sharmin |
| LEC5101 | Sophia Huynh |

This is the reference result for the live instructor query. Check that AllAbout's citations support the course, term, section, and instructor independently when the live run is available.

## Real-web path

Click **Live · Carillon and Soldiers’ Tower**. Say: “This path browses two current U of T public pages. Both pages contribute supported facts.” The frozen acceptance artifact records three consecutive successful runs with 14 supported facts, one date, two contributing sources, and `cleanup=released`.

## Reset

Click **New task**. If a run is active, the UI waits for backend cancellation and Steel cleanup before clearing it. A server restart also clears the in-memory run store.

## Fallbacks

- If the public fictional pages cannot be reached, the same starter automatically changes to `LOCAL_FIXTURE`; say “bundled fictional demo data” and do not call it live browsing.
- If Steel or the network is unavailable, use `outputs/demo-replay-snapshot.json` as a read-only evidence backup. It is an archived API snapshot, not an interactive replay.
- If a source is blocked or requires MFA, show the blocked receipt or unknown. Do not say it was reviewed.

## Claims that are safe to make

- The primary fixture story and real Carillon story each ran successfully three consecutive times.
- Citations link claims to captured quotes from the same run.
- The backend validates execution mode, source content mode, evidence support, coverage, and cleanup state.

Do not claim autonomous MFA completion, arbitrary-course deadline coverage, production-grade replay, or a real DEMO101 course.
