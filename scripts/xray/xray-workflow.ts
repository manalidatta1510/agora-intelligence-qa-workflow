/**
 * xray-workflow.ts
 *
 * Single-entry Xray workflow:
 * 1. Read a Gherkin feature file.
 * 2. Create Xray test cases and link them to the story.
 * 3. Create a Test Execution.
 * 4. Run Playwright tests.
 * 5. Record results and transition the execution to Done.
 *
 * Usage:
 *   node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts testcases/instance-cancellation.feature
 *   node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts testcases/instance-cancellation.feature --grep "TC-WFB-101"
 *   node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts testcases/workflow-import-json.feature --spec tests/ui/workflow-import.spec.ts --grep "TC-AWB-291-"
 *   node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts --results AWB-640 AWB-637:PASS AWB-638:FAIL
 */

import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const XRAY_AUTH_URL = "https://us.xray.cloud.getxray.app/api/v2/authenticate";
const XRAY_IMPORT_URL = "https://us.xray.cloud.getxray.app/api/v2/import/test/bulk";
const XRAY_IMPORT_EXEC_URL =
  "https://us.xray.cloud.getxray.app/api/v2/import/execution";
const XRAY_GRAPHQL_URL = "https://us.xray.cloud.getxray.app/api/v2/graphql";

interface JiraConfig {
  baseUrl: string;
  email: string;
  apiToken: string;
  issueLinkType: string;
}

interface ParsedScenario {
  testCaseId?: string;
  title: string;
  tags: string[];
  backgroundSteps: string[];
  steps: string[];
  isOutline: boolean;
  examples: Array<{
    headers: string[];
    rows: string[][];
  }>;
}

interface ParsedFeature {
  projectKey: string;
  storyKey: string;
  scenarios: ParsedScenario[];
}

interface XrayTestCase {
  testKey?: string;
  testtype: "Cucumber";
  fields: {
    project: { key: string };
    summary: string;
    labels: string[];
  };
  gherkin_def: string;
}

interface XrayImportResult {
  jobId?: string;
  [key: string]: unknown;
}

interface XrayBulkImportStatusResponse {
  status?: string;
  result?: {
    issues?: unknown;
    errors?: Array<{
      elementNumber?: number;
      errors?: Record<string, string>;
    }>;
    warnings?: unknown[];
  };
}

interface JiraIssueLinkType {
  id?: string;
  name: string;
  inward?: string;
  outward?: string;
  self?: string;
}

interface JiraIssueLink {
  type?: {
    name?: string;
  };
  inwardIssue?: {
    key?: string;
  };
  outwardIssue?: {
    key?: string;
  };
}

interface JiraIssueDetails {
  id?: string;
  key: string;
  fields?: {
    summary?: string;
    description?: string;
    issuetype?: {
      name?: string;
    };
    status?: {
      name?: string;
    };
    issuelinks?: JiraIssueLink[];
  };
}

interface XrayExecutionPayload {
  info: {
    project: string;
    summary: string;
    description?: string;
    startDate?: string;
    finishDate?: string;
    testPlanKey?: string;
  };
  tests: Array<{
    testKey: string;
    status: "PASSED" | "FAILED" | "SKIPPED";
  }>;
}

interface XrayExecutionImportPayload {
  testExecutionKey: string;
  tests: Array<{
    testKey: string;
    status: "PASSED" | "FAILED" | "SKIPPED";
  }>;
}

interface JUnitTestCaseResult {
  testCaseId?: string;
  title: string;
  status: "PASS" | "FAIL" | "SKIP";
}

interface TestCaseMapping {
  testCaseId?: string;
  testTitle: string;
  xrayKey: string;
}

const TEST_CASE_ID_RE = /\b(TC-[A-Z0-9]+-\d+(?:-\d+)?)\b/;
const ISSUE_KEY_RE = /\b([A-Z][A-Z0-9]+-\d+)\b/g;

function getJiraConfig(): JiraConfig {
  const baseUrl = process.env["JIRA_BASE_URL"] ?? process.env["MTF_ROOT_URL"];
  const email = process.env["JIRA_EMAIL"];
  const apiToken = process.env["JIRA_API_TOKEN"];
  const issueLinkType = process.env["JIRA_ISSUE_LINK_TYPE"] ?? "Test";

  if (!baseUrl || !email || !apiToken) {
    throw new Error(
      "JIRA_BASE_URL (or MTF_ROOT_URL), JIRA_EMAIL, and JIRA_API_TOKEN must be set in .env",
    );
  }

  return { baseUrl: baseUrl.replace(/\/$/, ""), email, apiToken, issueLinkType };
}

// Default triage applied to every Xray test once it is associated to its story.
// Overridable via .env for other teams/environments.
const DEFAULT_TEST_STATUS = process.env["JIRA_DEFAULT_TEST_STATUS"] ?? "Done";
const DEFAULT_TEST_PRIORITY = process.env["JIRA_DEFAULT_TEST_PRIORITY"] ?? "P2";
const DEFAULT_TEST_ASSIGNEE_EMAIL =
  process.env["JIRA_DEFAULT_TEST_ASSIGNEE_EMAIL"] ?? "manali.datta@mrisoftware.com";
// Required on this project's "Test Ready -> Done" transition screen.
const DEFAULT_TEST_AUTOMATION_STATUS =
  process.env["JIRA_DEFAULT_TEST_AUTOMATION_STATUS"] ?? "Automated";

function getBasicAuthHeader(email: string, apiToken: string): string {
  return `Basic ${Buffer.from(`${email}:${apiToken}`).toString("base64")}`;
}

