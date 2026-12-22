---
name: agora-ui-validation
description: Drafts manual Agora UI Gherkin from story evidence and verifies approved scenarios interactively in a non-production browser.
---

# Agora UI validation

## Draft manual UI Gherkin

- Use story acceptance criteria for expected behavior and mockups, screenshots,
  PR changes, and existing tests as supporting evidence. Flag disagreements
  or missing evidence; do not invent controls or expected behavior.
- Give each case a stable ID and cite the story and criterion in a Gherkin
  comment. Use `@ui`, a smoke or regression tag, and a business-priority tag.
- Put the persona, starting screen, and required test data in `Given`,
  user actions in `When`, and visible outcomes in `Then`. Use user-facing
  control labels, not selectors. Cover loading, empty, validation, and error
  states when relevant and supported by evidence.
- Present the cases for review. Drafting cases or inspecting prior screenshots
  is not live verification.

## Verify approved cases in the browser

1. Confirm the exact non-production target, approved scenario IDs, QA persona,
   and approved synthetic data. If sign-in is needed, let the user sign in
   directly in the Playwright MCP browser; stop if that is unavailable. Do not
   request or inspect credentials, cookies, or tokens.
2. Use interactive Playwright MCP tools to navigate, read the page, click controls,
   and enter approved test values. Check each visible `Then` against the
   observed page. Stay within the approved target and scenario scope. Use
   read-only journeys by default; ask separately before saving, deleting,
   publishing, notifying, or otherwise changing shared state.
3. If an applicable API assertion is part of the approved UI case, correlate
   the UI action with the matching browser-generated request using the
   configured API origin, HTTP method, and route. Check status and the
   story-relevant response fields against OpenAPI and the UI outcome. Do not
   call a case passed if a required response was missing or could not be
   inspected safely. Do not replay requests. Never retrieve full request
   details if the tool would expose authorization headers or sensitive data;
   use status-only evidence when sufficient, otherwise mark the assertion blocked.
4. Report `Pass`, `Fail`, `Blocked`, or `Not Run` per case ID, with expected
   versus observed behavior and sanitized evidence. Call out blockers such
   as an inaccessible page, unavailable tools, or missing test data. Do not
   infer a pass from prior screenshots or source code. Save a static HTML
   report at `qa/reports/<STORY-KEY>/<run-id>/index.html`, with the QA profile,
   build if known, timestamp, case IDs, outcomes, and relevant API assertions.
   Escape all text and use no active scripts, remote assets, or raw dumps.
   Link relative screenshots only if the page is known to contain synthetic
   data and no secrets; otherwise use a sanitized text observation. Do not
   export raw network logs, credentials, tenant records, or session data.

Do not generate Playwright specs or run browser code, pytest, or other test automation. Do not
send direct API requests or write to Jira/Xray during UI verification.
