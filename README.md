# Agora Intelligence QA

A Claude Code setup that takes an Agora Jira story from review to QA sign-off.
Give it a story key and, after one approval, it:

1. Reviews the Jira card, its comments and the product code.
2. Drafts UI and API test cases as Gherkin.
3. Verifies the approved cases live in a non-production environment (UI with
   Playwright, API through Swagger UI) and saves an HTML evidence report.
4. Imports the cases as Tests in Xray, records the results and verifies them.
5. Comments on the Jira story, and moves it to Approval only if every
   required case passed.

It never runs against production, and it never writes secrets to Jira or Xray.

## What is in this repo

| Path | Purpose |
|---|---|
| `CLAUDE.md` | Makes the QA agent the default for QA work here |
| `.claude/agents/agora-qa-agentic-flow.md` | The agent that runs the whole flow |
| `.claude/skills/` | UI validation, API test cases and Xray publishing skills the agent reads |
| `.claude/commands/` | `/qa-0-run-all` and the step-by-step `/qa-1` to `/qa-5` commands |
| `.mcp.json` | Playwright and Atlassian MCP servers |
| `scripts/xray/` | Node script that imports Tests and uploads results to Xray |
| `scripts/qa/` | Helper to start the QA browser |
| `qa/config.example.json` | Template for each person's own config |
| `qa/README.md` | Detailed setup and usage notes |

## Set up (once per teammate)

**Prerequisites:** [Claude Code](https://claude.com/claude-code) (CLI or VS
Code extension), Node 22.6 or later, Chrome or Edge, and access to the Agora
Jira site and the Xray Cloud project.

1. **Clone this repo.**
   ```
   git clone https://github.com/manalidatta1510/agora-intelligence-qa-workflow.git
   ```
2. **Clone the product repos inside it** (same level as `qa/`). They are
   gitignored here, and the agent reads them to review code:
   - `Agora_Intelligence_Agents/` (backend; API contract in `contracts/openapi.json`)
   - `MRI.Agora.Portal/` (portal UI)
3. **Create your config.** Copy `qa/config.example.json` to `qa/config.json`
   and fill in the `null` values: default environment, Jira project, Test
   assignee, the `Test` link type, Xray region, and your Swagger URL. This
   file is gitignored.
4. **Create your Xray credentials file outside the repo** (for example
   `C:\Users\<you>\agora-xray.env`) with these keys, then set `xray.envFile`
   in `qa/config.json` to its path:
   ```
   XRAY_CLIENT_ID=
   XRAY_CLIENT_SECRET=
   JIRA_BASE_URL=
   JIRA_EMAIL=
   JIRA_API_TOKEN=
   ```
   Never commit this file or paste its values into a chat, ticket or log. The
   agent passes it to the script by path and never opens it.
5. **Connect the MCP servers.** Open the repo in Claude Code and approve the
   `playwright` and `atlassian` servers from `.mcp.json`. Sign in to
   Atlassian when prompted.
6. **Start the QA browser.** Playwright attaches to a browser on port 9222.
   Run `scripts/qa/start-qa-browser.ps1`, or start Chrome or Edge with
   `--remote-debugging-port=9222`. Sign in to Agora and Swagger yourself in
   that browser. Credentials are never stored.

## Run it

In Claude Code, from the repo root:

```
Validate EDP-12345 using the QA workflow
```

or run `/qa-0-run-all`. The agent stops once to ask you to approve the cases,
environment, Xray destination and story outcome. Add `pre-approved` to skip
that checkpoint. To go stage by stage, use `/qa-1-review-card`,
`/qa-2-publish-cases`, `/qa-3-verify-ui`, `/qa-4-upload-results`, then
`/qa-5-signoff`.

## Not in this repo

Ignored on purpose: `.env` files, `qa/config.json`, `.claude/settings.local.json`,
generated reports, `qa/features/`, `.github/` and the product repos. Keep
credentials out of every commit.