async function getXrayToken(): Promise<string> {
  const clientId = process.env["XRAY_CLIENT_ID"];
  const clientSecret = process.env["XRAY_CLIENT_SECRET"];

  if (!clientId || !clientSecret) {
    throw new Error(
      "XRAY_CLIENT_ID and XRAY_CLIENT_SECRET must be set in .env",
    );
  }

  const response = await fetch(XRAY_AUTH_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Xray authentication failed [${response.status}]: ${body}`);
  }

  const token: unknown = await response.json();
  return typeof token === "string" ? token : String(token);
}

function isStep(line: string): boolean {
  return /^(Given|When|Then|And|But)\s+/.test(line);
}

function extractTestCaseId(value: string): string | undefined {
  return value.match(TEST_CASE_ID_RE)?.[1];
}

function parseExampleRow(line: string): string[] {
  return line
    .trim()
    .slice(1, -1)
    .split("|")
    .map((value) => value.trim());
}

function validateScenarioExamples(scenario: ParsedScenario): void {
  if (!scenario.isOutline) {
    return;
  }

  if (scenario.examples.length === 0) {
    throw new Error(
      `Scenario Outline "${scenario.title}" does not have an Examples table.`,
    );
  }

  for (const examples of scenario.examples) {
    if (examples.headers.length === 0 || examples.rows.length === 0) {
      throw new Error(
        `Scenario Outline "${scenario.title}" has an empty Examples table.`,
      );
    }
    if (new Set(examples.headers).size !== examples.headers.length) {
      throw new Error(
        `Scenario Outline "${scenario.title}" has duplicate Examples column names.`,
      );
    }

    const placeholders = [
      scenario.title,
      ...scenario.backgroundSteps,
      ...scenario.steps,
    ].flatMap((text) => [...text.matchAll(/<([^>]+)>/g)].map((match) => match[1]));
    const missingHeaders = placeholders.filter(
      (placeholder) => !examples.headers.includes(placeholder),
    );
    if (missingHeaders.length > 0) {
      throw new Error(
        `Scenario Outline "${scenario.title}" has no Examples column for <${missingHeaders[0]}>.`,
      );
    }

    for (const row of examples.rows) {
      if (row.length !== examples.headers.length) {
        throw new Error(
          `Scenario Outline "${scenario.title}" has an Examples row with ${row.length} value(s); expected ${examples.headers.length}.`,
        );
      }
    }
  }
}

export function parseFeature(content: string): ParsedFeature {
  const lines = content.split(/\r?\n/);
  const featureLine = lines.find((line) => line.trimStart().startsWith("Feature:")) ?? "";
  const issueMatch = featureLine.match(/\(([A-Z]+-\d+)\)/);
  const storyKey = issueMatch?.[1] ?? "";

  if (!storyKey) {
    throw new Error(
      'Feature header must contain a story key in parentheses, e.g. "Feature: ... (AWB-395)"',
    );
  }

  const projectKey = issueMatch
    ? issueMatch[1].replace(/-\d+$/, "")
    : (featureLine.match(/\b([A-Z]{2,10})\b/)?.[1] ?? "AWB");

  const backgroundSteps: string[] = [];
  let inBackground = false;

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith("Background:")) {
      inBackground = true;
      continue;
    }

    if (inBackground) {
      if (isStep(trimmed)) {
        backgroundSteps.push(trimmed);
      } else if (trimmed.startsWith("Scenario") || trimmed.startsWith("@")) {
        inBackground = false;
      }
    }
  }

  const scenarios: ParsedScenario[] = [];
  let pendingTags: string[] = [];
  let currentScenario: ParsedScenario | null = null;
  let currentExamples:
    | ParsedScenario["examples"][number]
    | undefined;
  let inExamples = false;
  let docStringDelimiter: string | undefined;
  let docStringIndent = 0;

  for (const line of lines) {
    const trimmed = line.trim();

    // Doc strings and step data tables belong to the preceding step; keep them
    // verbatim so request bodies and assertion tables reach Xray.
    if (docStringDelimiter && currentScenario) {
      const leading = line.length - line.trimStart().length;
      currentScenario.steps.push(`  ${line.slice(Math.min(docStringIndent, leading))}`);
      if (trimmed === docStringDelimiter) {
        docStringDelimiter = undefined;
      }
      continue;
    }

    if (
      currentScenario &&
      currentScenario.steps.length > 0 &&
      (trimmed.startsWith('"""') || trimmed.startsWith("```"))
    ) {
      docStringDelimiter = trimmed.slice(0, 3);
      docStringIndent = line.length - line.trimStart().length;
      currentScenario.steps.push(`  ${trimmed}`);
      continue;
    }

    if (trimmed.startsWith("@")) {
      pendingTags = trimmed.split(/\s+/).map((tag) => tag.replace(/^@/, ""));
      continue;
    }

    if (trimmed.startsWith("Scenario:") || trimmed.startsWith("Scenario Outline:")) {
      if (currentScenario) {
        validateScenarioExamples(currentScenario);
        scenarios.push(currentScenario);
      }

      const isOutline = trimmed.startsWith("Scenario Outline:");
      currentScenario = {
        testCaseId: extractTestCaseId(
          trimmed.replace(/^Scenario(?:\s+Outline)?:\s*/, ""),
        ),
        title: trimmed.replace(/^Scenario(?:\s+Outline)?:\s*/, ""),
        tags: [...pendingTags],
        backgroundSteps: [...backgroundSteps],
        steps: [],
        isOutline,
        examples: [],
      };
      pendingTags = [];
      currentExamples = undefined;
      inExamples = false;
      continue;
    }

    if (trimmed.startsWith("Examples:")) {
      if (!currentScenario?.isOutline) {
        throw new Error("An Examples table must follow a Scenario Outline.");
      }
      currentScenario.tags = [
        ...new Set([...currentScenario.tags, ...pendingTags]),
      ];
      pendingTags = [];
      currentExamples = { headers: [], rows: [] };
      currentScenario.examples.push(currentExamples);
      inExamples = true;
      continue;
    }

    if (inExamples && trimmed.startsWith("|")) {
      if (!currentExamples) {
        throw new Error("An Examples row was found without an Examples table.");
      }
      const row = parseExampleRow(trimmed);
      if (currentExamples.headers.length === 0) {
        currentExamples.headers = row;
      } else {
        currentExamples.rows.push(row);
      }
      continue;
    }

    if (
      currentScenario &&
      !inExamples &&
      currentScenario.steps.length > 0 &&
      trimmed.startsWith("|")
    ) {
      currentScenario.steps.push(`  ${trimmed}`);
      continue;
    }

    if (currentScenario && isStep(trimmed)) {
      currentScenario.steps.push(trimmed);
    }
  }

  if (currentScenario) {
    validateScenarioExamples(currentScenario);
    scenarios.push(currentScenario);
  }

  return { projectKey, storyKey, scenarios };
}

export function buildTestCase(
  scenario: ParsedScenario,
  projectKey: string,
  testKey?: string,
): XrayTestCase {
  const gherkinSections: string[] = [];
  if (scenario.backgroundSteps.length > 0) {
    gherkinSections.push(
      ["Background:", ...scenario.backgroundSteps.map((step) => `  ${step}`)].join(
        "\n",
      ),
    );
  }
  const scenarioKeyword = scenario.isOutline ? "Scenario Outline" : "Scenario";
  const scenarioLines = [
    `${scenarioKeyword}: ${scenario.title}`,
    ...scenario.steps.map((step) => `  ${step}`),
  ];
  for (const examples of scenario.examples) {
    scenarioLines.push(
      "",
      "Examples:",
      `  | ${examples.headers.join(" | ")} |`,
      ...examples.rows.map((row) => `  | ${row.join(" | ")} |`),
    );
  }
  gherkinSections.push(
    scenarioLines.join(
      "\n",
    ),
  );

  return {
    ...(testKey ? { testKey } : {}),
    testtype: "Cucumber",
    fields: {
      project: { key: projectKey },
      summary: scenario.title,
      labels: scenario.tags,
    },
    gherkin_def: gherkinSections.join("\n\n"),
  };
}

async function uploadToXray(
  payload: XrayTestCase[],
  token: string,
): Promise<XrayImportResult> {
  const response = await fetch(XRAY_IMPORT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  const body = await response.text();

  if (!response.ok) {
    throw new Error(`Xray import failed [${response.status}]: ${body}`);
  }

  return JSON.parse(body) as XrayImportResult;
}

async function getBulkImportStatus(
  jobId: string,
  token: string,
): Promise<XrayBulkImportStatusResponse> {
  const response = await fetch(`${XRAY_IMPORT_URL}/${jobId}/status`, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
  });

  const body = await response.text();

  if (!response.ok) {
    throw new Error(`Xray bulk status failed [${response.status}]: ${body}`);
  }

  return JSON.parse(body) as XrayBulkImportStatusResponse;
}

