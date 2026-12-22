---
description: Run the whole QA flow for one story - cases, live check, Xray, results and story update - after one approval.
argument-hint: STORY-KEY [environment profile, default Dev] [pre-approved]
---

Delegate this to the `agora-qa-agentic-flow` agent. Arguments: `$ARGUMENTS`.
Map them to the `<name: default>` placeholders below in order; ask only for required ones that are missing and use the stated default otherwise.

Validate <storyKey: STORY-KEY> using the QA workflow on the `<profile: Dev>` environment in `qa/config.json`.
<approval: Stop once for my approval before the first Jira or Xray write.>

Follow the agent's one-run flow end to end: review the card, draft and save the Gherkin, verify live,
save the report, import the Tests, record and verify the results, and update the story.
I will sign in myself in the Playwright browser if asked.
