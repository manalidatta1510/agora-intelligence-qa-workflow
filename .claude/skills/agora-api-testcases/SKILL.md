---
name: agora-api-testcases
description: Drafts API Gherkin scenarios, verifies approved live cases through Swagger UI, and distinguishes live results from mocked evidence.
---

# Agora API test cases

- Check [OpenAPI](../../../Agora_Intelligence_Agents/contracts/openapi.json) for the operation and
  referenced schemas. Confirm the mounted path; it can include an `/api`
  prefix that is not present in the OpenAPI operation path.
- Give each scenario a stable ID, a story and criterion reference when
  available, a smoke or regression tag, and a business-priority tag.
  Cover core success and applicable validation, data, and documented
  error behavior. Do not force a negative case without evidence.
- Use `Given` for prerequisites, `When` for a request doc string containing
  the HTTP method, mounted path, relevant query parameters and headers,
  and the body if applicable. Use `Then` for the expected status and
  contract-backed response assertions, such as schema, JSON fields, values,
  or a documented empty body. Use placeholders and synthetic data only.
- Mark missing evidence or conflicting expectations in Gherkin comments.
  Do not claim a case passed. The Gherkin is for manual review and optional
  approved Xray import, not an executable test.

## Verify imported cases through Swagger UI

After approved cases are imported to Jira/Xray, the agent may execute their
live API requests through the target environment's Swagger UI and record
observed results. This is a separate verification step; importing a Test or
viewing its schema is not evidence that it passed.

1. Read the imported Tests back from Jira and match their summaries and
   Gherkin to the approved case IDs. Resolve the Swagger UI URL and
   non-production environment from approved QA configuration or ask the
   tester. Do not guess the target or substitute another environment.
2. Before execution, obtain approval for the target environment, case IDs,
   exact method and mounted route, query parameters, request body, expected
   status and response assertions. Identify whether each request can change
   data. A state-changing request requires explicit approval of its exact
   payload and intended effect; do not execute destructive or
   out-of-scope operations.
3. Use the browser UI to operate Swagger's documented operation and
   **Try it out** flow only. If an operation is not visible, wait for the
   page to finish loading and scroll down to look for it before concluding
   it is unavailable. Do not use direct HTTP clients, arbitrary browser
   code, scripts, or test runners to replay requests. Do not bypass
   authentication or inspect, copy, expose, or record credentials, cookies,
   tokens, or authorization headers. If sign-in or authorization is needed,
   have the tester complete it in the browser without sharing secrets.
4. Execute only the approved operation and inputs. Compare the observed
   status and response with the OpenAPI contract and approved case
   assertions; check the response schema and relevant fields, not just the
   status. Do not retry a state-changing request after a timeout or
   ambiguous result until its effect has been checked and the tester
   re-approves any retry.
5. Record each case as `Pass`, `Fail`, `Blocked`, or `Not Run`, with the
   environment, timestamp, observed status, sanitized relevant response
   fields, expected versus observed assertions, and evidence source. Redact
   tenant or personal data and all secrets. Never claim a pass from an
   unobserved response or a mock. Save the evidence report before
   publishing outcomes; use the [Xray publishing skill](../agora-xray-publishing/SKILL.md)
   to upload only verified `Pass`/`Fail` results and verify the resulting
   Test Runs.
6. If Swagger UI is unavailable, the target cannot be confirmed, a response
   is ambiguous, or the approved request cannot safely be executed, mark
   the case `Blocked` or `Not Run` and report what is needed. Do not mark
   it passed or substitute a mock result for live evidence.

## Mock calls and content overrides

Some empty, error, or edge states require a mock response because suitable
live test data is unavailable. Draft these as separate `@mock` cases, not as
substitutes for live API cases. Overriding a response verifies the consumer's
handling of that response; it does not verify that the backend produces it.

