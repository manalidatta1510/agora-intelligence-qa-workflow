---
description: Step 3 - Verify approved UI and API cases live (Playwright MCP and Swagger UI) and save an HTML evidence report.
argument-hint: STORY-KEY CASE-IDS [profile, default Dev] [persona, default qa-analyst]
---

Delegate this to the `agora-qa-agentic-flow` agent. Arguments: `$ARGUMENTS`.
Map them to the `<name: default>` placeholders below in order; ask only for required ones that are missing and use the stated default otherwise.

I approve live verification of <caseIds: UI and API case IDs> for <storyKey: STORY-KEY>
on the `<profile: Dev>` environment in `qa/config.json`, using the `<persona: qa-analyst>` persona
and only synthetic test data. I will sign in myself in the Playwright browser.

Verify each case interactively. For cases with an API check, correlate the UI action with the matching
API response and compare status and fields with the UI outcome. Do not replay requests. Ask before any
action that changes shared state.

Then run the approved standalone API cases through the environment's Swagger UI (**Try it out** only,
no direct HTTP clients or scripts), following the Swagger section of the Agora API test case skill.
Use `swaggerUrl` from the profile in `qa/config.json`, or ask me if it is null; do not guess it. Before
running, show me each case's method, mounted route, parameters, body, expected status and assertions,
and whether it can change data; a state-changing request needs my approval of its exact payload.
I will sign in to Swagger myself if asked. Compare status and response fields with OpenAPI and the case
assertions. Mark a case Blocked or Not Run if Swagger, sign-in or the response is unavailable or
ambiguous. Treat any results I supply instead as tester-confirmed.

Save a sanitized HTML report to `qa/reports/<STORY-KEY>/<run-id>/index.html` and summarize
Pass, Fail, Blocked, and Not Run per case, UI and API. Stop before writing to Jira or Xray.