async function waitForBulkImportCompletion(
  jobId: string,
  token: string,
  maxAttempts = 10,
  delayMs = 2000,
): Promise<XrayBulkImportStatusResponse> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const status = await getBulkImportStatus(jobId, token);
    const currentState = status.status?.toLowerCase() ?? "";

    if (currentState === "successful" || currentState === "unsuccessful") {
      return status;
    }

    if (attempt < maxAttempts) {
      await new Promise((resolveTimer) => setTimeout(resolveTimer, delayMs));
    }
  }

  throw new Error(
    `Xray bulk import job ${jobId} did not complete after ${maxAttempts} attempts`,
  );
}

async function getJiraIssueLinkTypes(
  baseUrl: string,
  authHeader: string,
): Promise<JiraIssueLinkType[]> {
  const response = await fetch(`${baseUrl}/rest/api/3/issueLinkType`, {
    headers: {
      Accept: "application/json",
      Authorization: authHeader,
    },
  });

  const body = await response.text();

  if (!response.ok) {
    throw new Error(
      `Jira issue link types request failed [${response.status}]: ${body}`,
    );
  }

  const parsed = JSON.parse(body) as {
    issueLinkTypes?: JiraIssueLinkType[];
    values?: JiraIssueLinkType[];
  };

  return parsed.issueLinkTypes ?? parsed.values ?? [];
}

async function getJiraIssue(
  baseUrl: string,
  authHeader: string,
  issueKey: string,
): Promise<JiraIssueDetails> {
  const response = await fetch(
    `${baseUrl}/rest/api/3/issue/${issueKey}?fields=summary,description,issuetype,status,issuelinks`,
    {
      headers: {
        Accept: "application/json",
        Authorization: authHeader,
      },
    },
  );

  const body = await response.text();

  if (!response.ok) {
    throw new Error(`Jira issue lookup failed [${response.status}]: ${body}`);
  }

  return JSON.parse(body) as JiraIssueDetails;
}

async function searchJiraIssues(
  baseUrl: string,
  authHeader: string,
  jql: string,
): Promise<JiraIssueDetails[]> {
  const response = await fetch(`${baseUrl}/rest/api/3/search/jql`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: authHeader,
    },
    body: JSON.stringify({
      jql,
      fields: ["summary", "description", "issuetype"],
      maxResults: 100,
    }),
  });

  const body = await response.text();

  if (!response.ok) {
    throw new Error(`Jira search failed [${response.status}]: ${body}`);
  }

  const parsed = JSON.parse(body) as {
    issues?: JiraIssueDetails[];
  };

  return parsed.issues ?? [];
}

async function linkTestToStory(
  baseUrl: string,
  authHeader: string,
  testKey: string,
  storyKey: string,
  linkType: string,
): Promise<void> {
  const response = await fetch(`${baseUrl}/rest/api/3/issueLink`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: authHeader,
    },
    body: JSON.stringify({
      type: { name: linkType },
      inwardIssue: { key: testKey },
      outwardIssue: { key: storyKey },
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Jira issue link failed [${response.status}]: ${body}`);
  }
}

async function findJiraAccountIdByEmail(
  baseUrl: string,
  authHeader: string,
  email: string,
): Promise<string | undefined> {
  const response = await fetch(
    `${baseUrl}/rest/api/3/user/search?query=${encodeURIComponent(email)}`,
    {
      headers: {
        Accept: "application/json",
        Authorization: authHeader,
      },
    },
  );

  const body = await response.text();

  if (!response.ok) {
    throw new Error(`Jira user search failed [${response.status}]: ${body}`);
  }

  const users = JSON.parse(body) as Array<{ accountId?: string; emailAddress?: string }>;
  return users.find((user) => user.accountId)?.accountId;
}

async function setTestIssuePriority(
  baseUrl: string,
  authHeader: string,
  testKey: string,
  priorityName: string,
): Promise<void> {
  const response = await fetch(`${baseUrl}/rest/api/3/issue/${testKey}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: authHeader,
    },
    body: JSON.stringify({
      fields: { priority: { name: priorityName } },
    }),
  });

  if (!response.ok && response.status !== 204) {
    const body = await response.text();
    throw new Error(
      `Setting priority "${priorityName}" on ${testKey} failed [${response.status}]: ${body}`,
    );
  }
}

async function assignTestIssue(
  baseUrl: string,
  authHeader: string,
  testKey: string,
  assigneeEmail: string,
): Promise<void> {
  const accountId = await findJiraAccountIdByEmail(baseUrl, authHeader, assigneeEmail);

  if (!accountId) {
    console.warn(
      `⚠️  Could not resolve Jira accountId for "${assigneeEmail}"; skipping assignee update for ${testKey}.`,
    );
    return;
  }

  const response = await fetch(`${baseUrl}/rest/api/3/issue/${testKey}/assignee`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: authHeader,
    },
    body: JSON.stringify({ accountId }),
  });

  if (!response.ok && response.status !== 204) {
    const body = await response.text();
    throw new Error(
      `Assigning ${testKey} to "${assigneeEmail}" failed [${response.status}]: ${body}`,
    );
  }
}

const TEST_STATUS_CHAIN = ["Test Review", "Test Ready", "Done"];

/**
 * Statuses to pass through to reach the target: Test Ready is only reachable
 * via Test Review, and Done via both.
 */
export function testStatusSequence(targetStatus: string): string[] {
  const index = TEST_STATUS_CHAIN.findIndex(
    (status) => status.toLowerCase() === targetStatus.toLowerCase(),
  );
  return index >= 0 ? TEST_STATUS_CHAIN.slice(0, index + 1) : [targetStatus];
}

/**
 * Advances a Jira Test issue through its full workflow (Open → Test Review →
 * Test Ready → Done for this project's "MDT: Xray Test Issue Workflow"),
 * rather than attempting the direct Open→Done transition — which Jira
 * rejects because its screen requires fields ("Catalog Name") that aren't
 * settable through the transitions API. Supplies the Tester/Test Priority
 * fields required on the Test Review screen along the way.
 */