1. Before execution, obtain approval for the non-production target, case IDs,
   exact method and route (including relevant query parameters), synthetic
   replacement body, status, content type, and expected outcome. Record
   whether the test changes a request payload or replaces a response:
   a changed request sent to the real service is still a live call.
2. Use a tester-operated local mock server or browser response override
   scoped to that exact operation and QA session. Never use a broad
   catch-all override, change the shared backend, bypass authentication,
   or inspect/copy credentials, cookies, tokens, or authorization headers.
   Do not use arbitrary browser code, direct API replay, or test runners
   during interactive UI verification. If a safe supported override tool
   is unavailable, ask the tester to apply it and provide observed results;
   otherwise mark the mock case `Blocked`.
3. Use a contract-valid synthetic response unless the approved case
   deliberately checks malformed-response handling. Trigger the normal
   consumer action and confirm that the intended operation used the
   replacement status/body, then check every expected visible outcome.
   Do not infer success merely because the override was configured.
4. Report the case as `Mocked` evidence with `Pass`, `Fail`, `Blocked`, or
   `Not Run`, naming the changed fields, expected versus observed behavior,
   and whether observations were tester-confirmed. Publish a mock outcome
   only against its separately approved `@mock` Test. Leave a required live
   API case unverified until real-service evidence is available; a mocked
   pass must not satisfy a live API acceptance criterion or story sign-off.
5. Remove the override or stop the local mock after the check. Confirm the
   same operation returns to the real service before continuing live
   verification, and record cleanup; if this cannot be confirmed, stop
   live checks and report the blocker.

For example, when a story specifies an empty-state message, draft:

```gherkin
@ui @mock @regression @P2
Scenario: EXAMPLE-MOCK-001 - Display the documented empty state
  # Supporting consumer check only; not a live API pass.
  Given the tester has applied an approved session-local response override
  And the override matches only the approved GET route and query parameters
  And its status is 200 with a contract-valid synthetic body containing no items
  When the QA analyst opens the screen that normally requests that operation
  Then the matching response uses the approved empty body
  And the screen shows the story's documented empty-state message
  And the tester removes the override and confirms the real response is restored
```

Replace the example's route, body, and message with explicit evidence-backed
values before approval; do not invent an API response shape or UI wording.

## Sample: Explorer Config API

```gherkin
Feature: Agora Intelligence Explorer Config API
  # Contract-derived sample: GET /explorer/config, mounted at /api/explorer/config.
  # Values in angle brackets are placeholders for approved QA test data.

  Background:
    Given an authenticated QA caller has access to a configured Explorer dataset
    And "<dataset_name>" and "<workspace>" identify that dataset and its workspace

  @smoke @P1
  Scenario: EXP-CFG-001 - Return the configuration for an accessible dataset
    When the caller sends the following HTTP request:
      """
      GET /api/explorer/config?dataset_name=<url_encoded_dataset_name>&workspace=<url_encoded_workspace>
      Authorization: Bearer <qa_access_token>
      X-Current-MriClientId: <qa_client_id>
      Accept: application/json
      """
    Then the HTTP response status is 200
    And the response body conforms to the ExplorerPageDescriptor schema
    And the response contains the following fields:
      | JSON path    | Expected value                                  |
      | dataset_name | <dataset_name>                                  |
      | family       | The family configured for the requested dataset |
    And the scope-control kinds and metric definition keys match the dataset's configured values

  @regression @P2
  Scenario: EXP-CFG-002 - Reject a request without the required dataset name
    When the caller sends the following HTTP request:
      """
      GET /api/explorer/config?workspace=<url_encoded_workspace>
      Authorization: Bearer <qa_access_token>
      X-Current-MriClientId: <qa_client_id>
      Accept: application/json
      """
    Then the HTTP response status is 422
    And the response body conforms to the ErrorEnvelope schema
    And the response contains the following field:
      | JSON path         | Expected value   |
      | detail.error_code | validation_error |
```
