import { readFile } from "node:fs/promises";
import { normalizeHelperResponse } from "./normalize.js";

const MAX_ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 5000;
const TOTAL_BUDGET_MS = 12000;
const BASE_BACKOFF_MS = 300;
const MAX_BACKOFF_MS = 2000;
const DEFAULT_URL = "https://code-challenge-basic-463015353641.us-central1.run.app/"
  + "company-analysis";
const FIXTURE_DIRECTORY = new URL("../../fixtures/helper/", import.meta.url);

const sleepDefault = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeoutDefault = ms => AbortSignal.timeout(ms);

function unavailable(reason, attempts) {
  return { status: "unavailable", reason, attempts };
}

function isTimeout(error) {
  return error?.name === "TimeoutError" || error?.name === "AbortError";
}

function attemptLabel(attempts) {
  return `${attempts} attempt${attempts === 1 ? "" : "s"}`;
}

function deadlineReason(lastReason, attempts) {
  if (attempts === 0) return "overall deadline exceeded";
  const seconds = TOTAL_BUDGET_MS / 1000;
  return `${lastReason}; gave up at the ${seconds}s deadline after ${attemptLabel(attempts)}`;
}

async function loadFixture(fixture) {
  try {
    const path = new URL(`${fixture}.json`, FIXTURE_DIRECTORY);
    const contents = await readFile(path, "utf8");
    return normalizeHelperResponse(JSON.parse(contents));
  } catch {
    return null;
  }
}

function fixtureFailure(fixture) {
  if (!["high", "medium", "low", "down"].includes(fixture)) {
    return unavailable(`unknown fixture "${fixture}"`, 0);
  }
  return null;
}

function fixtureResult(fields) {
  if (fields) return { status: "ok", fields, attempts: 0 };
  return unavailable("could not read fixture", 0);
}

function failureForResponse(status, attempt) {
  const reason = `HTTP ${status}`;
  const retryable = status === 408 || status === 429 || (status >= 500 && status <= 599);
  if (retryable) return { retryable: true, reason };
  return { retryable: false, reason: `${reason} after ${attemptLabel(attempt)}` };
}

function failureForError(error, attempt) {
  const reason = isTimeout(error)
    ? "timed out"
    : error instanceof TypeError
      ? "network error"
      : "request failed";
  const retryable = isTimeout(error) || error instanceof TypeError;
  return {
    retryable,
    reason: retryable ? reason : `${reason} after ${attemptLabel(attempt)}`,
  };
}

function isObjectResponse(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readSuccessfulResponse(response, attempt) {
  let raw;
  try {
    raw = await response.json();
  } catch (error) {
    // Only malformed JSON is fixed by the server response; body network errors can recover.
    if (error instanceof SyntaxError) {
      return unavailable("invalid JSON response", attempt);
    }
    throw error;
  }

  if (!isObjectResponse(raw)) return unavailable("invalid response shape", attempt);
  const fields = normalizeHelperResponse(raw);
  if (!fields) return unavailable("invalid response shape", attempt);
  return { status: "ok", fields, attempts: attempt };
}

export async function fetchCompanyAnalysis(companyName, options = {}) {
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const fixture = options.fixture ?? process.env.HELPER_FIXTURE;
  let fetcher = options.fetch ?? globalThis.fetch;
  let sleep = options.sleep ?? sleepDefault;
  const createTimeout = options.createTimeout ?? timeoutDefault;
  const url = options.url ?? process.env.HELPER_URL ?? DEFAULT_URL;

  if (fixture) {
    const invalidFixture = fixtureFailure(fixture);
    if (invalidFixture) return invalidFixture;

    if (fixture !== "down") {
      const fields = await loadFixture(fixture);
      return fixtureResult(fields);
    }

    // Down mode runs the production retry loop, with a fake 503 service and no waiting.
    fetcher = async () => ({ status: 503 });
    sleep = async () => {};
  }

  const deadline = now() + TOTAL_BUDGET_MS;
  let lastReason = "request failed";
  let attempts = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const remaining = deadline - now();
    if (remaining <= 0) return unavailable(deadlineReason(lastReason, attempts), attempts);

    attempts = attempt;
    // Shorten each attempt so it cannot outlive the total request budget.
    const timeout = Math.floor(Math.min(ATTEMPT_TIMEOUT_MS, remaining));

    try {
      const response = await fetcher(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: companyName }),
        // Each attempt must stop within the total request budget.
        signal: createTimeout(timeout),
      });

      if (response.status === 200) {
        // The service answered, so retrying malformed JSON will not repair its response shape.
        return await readSuccessfulResponse(response, attempt);
      }

      // Retry 408, 429, 5xx, and network failures because a later request may succeed.
      // A 400 or 404 will fail the same way again, so those stop immediately.
      const failure = failureForResponse(response.status, attempt);
      if (!failure.retryable) return unavailable(failure.reason, attempt);
      lastReason = failure.reason;
    } catch (error) {
      const failure = failureForError(error, attempt);
      if (!failure.retryable) return unavailable(failure.reason, attempt);
      lastReason = failure.reason;
    }

    if (attempt === MAX_ATTEMPTS) break;

    // Full jitter spreads retries across the whole backoff window during service outages.
    const backoffLimit = Math.min(
      MAX_BACKOFF_MS,
      BASE_BACKOFF_MS * 2 ** (attempt - 1),
    );
    const delay = random() * backoffLimit;
    const timeLeft = deadline - now();

    if (timeLeft <= 0 || delay >= timeLeft) {
      return unavailable(deadlineReason(lastReason, attempts), attempts);
    }

    try {
      await sleep(delay);
    } catch {
      // A failed wait should not prevent the bounded retry loop from continuing.
    }
  }

  return unavailable(`${lastReason} after ${MAX_ATTEMPTS} attempts`, attempts);
}
