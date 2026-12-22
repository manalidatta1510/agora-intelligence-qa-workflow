---
name: agora-xray-publishing
description: Import approved Agora Cucumber Tests, reconcile story coverage, publish verified results, and close verified-passing Tests.
---

# Agora Xray Cloud publishing

Jira and Xray writes go through the Xray script at
`scripts/xray/xray-workflow.ts` under `xray.workflowRepo` in
`qa/config.json`, with credentials loaded by Node from `xray.envFile`. That file must define
`XRAY_CLIENT_ID`, `XRAY_CLIENT_SECRET`, `JIRA_BASE_URL`, `JIRA_EMAIL` and
`JIRA_API_TOKEN`. Pass it by path only: never open, print or copy it, and
never put a credential in chat, a command argument, a log or an artifact.
The script targets Xray Cloud `us`; stop if `xray.region` says otherwise.
Publishing never runs Agora tests.

Run each command in one PowerShell call from `xray.workflowRepo`, because
environment variables do not persist between calls. Variables already set in
the process take precedence over `--env-file`, which is how the triage
defaults below are overridden:

```powershell
Set-Location '<xray.workflowRepo>'
$env:JIRA_DEFAULT_TEST_STATUS = 'Test Ready'
$env:JIRA_DEFAULT_TEST_PRIORITY = '<jira.testPriority>'
$env:JIRA_DEFAULT_TEST_ASSIGNEE_EMAIL = '<jira.testAssigneeEmail>'
node --experimental-strip-types --env-file='<xray.envFile>' scripts/xray/xray-workflow.ts <arguments>
```

Only three modes are allowed. The script's default mode runs the
Playwright suite and pre-fills a new execution with `PASS`;
never use it for Agora.

## Import approved Gherkin

1. Search the story's linked Tests first; the script reuses a Test whose
   summary equals a scenario title and creates only the missing ones.
2. Import, selecting the approved cases by their shared ID prefix:

   ```text
   <command> "<absolute path to qa/features/STORY-KEY.feature>" --testcases-only --scenario "EDP12345-"
   ```

   Add `--exclude-scenario "<ID>"` to drop a case. Add `--update-existing`
   only when the approval covered overwriting existing Tests' Gherkin.
3. The script links each new Test to the story (`Test`, Test -> story),
   sets priority and assignee and moves it Open -> Test Review -> Test Ready.
   Read each new key back with Jira MCP: project, `is tested by` link on the
   story, assignee, priority and status. Create only a missing link and read
   it back. If triage could not be applied, report the keys and stop.
4. On failure, timeout or partial success, read Jira back before retrying;
   never resubmit a whole create batch blindly.

## Upload observed results

The HTML evidence report must be saved first. Search for an existing story
execution and reuse it only when its summary matches this run; otherwise
create one with Jira MCP using `jira.testExecutionIssueType`, the configured
project and a summary naming the story, environment and case IDs.

Every execution for a story must be a sub-task of that story:

1. Create or reuse the execution issue, then record its key immediately.
2. Read back the execution. If it is not already a `Sub Test Execution`
   under the story, preview `convertJiraIssueHierarchy` to
   `Sub Test Execution` with `parentIssueKey=<STORY-KEY>`.
3. Do not silently accept field drops or a status change. If Jira requires
   move confirmation, show the destination project, status mapping and
   dropped fields to the user and obtain fresh confirmation before using
   `acknowledgeMove=true`.
4. Confirm the issue is read back as `Sub Test Execution` with
   `parent.key=<STORY-KEY>`.

Do not leave a newly created execution as a top-level `Test Execution`.
For an existing execution, require the same hierarchy read-back before
uploading or replacing outcomes.

```text
<command> --results <EXECUTION-KEY> EDP-101:PASS EDP-102:FAIL
<command> --verify  <EXECUTION-KEY> EDP-101:PASS EDP-102:FAIL
```

`--results` moves the execution to Test Ready, imports the outcomes and
moves it to Done; on a reused execution it replaces those Tests' outcomes.
Include only `PASS`/`FAIL` from approved live verification or results a
tester executed and confirmed; omit `Blocked` and `Not Run` and never send
`SKIP`. Keep every case in the report, and attribute tester-confirmed
results there and in the execution description.

`--verify` reads every Test Run from Xray and exits non-zero on a missing
run or a status mismatch. Treat a non-zero exit as unverified, not
successful; read back before any retry and never create a replacement
execution blindly.

## Close verified Tests

Test workflow status and Xray execution result are independent. After `--verify`
confirms a Test Run is `PASSED`, transition that Test to `Done` and set its
Automation Status to `Will not Automate`. This is the default for this manual
QA workflow; do not close a Test that is failed, blocked, not run, or whose
result is not verified. Do not set `Automated` because publishing was scripted.

For each passing Test:

1. Resolve the current transition whose destination is `Done` and request
   `transitions.fields`. Do not reuse transition or option IDs from another
   story or site.
2. Read current field values and resolve the Automation Status option by its
   exact name, `Will not Automate`. Jira priority `P2` is not the custom
   `Test Priority` field.
3. If the required field or option is unavailable, or a validator reports
   `Fields required` despite metadata, stop and surface the ambiguity; do not
   cycle through guessed values.
4. Apply the transition and set Automation Status, then read back the status
   and field. Report each key if only part succeeds.

## Story sign-off or blockers

- Sign off only when `--verify` confirmed every required case `PASSED`:
  post a comment with scope, environment, counts and execution key, apply the
  available transition to the configured Approval status and read it back.
  If the comment posts but the transition fails, report the comment ID and do
  not repost.
- Otherwise post a sanitized comment with the affected case IDs, expected
  versus observed behaviour, impact and what is needed to finish, and do not
  transition the story.