async function advanceTestIssueStatus(
  jira: JiraConfig,
  authHeader: string,
  testKey: string,
  targetStatus: string,
  testerAccountId: string | undefined,
  priorityName: string,
): Promise<void> {
  const target = targetStatus.toLowerCase();
  const issue = await getJiraIssue(jira.baseUrl, authHeader, testKey);
  const currentIssueStatus = issue.fields?.status?.name?.toLowerCase() ?? "";

  if (currentIssueStatus === target) {
    console.log(`✅ ${testKey} is already "${targetStatus}".`);
    return;
  }

  const statusSequence = testStatusSequence(targetStatus);

  const attemptedTransitions = new Set<string>();

  for (let transitionCount = 0; transitionCount < 5; transitionCount += 1) {
    const transitionsResponse = await fetch(
      `${jira.baseUrl}/rest/api/3/issue/${testKey}/transitions`,
      {
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
      },
    );

    if (!transitionsResponse.ok) {
      const body = await transitionsResponse.text();
      throw new Error(
        `Could not fetch transitions for ${testKey} [${transitionsResponse.status}]: ${body}`,
      );
    }

    const transitionsData = (await transitionsResponse.json()) as {
      transitions?: Array<{ id: string; name: string; to?: { name?: string } }>;
    };
    const transitions = transitionsData.transitions ?? [];

    // Match on the transition's destination status (`to.name`), not the
    // transition action's own label — e.g. the action named "Test Approved"
    // moves the issue *to* status "Test Ready", and "Test Case Review" moves
    // it *to* status "Test Review".
    const nextTransition = statusSequence
      .map((status) =>
        transitions.find(
          (transition) => (transition.to?.name ?? transition.name).toLowerCase() === status.toLowerCase(),
        ),
      )
      .find(
        (transition): transition is { id: string; name: string; to?: { name?: string } } =>
          Boolean(transition) && !attemptedTransitions.has(transition.name),
      );

    if (!nextTransition) {
      break;
    }

    attemptedTransitions.add(nextTransition.name);
    const destinationStatus = (nextTransition.to?.name ?? nextTransition.name).toLowerCase();

    // The "Test Review" transition screen requires Tester + Test Priority;
    // the "Done" transition screen requires Automation Status.
    let fields: Record<string, unknown> = {};
    if (destinationStatus === "test review") {
      fields = {
        ...(testerAccountId ? { customfield_10030: { accountId: testerAccountId } } : {}),
        customfield_11584: { value: priorityName },
      };
    } else if (destinationStatus === "done") {
      fields = { customfield_10436: { value: DEFAULT_TEST_AUTOMATION_STATUS } };
    }

    const transitionResponse = await fetch(
      `${jira.baseUrl}/rest/api/3/issue/${testKey}/transitions`,
      {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          transition: { id: nextTransition.id },
          ...(Object.keys(fields).length > 0 ? { fields } : {}),
        }),
      },
    );

    if (!transitionResponse.ok) {
      const body = await transitionResponse.text();
      throw new Error(
        `Transition to "${nextTransition.name}" failed [${transitionResponse.status}]: ${body}`,
      );
    }

    if (destinationStatus === target) {
      return;
    }
  }

  const finalIssue = await getJiraIssue(jira.baseUrl, authHeader, testKey);
  const finalStatus = finalIssue.fields?.status?.name?.toLowerCase() ?? "";

  if (finalStatus === target) {
    console.log(`✅ ${testKey} reached "${targetStatus}".`);
    return;
  }

  console.log(
    `ℹ️ ${testKey} remains "${finalIssue.fields?.status?.name ?? "Unknown"}" after transition attempts; continuing.`,
  );
}

/**
 * Applies the default triage (status, priority, assignee) to a test once it
 * has been associated to its story. Defaults to Done / P2 / the configured
 * assignee email, overridable via JIRA_DEFAULT_TEST_* env vars.
 */
async function applyDefaultTestTriage(
  jira: JiraConfig,
  authHeader: string,
  testKey: string,
): Promise<void> {
  console.log(
    `\n🏷️  Applying default triage to ${testKey} (priority=${DEFAULT_TEST_PRIORITY}, assignee=${DEFAULT_TEST_ASSIGNEE_EMAIL}, status=${DEFAULT_TEST_STATUS})...`,
  );

  const assigneeAccountId = await findJiraAccountIdByEmail(
    jira.baseUrl,
    authHeader,
    DEFAULT_TEST_ASSIGNEE_EMAIL,
  );

  await setTestIssuePriority(jira.baseUrl, authHeader, testKey, DEFAULT_TEST_PRIORITY);
  await assignTestIssue(jira.baseUrl, authHeader, testKey, DEFAULT_TEST_ASSIGNEE_EMAIL);

  try {
    await advanceTestIssueStatus(
      jira,
      authHeader,
      testKey,
      DEFAULT_TEST_STATUS,
      assigneeAccountId,
      DEFAULT_TEST_PRIORITY,
    );
  } catch (error) {
    // Fall back to best-effort: if the workflow shape differs from what we
    // expect, still leave priority/assignee applied rather than failing the run.
    console.warn(
      `⚠️  Could not transition ${testKey} to "${DEFAULT_TEST_STATUS}": ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function extractIssueKeys(value: unknown): string[] {
  const keys = new Set<string>();

  const visit = (node: unknown): void => {
    if (typeof node === "string") {
      const matches = node.match(ISSUE_KEY_RE);
      if (matches) {
        for (const match of matches) {
          keys.add(match);
        }
      }
      return;
    }

    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item);
      }
      return;
    }

    if (node && typeof node === "object") {
      for (const entry of Object.values(node as Record<string, unknown>)) {
        visit(entry);
      }
    }
  };

  visit(value);
  return [...keys];
}

function buildTestCaseMappings(
  scenarios: ParsedScenario[],
  importedTestKeys: string[],
): TestCaseMapping[] {
  if (scenarios.length !== importedTestKeys.length) {
    throw new Error(
      `Imported Xray test count (${importedTestKeys.length}) does not match feature scenario count (${scenarios.length}).`,
    );
  }

  return scenarios.map((scenario, index) => ({
    testCaseId: scenario.testCaseId,
    testTitle: scenario.title,
    xrayKey: importedTestKeys[index],
  }));
}

function buildXrayKeyLookup(mappings: TestCaseMapping[]): Map<string, string> {
  const lookup = new Map<string, string>();

  for (const mapping of mappings) {
    if (mapping.testCaseId) {
      lookup.set(mapping.testCaseId, mapping.xrayKey);
    }

    lookup.set(mapping.testTitle, mapping.xrayKey);
  }

  return lookup;
}

function normalizeScenarioTitle(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function resolveJunitResultsFile(): string {
  return resolve(process.cwd(), "reports", "junit", "results.xml");
}

function resolveXrayPayloadFile(): string {
  return resolve(process.cwd(), "reports", "xray", "xray-execution-payload.json");
}

function parseJunitTestResults(reportFile: string): JUnitTestCaseResult[] {
  if (!existsSync(reportFile)) {
    throw new Error(`JUnit results file not found: ${reportFile}`);
  }

  const xml = readFileSync(reportFile, "utf8");
  const results: JUnitTestCaseResult[] = [];
  const testcasePattern =
    /<testcase\b([^>]*)>([\s\S]*?)<\/testcase>|<testcase\b([^>]*)\/>/g;

  for (const match of xml.matchAll(testcasePattern)) {
    const attributes = match[1] ?? match[3] ?? "";
    const body = match[2] ?? "";
    const title = getXmlAttribute(attributes, "name") ?? "";

    if (!title) {
      continue;
    }

    const normalizedBody = body.toLowerCase();
    const status = normalizedBody.includes("<failure")
      ? "FAIL"
      : normalizedBody.includes("<error")
        ? "FAIL"
        : normalizedBody.includes("<skipped")
          ? "SKIP"
          : "PASS";

    results.push({
      testCaseId: extractTestCaseId(title),
      title,
      status,
    });
  }

  if (results.length === 0) {
    throw new Error(`No testcases were found in JUnit report: ${reportFile}`);
  }

  return results;
}

function getXmlAttribute(attributes: string, attributeName: string): string | undefined {
  const regex = new RegExp(`${attributeName}="([^"]*)"`);
  return regex.exec(attributes)?.[1];
}

