---
description: Step 4 - Confirm, then create or reuse a Test Execution, upload results, and verify each Test Run.
argument-hint: STORY-KEY [manual API results, default none] [execution key, default create new]
---

Delegate this to the `agora-qa-agentic-flow` agent. Arguments: `$ARGUMENTS`.
Map them to the `<name: default>` placeholders below in order; ask only for required ones that are missing and use the stated default otherwise.

Prepare the results upload for <storyKey: STORY-KEY> from the saved HTML report.
Manual API results from me: <apiResults: none>.

Show the proposed Test Execution, case-to-Test-key mapping, and results payload. After my fresh confirmation,
create or reuse the execution <executionKey: create new>, upload with the Xray script's `--results`,
and confirm each expected Test Run and its recorded status with `--verify`.
Every execution must be read back as a Sub Test Execution whose parent is the story.
If conversion requires Jira Move confirmation, show the status mapping and dropped fields and stop
for fresh confirmation before acknowledging the move.
Upload only observed PASSED or FAILED outcomes; keep Blocked and Not Run in the report.
Attribute tester-supplied confirmations explicitly. After `--verify`, close each PASSED Test
as Done and set Automation Status to `Will not Automate`; leave all other Tests unchanged.
Inspect the available transition and field options, then read back each changed Test. Story
sign-off remains separate and follows the approval step.

Do not create anything until I confirm.
