---
description: Step 5 - After results are uploaded, preview the QA sign-off or blocker comment for the Jira story.
argument-hint: STORY-KEY EXECUTION-KEY
---

Delegate this to the `agora-qa-agentic-flow` agent. Arguments: `$ARGUMENTS`.
Map them to the `<name: default>` placeholders below in order; ask only for required ones that are missing and use the stated default otherwise.

Results for <storyKey: STORY-KEY> are uploaded to execution <executionKey: Test Execution key>.

Verify the outcomes in Xray. If every required case passed, preview the QA sign-off comment
(scope, environment, counts, execution key) and the move to Approval. Otherwise report the
blockers to me and preview a sanitized blocker comment for the story.

Post a comment or change the story status only after I approve the exact wording.
Never mark the story Approval while any required check failed, is blocked, or is not confirmed.