function findLinkedTestKeys(storyIssue: JiraIssueDetails): string[] {
  const links = storyIssue.fields?.issuelinks ?? [];
  const linkedTests = new Set<string>();

  for (const link of links) {
    const linkType = link.type?.name?.toLowerCase();
    if (linkType !== "test") {
      continue;
    }

    const outwardIssue = link.outwardIssue?.key;
    const inwardIssue = link.inwardIssue?.key;

    if (outwardIssue) {
      linkedTests.add(outwardIssue);
    }

    if (inwardIssue) {
      linkedTests.add(inwardIssue);
    }
  }

  return [...linkedTests];
}

async function getExistingTestMappingsForStory(
  baseUrl: string,
  authHeader: string,
  storyKey: string,
  scenarios: ParsedScenario[],
): Promise<TestCaseMapping[]> {
  const storyIssue = await getJiraIssue(baseUrl, authHeader, storyKey);
  const linkedTestKeys = findLinkedTestKeys(storyIssue);

  if (linkedTestKeys.length === 0) {
    return [];
  }

  const linkedTestIssues = await Promise.all(
    linkedTestKeys.map((testKey) => getJiraIssue(baseUrl, authHeader, testKey)),
  );

  const byTitle = new Map<string, string>();

  for (const issue of linkedTestIssues) {
    const summary = issue.fields?.summary;
    if (!summary) {
      continue;
    }

    byTitle.set(normalizeScenarioTitle(summary), issue.key);
  }

  return scenarios.flatMap((scenario) => {
    const xrayKey = byTitle.get(normalizeScenarioTitle(scenario.title));
    if (!xrayKey) {
      return [];
    }

    return [
      {
        testCaseId: scenario.testCaseId,
        testTitle: scenario.title,
        xrayKey,
      },
    ];
  });
}

async function findExistingTestExecutionKey(
  baseUrl: string,
  authHeader: string,
  projectKey: string,
  storyKey: string,
  executionName: string,
): Promise<string | null> {
  const jql = `project = ${projectKey} AND issuetype = "Test Execution" AND text ~ "${storyKey}" ORDER BY created DESC`;
  const issues = await searchJiraIssues(baseUrl, authHeader, jql);
  const hydratedIssues = await Promise.all(
    issues.map(async (issue) => {
      const fullIssue = await getJiraIssue(baseUrl, authHeader, issue.key);
      return {
        key: issue.key,
        summary: normalizeScenarioTitle(fullIssue.fields?.summary ?? issue.fields?.summary ?? ""),
        status: fullIssue.fields?.status?.name?.toLowerCase() ?? "",
      };
    }),
  );

  const reusableIssue = hydratedIssues.find(
    (issue) => issue.summary === normalizeScenarioTitle(executionName),
  );

  if (reusableIssue) {
    return reusableIssue.key;
  }

  return hydratedIssues[0]?.key ?? null;
}

async function createTestExecution(
  payload: XrayExecutionPayload,
  xrayToken: string,
): Promise<{ testExecutionKey: string; id: string }> {
  const response = await fetch(XRAY_IMPORT_EXEC_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${xrayToken}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Xray test execution creation failed [${response.status}]: ${body}`,
    );
  }

  const result = (await response.json()) as {
    testExecutionKey?: string;
    id?: string;
    key?: string;
  };

  const execKey = result.testExecutionKey ?? result.key;

  if (!execKey) {
    throw new Error(
      "Xray response missing testExecutionKey: " + JSON.stringify(result),
    );
  }

  return {
    testExecutionKey: execKey,
    id: result.id ?? execKey,
  };
}

function resolveResultKeys(
  result: JUnitTestCaseResult,
  xrayKeyLookup: Map<string, string>,
): string[] {
  if (result.testCaseId) {
    const mappedKey = xrayKeyLookup.get(result.testCaseId);
    if (mappedKey) {
      return [mappedKey];
    }
  }

  return [...new Set(result.title.match(ISSUE_KEY_RE) ?? [])];
}

function normalizeXrayStatus(status: "PASS" | "FAIL" | "SKIP"): "PASSED" | "FAILED" | "SKIPPED" {
  if (status === "PASS") {
    return "PASSED";
  }

  if (status === "SKIP") {
    return "SKIPPED";
  }

  return "FAILED";
}

function buildXrayImportTests(
  junitResults: JUnitTestCaseResult[],
  xrayKeyLookup: Map<string, string>,
): Array<{ testKey: string; status: "PASSED" | "FAILED" | "SKIPPED" }> {
  const combined = new Map<string, "PASS" | "FAIL" | "SKIP">();
  const rank: Record<"PASS" | "SKIP" | "FAIL", number> = {
    PASS: 0,
    SKIP: 1,
    FAIL: 2,
  };

  for (const result of junitResults) {
    const keys = resolveResultKeys(result, xrayKeyLookup);

    for (const key of keys) {
      const current = combined.get(key);

      if (!current || rank[result.status] > rank[current]) {
        combined.set(key, result.status);
      }
    }
  }

  return [...combined.entries()].map(([testKey, status]) => ({
    testKey,
    status: normalizeXrayStatus(status),
  }));
}

function buildXrayExecutionPayload(
  executionKey: string,
  tests: Array<{ testKey: string; status: "PASSED" | "FAILED" | "SKIPPED" }>,
): XrayExecutionImportPayload {
  return {
    testExecutionKey: executionKey,
    tests,
  };
}

function resolveSpecPath(featurePath: string): string {
  const featureStem = basename(featurePath, ".feature");
  return resolve(process.cwd(), "tests", "ui", `${featureStem}.spec.ts`);
}

function runPlaywrightTests(specPath: string, grep?: string): number {
  console.log(
    `\n🎭 Running Playwright spec ${specPath}${grep ? ` with grep "${grep}"` : ""}...`,
  );

  const playwrightCli = resolve(
    process.cwd(),
    "node_modules",
    "playwright",
    "cli.js",
  );

  if (!existsSync(playwrightCli)) {
    throw new Error(`Playwright CLI not found at ${playwrightCli}`);
  }

  const junitReportFile = resolveJunitResultsFile();
  if (existsSync(junitReportFile)) {
    rmSync(junitReportFile, { force: true });
  }

  const relativeSpecPath = (relative(process.cwd(), specPath) || specPath).replace(/\\/g, "/");

  const result = spawnSync(
    process.execPath,
    [
    playwrightCli,
    "test",
    "--project=chromium",
    "--no-deps",
    "--workers=1",
    relativeSpecPath,
    ...(grep ? ["--grep", grep] : []),
    ],
    {
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
    env: {
      ...process.env,
      MTF_ROOT_URL: process.env["MTF_ROOT_URL"] || "https://workflow-builder.devtest.mrisoftware.com/workflow-builder",
      MTF_ENVIRONMENT: process.env["MTF_ENVIRONMENT"] || "dev",
    },
    },
  );

  if (result.error) {
    throw result.error;
  }

  if (result.stdout) {
    process.stdout.write(result.stdout);
  }

  if (result.stderr) {
    const trimmedStderr = result.stderr.trim();
    if (trimmedStderr) {
      console.error(trimmedStderr);
    }
  }

  return typeof result.status === "number" ? result.status : 1;
}

async function confirmPlaywrightExecution(): Promise<boolean> {
  const rl = createInterface({ input, output });

  try {
    const answer = await rl.question(
      "\nRun Playwright tests now? Type 'yes' to continue: ",
    );
    return answer.trim().toLowerCase() === "yes";
  } finally {
    rl.close();
  }
}

async function recordTestResults(
  payloadFile: string,
  xrayToken: string,
): Promise<void> {
  if (!existsSync(payloadFile)) {
    throw new Error(`Xray payload file not found: ${payloadFile}`);
  }

  const payload = JSON.parse(readFileSync(payloadFile, "utf8")) as XrayExecutionImportPayload;

  if (payload.tests.length === 0) {
    throw new Error(
      "No Xray test keys were found in the JUnit results.",
    );
  }

  const response = await fetch(XRAY_IMPORT_EXEC_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${xrayToken}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Xray results recording failed [${response.status}]: ${body}`,
    );
  }
}

