---
description: Step 2 - After approval, prepare approved cases for Xray and triage the created Tests in Jira.
argument-hint: STORY-KEY CASE-IDS [existing Test keys, default none]
---

Delegate this to the `agora-qa-agentic-flow` agent. Arguments: `$ARGUMENTS`.
Map them to the `<name: default>` placeholders below in order; ask only for required ones that are missing and use the stated default otherwise.

I approve these cases from `qa/features/<storyKey: STORY-KEY>.feature`: <caseIds: case IDs>.
Reuse these existing Test keys, if any: <existingKeys: none>.

Show me the scenario titles that will be created, the Xray destination and the triage (assignee, priority,
Test Ready). After I confirm, import them with the Xray script in `--testcases-only` mode, then read back
each new Test key's story link, assignee, priority and status, and report the affected keys.

Do not upload anything until I confirm.
