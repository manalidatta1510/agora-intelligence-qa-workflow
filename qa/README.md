# Agora Jira card QA

Open the Agora workspace and select
[AgoraQAAgenticFlow](../.github/agents/AgoraQAAgenticFlow.agent.md). Enable
the authenticated Atlassian and Playwright MCP servers in your VS Code
session. If server IDs differ from `atlassian` or `playwright`, select the
matching tool groups for this agent. Enable the agent's execution tools.

## Setup

1. Copy [config.example.json](config.example.json) to `qa/config.json`
   (gitignored) and fill in the nulls: default environment and client, Jira
   project, Test assignee account ID and email, the `Test` link type with
   direction `outwardIssue`, Xray region `us`, and the Xray script's root
   (`xray.workflowRepo`, this repository) and its `.env` path
   (`xray.envFile`, `C:\Projects\Intelligence\.env`).
   Agora sign-in is not stored: you sign in yourself in the Playwright
   browser when asked.
2. The `.env` at `xray.envFile` must define `XRAY_CLIENT_ID`,
   `XRAY_CLIENT_SECRET`, `JIRA_BASE_URL`, `JIRA_EMAIL` and `JIRA_API_TOKEN`.
   It stays outside this repository and is passed to Node by path; the agent
   never opens it. Never put a credential value in `qa/config.json`.
3. Node 22.6 or later is needed for `--experimental-strip-types`.

## Product repositories

This repository holds only the QA workflow. The agent reads product code
from two separate repositories, which are gitignored here. Clone them as
folders inside this repository's root (same level as `qa/`):

- `Agora_Intelligence_Agents/` (backend; API contract at
  `contracts/openapi.json`)
- `MRI.Agora.Portal/` (portal UI)

Without them the agent cannot review code for a card.

## Browser for Playwright

`.mcp.json` connects Playwright to a browser on `http://127.0.0.1:9222`.
Start Chrome or Edge with `--remote-debugging-port=9222` before a run and
sign in to Agora yourself.

## Run in one go

Start with `Validate EDP-12345 using the QA workflow`, or run
`/qa-0-run-all`. The agent reviews the card, drafts and saves the Gherkin,
then stops once for your approval of the cases, environment, Xray
destination and story outcome. After that it verifies live, saves the
report, imports the Tests, records and verifies the results, and comments on
the story; it moves the story to Approval only when every required case
passed. Add `pre-approved` to the request to skip the checkpoint.

The step-by-step alternative is `/qa-1-review-card`, `/qa-2-publish-cases`,
`/qa-3-verify-ui`, `/qa-4-upload-results`, then `/qa-5-signoff`.

## Files

- `qa/features/<STORY-KEY>.feature` is the durable test case file. The
  `Feature:` line holds `(STORY-KEY)` and each scenario title starts with
  its case ID, because the title becomes the Jira summary used to reuse
  Tests on reruns.
- `qa/reports/<STORY-KEY>/<run-id>/index.html` holds sanitized evidence
  from live verification and tester-supplied API results. Reports and
  `qa/config.json` are ignored by Git.
- [Xray publishing](../.github/skills/agora-xray-publishing/SKILL.md)
  lists the three allowed Xray script modes: `--testcases-only`,
  `--results` and `--verify`. Its default mode runs the Playwright suite and
  is never used here.
- Test closure is separate from results: a Done Test is not proof of a
  PASSED Test Run, and Automation Status is your decision.
- Missing, partial or unverified evidence remains Blocked or Not Run.
  Tester-confirmed outcomes are labelled as such.