async function updateTestExecutionStatus(
  jira: JiraConfig,
  authHeader: string,
  executionKey: string,
  targetStatus: string = "Done",
): Promise<void> {
  const target = targetStatus.toLowerCase();
  const issue = await getJiraIssue(jira.baseUrl, authHeader, executionKey);
  const currentIssueStatus = issue.fields?.status?.name?.toLowerCase() ?? "";

  if (currentIssueStatus === target) {
    console.log(`✅ Execution ${executionKey} is already "${targetStatus}".`);
    return;
  }

  const statusSequence =
    target === "done"
      ? ["Test Ready", "Test Complete", "Done"]
      : [targetStatus];

  const attemptedTransitions = new Set<string>();
  let currentStatus = "Unknown";

  for (let transitionCount = 0; transitionCount < 5; transitionCount += 1) {
    const transitionsResponse = await fetch(
      `${jira.baseUrl}/rest/api/3/issue/${executionKey}/transitions`,
      {
        method: "GET",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
      },
    );

    if (!transitionsResponse.ok) {
      const body = await transitionsResponse.text();
      throw new Error(
        `Could not fetch transitions for ${executionKey} [${transitionsResponse.status}]: ${body}`,
      );
    }

    const transitionsData = (await transitionsResponse.json()) as {
      transitions?: Array<{ id: string; name: string }>;
    };
    const transitions = transitionsData.transitions ?? [];

    if (transitions.length === 0) {
      throw new Error(`No Jira transitions available for ${executionKey}`);
    }

    const nextTransition = statusSequence
      .map((status) =>
        transitions.find(
          (transition) => transition.name.toLowerCase() === status.toLowerCase(),
        ),
      )
      .find(
        (transition): transition is { id: string; name: string } =>
          Boolean(transition) && !attemptedTransitions.has(transition.name),
      );

    if (!nextTransition) {
      break;
    }

    attemptedTransitions.add(nextTransition.name);

    const transitionResponse = await fetch(
      `${jira.baseUrl}/rest/api/3/issue/${executionKey}/transitions`,
      {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          transition: {
            id: nextTransition.id,
          },
        }),
      },
    );

    if (!transitionResponse.ok) {
      const body = await transitionResponse.text();
      throw new Error(
        `Transition to "${nextTransition.name}" failed [${transitionResponse.status}]: ${body}`,
      );
    }

    currentStatus = nextTransition.name;

    if (currentStatus.toLowerCase() === target) {
      return;
    }
  }

  const finalIssue = await getJiraIssue(jira.baseUrl, authHeader, executionKey);
  const finalStatus = finalIssue.fields?.status?.name?.toLowerCase() ?? "";

  if (finalStatus === target) {
    console.log(`✅ Execution ${executionKey} reached "${targetStatus}".`);
    return;
  }

  console.log(
    `ℹ️ Execution ${executionKey} remains "${finalIssue.fields?.status?.name ?? "Unknown"}" after transition attempts; continuing.`,
  );
}

function printUsage(): void {
  console.log(`
Usage:
  Full workflow:
    node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts <feature-file> [--spec <spec-file>] [--scenario <title-substring>] [--exclude-scenario <title-substring>] [--grep <pattern>] [--execution-name <name>] [--link-type <type>]

  Update linked Xray tests only (no Test Execution or Playwright run):
    node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts <feature-file> --update-existing --testcases-only

  Record results for an existing execution:
    node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts --results <executionKey> <testKey:status> ...

  Verify recorded Test Run statuses (exits non-zero on a missing run or mismatch):
    node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts --verify <executionKey> <testKey:status> ...

Examples:
  node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts testcases/instance-cancellation.feature
  node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts testcases/instance-cancellation.feature --grep "TC-WFB-101"
  node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts testcases/active-workflow-instances-analytics.feature --scenario "TC-AWB-230-" --exclude-scenario "TC-AWB-230-03" --testcases-only
  node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts testcases/workflow-import-json.feature --spec tests/ui/workflow-import.spec.ts --grep "TC-AWB-291-"
  node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts testcases/workflow-template-versioning.feature --update-existing --testcases-only
  node --experimental-strip-types --env-file=.env scripts/xray/xray-workflow.ts --results AWB-640 AWB-637:PASS AWB-638:FAIL
`);
}

