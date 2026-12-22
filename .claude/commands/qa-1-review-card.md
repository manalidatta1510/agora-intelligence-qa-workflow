---
description: Step 1 - Review a Jira card with its comments and repo code, then save UI and API Gherkin for review.
argument-hint: JIRA-URL [profile, default Dev]
---

Delegate this to the `agora-qa-agentic-flow` agent. Arguments: `$ARGUMENTS`.
Map them to the `<name: default>` placeholders below in order; ask only for required ones that are missing and use the stated default otherwise.

Review <jiraUrl: Jira card URL> using the `<profile: Dev>` environment from `qa/config.json`.

1. Read the card, every comment page, and relevant linked requirements.
2. Inspect the affected repository code, any PR diff, and OpenAPI.
3. Draft prioritized UI and API Gherkin, with API response checks on UI cases where applicable.
4. Save it to `qa/features/<STORY-KEY>.feature` and link the file.
5. List conflicts, gaps, and open questions.

Stop for my review. Do not write to Jira or Xray.