async function runFullWorkflow(args: string[]): Promise<void> {
  const options = {
    featurePath: "",
    specPath: "",
    executionName: "",
    scenarioFilter: undefined as string | undefined,
    excludedScenarioFilter: undefined as string | undefined,
    grep: undefined as string | undefined,
    linkType: undefined as string | undefined,
    updateExisting: false,
    testcasesOnly: false,
    yes: false,
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];

    if (!arg.startsWith("--") && !options.featurePath) {
      options.featurePath = arg;
      continue;
    }

    if (arg === "--execution-name") {
      options.executionName = args[i + 1] ?? "";
      i += 1;
      continue;
    }

    if (arg === "--scenario") {
      options.scenarioFilter = args[i + 1] ?? "";
      i += 1;
      continue;
    }

    if (arg === "--exclude-scenario") {
      options.excludedScenarioFilter = args[i + 1] ?? "";
      i += 1;
      continue;
    }

    if (arg === "--spec") {
      options.specPath = args[i + 1] ?? "";
      i += 1;
      continue;
    }

    if (arg === "--grep") {
      options.grep = args[i + 1];
      i += 1;
      continue;
    }

    if (arg === "--link-type") {
      options.linkType = args[i + 1];
      i += 1;
      continue;
    }

    if (arg === "--update-existing") {
      options.updateExisting = true;
      continue;
    }

    if (arg === "--testcases-only") {
      options.testcasesOnly = true;
      continue;
    }

    if (arg === "--yes" || arg === "-y") {
      options.yes = true;
      continue;
    }
  }

  if (!options.featurePath) {
    printUsage();
    process.exit(1);
  }

  const featurePath = resolve(options.featurePath);
  const executionName =
    options.executionName || `${basename(options.featurePath, ".feature")} Xray Execution`;

  console.log(`\n📄  Reading feature file: ${featurePath}`);
  const content = readFileSync(featurePath, "utf-8");
  const parsedFeature = parseFeature(content);
  const { projectKey, storyKey } = parsedFeature;
  const scenarioFilter = options.scenarioFilter?.trim().toLocaleLowerCase();
  const excludedScenarioFilter = options.excludedScenarioFilter
    ?.trim()
    .toLocaleLowerCase();
  if (
    (options.scenarioFilter !== undefined && !scenarioFilter) ||
    (options.excludedScenarioFilter !== undefined && !excludedScenarioFilter)
  ) {
    throw new Error("Scenario include/exclude filters require non-empty substrings.");
  }
  const scenarios = parsedFeature.scenarios.filter((scenario) => {
    const title = scenario.title.toLocaleLowerCase();
    return (
      (!scenarioFilter || title.includes(scenarioFilter)) &&
      (!excludedScenarioFilter || !title.includes(excludedScenarioFilter))
    );
  });

  if (scenarios.length === 0) {
    throw new Error(
      scenarioFilter
        ? `No scenarios matching the requested title filters were found in feature file: ${featurePath}`
        : `No scenarios were found in feature file: ${featurePath}`,
    );
  }

  console.log(`🔑  Project key  : ${projectKey}`);
  console.log(`📋  Scenarios    : ${scenarios.length}`);
  // Test-case import and update never run Playwright, so they need no spec.
  const specPath = options.testcasesOnly
    ? ""
    : options.specPath
      ? resolve(options.specPath)
      : resolveSpecPath(featurePath);
  if (!options.testcasesOnly) {
    if (!existsSync(specPath)) {
      throw new Error(`Matching Playwright spec not found for feature: ${specPath}`);
    }
    console.log(`🧪  Playwright spec: ${specPath}`);
  }

  const jira = getJiraConfig();
  const authHeader = getBasicAuthHeader(jira.email, jira.apiToken);

  console.log("\n🔐  Authenticating with Xray Cloud...");
  const xrayToken = await getXrayToken();
  console.log("✅  Token received.");

  console.log(`\n🔎  Looking for existing Xray tests linked to ${storyKey}...`);
  const existingTestMappings = await getExistingTestMappingsForStory(
    jira.baseUrl,
    authHeader,
    storyKey,
    scenarios,
  );
  const mappingsByTitle = new Map<string, TestCaseMapping>();
  for (const mapping of existingTestMappings) {
    mappingsByTitle.set(normalizeScenarioTitle(mapping.testTitle), mapping);
  }

  const missingScenarios = scenarios.filter(
    (scenario) => !mappingsByTitle.has(normalizeScenarioTitle(scenario.title)),
  );

  let uploadedMappings: TestCaseMapping[] = [];

  if (missingScenarios.length > 0) {
    const payload = missingScenarios.map((scenario) => buildTestCase(scenario, projectKey));
    console.log(`\n🚀  Uploading ${payload.length} missing test case(s) to Xray...`);
    const uploadResult = await uploadToXray(payload, xrayToken);
    console.log(JSON.stringify(uploadResult, null, 2));

    const jobId =
      typeof uploadResult.jobId === "string" ? uploadResult.jobId : undefined;

    if (!jobId) {
      throw new Error("Xray bulk import response did not include a jobId.");
    }

    console.log(`\n⏳  Waiting for bulk import job ${jobId} to finish...`);
    const bulkStatus = await waitForBulkImportCompletion(jobId, xrayToken);
    console.log(JSON.stringify(bulkStatus, null, 2));

    const importedTestKeys = extractIssueKeys(bulkStatus.result?.issues).filter(
      (key) => key !== storyKey,
    );

    if (importedTestKeys.length === 0) {
      throw new Error(
        `No imported test keys were found in the Xray bulk import result (status: ${bulkStatus.status ?? "unknown"}).`,
      );
    }

    uploadedMappings = buildTestCaseMappings(missingScenarios, importedTestKeys);
    for (const mapping of uploadedMappings) {
      mappingsByTitle.set(normalizeScenarioTitle(mapping.testTitle), mapping);
    }

    for (const mapping of uploadedMappings) {
      await linkTestToStory(
        jira.baseUrl,
        authHeader,
        mapping.xrayKey,
        storyKey,
        "Test",
      );
      await applyDefaultTestTriage(jira, authHeader, mapping.xrayKey);
    }
  } else {
    console.log(`\n✅  Reusing existing Xray tests already linked to ${storyKey}.`);
  }

  const testCaseMappings = scenarios.map((scenario) => {
    const mapping = mappingsByTitle.get(normalizeScenarioTitle(scenario.title));
    if (!mapping) {
      throw new Error(`No Xray test found for scenario: ${scenario.title}`);
    }
    return mapping;
  });

  const importedTestKeys = testCaseMappings.map((mapping) => mapping.xrayKey);
  const xrayKeyLookup = buildXrayKeyLookup(testCaseMappings);

  if (options.updateExisting) {
    const updatePayload = scenarios.map((scenario) => {
      const mapping = mappingsByTitle.get(normalizeScenarioTitle(scenario.title));
      if (!mapping) {
        throw new Error(`No Xray test found for scenario: ${scenario.title}`);
      }
      return buildTestCase(scenario, projectKey, mapping.xrayKey);
    });

    console.log(
      `\n🔄  Updating ${updatePayload.length} linked Xray test case(s) with current Gherkin definitions...`,
    );
    const updateResult = await uploadToXray(updatePayload, xrayToken);
    const updateJobId =
      typeof updateResult.jobId === "string" ? updateResult.jobId : undefined;
    if (!updateJobId) {
      throw new Error("Xray bulk update response did not include a jobId.");
    }

    console.log(`\n⏳  Waiting for bulk update job ${updateJobId} to finish...`);
    const updateStatus = await waitForBulkImportCompletion(
      updateJobId,
      xrayToken,
    );
    console.log(JSON.stringify(updateStatus, null, 2));
  }

  if (options.testcasesOnly) {
    console.log("\n✅  Testcase import/update completed; no Test Execution was created.");
    return;
  }

  const requestedLinkType = "Test";

  const existingExecutionKey = await findExistingTestExecutionKey(
    jira.baseUrl,
    authHeader,
    projectKey,
    storyKey,
    executionName,
  );

  let executionKey = existingExecutionKey;
  if (executionKey) {
    console.log(`\n✅  Reusing existing Xray Test Execution: ${executionKey}`);
  } else {
    console.log("\n📋  Creating Xray Test Execution...");
    const executionPayload: XrayExecutionPayload = {
      info: {
        project: projectKey,
        summary: executionName,
        description: `Test execution for story ${storyKey}`,
        startDate: new Date().toISOString(),
      },
      tests: importedTestKeys.map((testKey) => ({
        testKey,
        status: "PASS",
      })),
    };

    const execution = await createTestExecution(executionPayload, xrayToken);
    executionKey = execution.testExecutionKey;
    console.log(`✅  Test Execution created: ${executionKey}`);
  }

  if (!executionKey) {
    throw new Error("Could not resolve a Test Execution key.");
  }

  const approved = options.yes || (await confirmPlaywrightExecution());
  if (!approved) {
    throw new Error("Playwright execution cancelled by user.");
  }

  console.log("\n🎭  Executing Playwright tests...");
  const playwrightExitCode = runPlaywrightTests(specPath, options.grep);
  const junitReportFile = resolveJunitResultsFile();
  if (playwrightExitCode !== 0) {
    console.warn(
      `⚠️  Playwright exited with code ${playwrightExitCode}; continuing with JUnit results from ${junitReportFile}.`,
    );
  }

  const junitResults = parseJunitTestResults(junitReportFile);
  const xrayResults = buildXrayImportTests(junitResults, xrayKeyLookup).filter(
    (result) => importedTestKeys.includes(result.testKey),
  );

  if (xrayResults.length === 0) {
    throw new Error(
      "No mapped Xray keys were found in Playwright test titles. Add a TC-* testcase id to each title so results can be mapped automatically.",
    );
  }

  console.log(`\n📋  Ensuring execution ${executionKey} is in "Test Ready"...`);
  await updateTestExecutionStatus(jira, authHeader, executionKey, "Test Ready");

  console.log("\n📝  Recording Playwright results back to Xray...");
  const xrayPayload = buildXrayExecutionPayload(executionKey, xrayResults);
  const payloadFile = resolveXrayPayloadFile();
  mkdirSync(resolve(process.cwd(), "reports", "xray"), { recursive: true });
  writeFileSync(payloadFile, JSON.stringify(xrayPayload, null, 2));
  await recordTestResults(payloadFile, xrayToken);

  console.log(`\n✅  Marking execution ${executionKey} as Done...`);
  await updateTestExecutionStatus(jira, authHeader, executionKey, "Done");

  console.log("\n✅  End-to-end Xray workflow complete.");
}

function parseResultPairs(
  resultPairs: string[],
): Array<{ testKey: string; status: "PASSED" | "FAILED" | "SKIPPED" }> {
  return resultPairs.map((pair) => {
    const [testKey, statusStr] = pair.split(":");

    if (!testKey || !statusStr) {
      throw new Error(`Invalid format: ${pair}. Use <testKey>:<status>`);
    }

    const status = statusStr.toUpperCase();
    if (status !== "PASS" && status !== "FAIL" && status !== "SKIP") {
      throw new Error(`Invalid status for ${testKey}: ${statusStr}`);
    }

    return {
      testKey,
      status: normalizeXrayStatus(status as "PASS" | "FAIL" | "SKIP"),
    };
  });
}

/** Lists each expected Test whose run is missing or has a different status. */
export function compareRunStatuses(
  expected: Map<string, string>,
  recorded: Map<string, string>,
): string[] {
  const problems: string[] = [];
  for (const [testKey, status] of expected) {
    const actual = recorded.get(testKey);
    if (!actual) {
      problems.push(`${testKey}: no Test Run in the execution`);
    } else if (actual.toUpperCase() !== status.toUpperCase()) {
      problems.push(`${testKey}: expected ${status}, recorded ${actual}`);
    }
  }
  return problems;
}

async function getExecutionRunStatuses(
  executionIssueId: string,
  xrayToken: string,
): Promise<Map<string, string>> {
  const recorded = new Map<string, string>();
  const limit = 100;

  for (let start = 0; ; start += limit) {
    const query = `query { getTestExecution(issueId: "${executionIssueId}") { testRuns(limit: ${limit}, start: ${start}) { total results { status { name } test { jira(fields: ["key"]) } } } } }`;
    const response = await fetch(XRAY_GRAPHQL_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${xrayToken}`,
      },
      body: JSON.stringify({ query }),
    });

    if (!response.ok) {
      throw new Error(`Xray GraphQL request failed [${response.status}]; results are unverified.`);
    }

    const body = (await response.json()) as {
      errors?: unknown[];
      data?: {
        getTestExecution?: {
          testRuns?: {
            total?: number;
            results?: Array<{
              status?: { name?: string };
              test?: { jira?: { key?: string } };
            }>;
          };
        } | null;
      };
    };

    if (body.errors && body.errors.length > 0) {
      throw new Error("Xray GraphQL returned errors; results are unverified.");
    }

    const testRuns = body.data?.getTestExecution?.testRuns;
    if (!testRuns) {
      throw new Error(`Xray returned no Test Execution for issue id ${executionIssueId}.`);
    }

    for (const run of testRuns.results ?? []) {
      const key = run.test?.jira?.key;
      const status = run.status?.name;
      if (key && status) {
        recorded.set(key, status);
      }
    }

    if (start + limit >= (testRuns.total ?? 0)) {
      return recorded;
    }
  }
}

async function verifyExecutionResults(args: string[]): Promise<void> {
  if (args.length < 3) {
    printUsage();
    process.exit(1);
  }

  const executionKey = args[1];
  const expected = new Map(
    parseResultPairs(args.slice(2)).map((result) => [result.testKey, result.status]),
  );

  const jira = getJiraConfig();
  const authHeader = getBasicAuthHeader(jira.email, jira.apiToken);
  const execution = await getJiraIssue(jira.baseUrl, authHeader, executionKey);
  if (!execution.id || !/^\d+$/.test(execution.id)) {
    throw new Error(`Could not resolve the Jira issue id of ${executionKey}.`);
  }

  const recorded = await getExecutionRunStatuses(execution.id, await getXrayToken());
  for (const [testKey, status] of expected) {
    console.log(`${testKey}: expected ${status}, recorded ${recorded.get(testKey) ?? "none"}`);
  }

  const problems = compareRunStatuses(expected, recorded);
  if (problems.length > 0) {
    throw new Error(`Results are unverified: ${problems.join("; ")}`);
  }

  console.log(`\n✅  All ${expected.size} result(s) verified on ${executionKey}.`);
}

async function recordExistingResults(args: string[]): Promise<void> {
  if (args.length < 3) {
    printUsage();
    process.exit(1);
  }

  const executionKey = args[1];
  const tests = parseResultPairs(args.slice(2));

  const jira = getJiraConfig();
  const authHeader = getBasicAuthHeader(jira.email, jira.apiToken);
  const xrayToken = await getXrayToken();
  const payload = buildXrayExecutionPayload(executionKey, tests);

  await updateTestExecutionStatus(jira, authHeader, executionKey, "Test Ready");
  const payloadFile = resolveXrayPayloadFile();
  mkdirSync(resolve(process.cwd(), "reports", "xray"), { recursive: true });
  writeFileSync(payloadFile, JSON.stringify(payload, null, 2));
  await recordTestResults(payloadFile, xrayToken);
  await updateTestExecutionStatus(jira, authHeader, executionKey, "Done");

  console.log(`\n✅  Results recorded for execution ${executionKey}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === "--help" || args[0] === "-h") {
    printUsage();
    return;
  }

  if (args[0] === "--results") {
    await recordExistingResults(args);
    return;
  }

  if (args[0] === "--verify") {
    await verifyExecutionResults(args);
    return;
  }

  await runFullWorkflow(args);
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n❌  Workflow failed: ${message}`);
    process.exit(1);
  });
}
