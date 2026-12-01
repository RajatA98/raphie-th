import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fetchCompanyAnalysis } from "../src/helper/client.js";

delete process.env.HELPER_FIXTURE;

const response = (status, body = {}) => ({
  status,
  json: async () => body,
});

const options = (fetcher, extra = {}) => ({
  fetch: fetcher,
  sleep: async () => {},
  random: () => 0.5,
  now: () => 0,
  ...extra,
});

describe("helper client", () => {
  test("retries transient HTTP failures and normalizes a later success", async () => {
    let calls = 0;
    const replies = [response(503), response(503), response(200, { confidence: 0.9 })];
    const result = await fetchCompanyAnalysis("Northstar", options(async () => replies[calls++]));

    assert.equal(result.status, "ok");
    assert.equal(result.attempts, 3);
    assert.equal(result.fields.confidence, 0.9);
  });

  test("returns unavailable after three 503 responses", async () => {
    let calls = 0;
    const result = await fetchCompanyAnalysis("Northstar", options(async () => {
      calls += 1;
      return response(503);
    }));

    assert.deepEqual(result, {
      status: "unavailable",
      reason: "HTTP 503 after 3 attempts",
      attempts: 3,
    });
    assert.equal(calls, 3);
  });

  test("returns the HTTP status for non-retryable 400 and 404 responses", async () => {
    for (const status of [400, 404]) {
      let calls = 0;
      const result = await fetchCompanyAnalysis("Northstar", options(async () => {
        calls += 1;
        return response(status);
      }));

      assert.equal(result.status, "unavailable");
      assert.match(result.reason, new RegExp(`HTTP ${status}`));
      assert.equal(result.attempts, 1);
      assert.equal(calls, 1);
    }
  });

  test("retries 408 and 429 responses", async () => {
    for (const status of [408, 429]) {
      let calls = 0;
      const result = await fetchCompanyAnalysis("Northstar", options(async () => {
        calls += 1;
        return calls === 1 ? response(status) : response(200, {});
      }));

      assert.equal(result.status, "ok");
      assert.equal(result.attempts, 2);
    }
  });

  test("retries request timeouts and network errors", async () => {
    const errors = [
      Object.assign(new Error("late"), { name: "TimeoutError" }),
      new TypeError("offline"),
    ];

    for (const error of errors) {
      let calls = 0;
      const result = await fetchCompanyAnalysis("Northstar", options(async () => {
        calls += 1;
        if (calls === 1) throw error;
        return response(200, {});
      }));

      assert.equal(result.status, "ok");
      assert.equal(result.attempts, 2);
    }
  });

  test("retries a timeout while reading a successful response body", async () => {
    for (const name of ["TimeoutError", "AbortError"]) {
      let calls = 0;
      const result = await fetchCompanyAnalysis("Northstar", options(async () => {
        calls += 1;
        if (calls === 1) {
          return { status: 200, json: async () => {
            throw Object.assign(new Error("body timed out"), { name });
          } };
        }
        return response(200, {});
      }));

      assert.equal(result.status, "ok");
      assert.equal(result.attempts, 2);
    }
  });

  test("retries a TypeError while reading a successful response body", async () => {
    let calls = 0;
    const result = await fetchCompanyAnalysis("Northstar", options(async () => {
      calls += 1;
      if (calls === 1) {
        return { status: 200, json: async () => { throw new TypeError("terminated"); } };
      }
      return response(200, {});
    }));

    assert.equal(result.status, "ok");
    assert.equal(result.attempts, 2);
  });

  test("does not retry a plain request error", async () => {
    let calls = 0;
    const result = await fetchCompanyAnalysis("Northstar", options(async () => {
      calls += 1;
      throw new Error("unexpected failure");
    }));

    assert.deepEqual(result, {
      status: "unavailable",
      reason: "request failed after 1 attempt",
      attempts: 1,
    });
    assert.equal(calls, 1);
  });

  test("retries a 500 response", async () => {
    let calls = 0;
    const result = await fetchCompanyAnalysis("Northstar", options(async () => {
      calls += 1;
      return calls === 1 ? response(500) : response(200, {});
    }));

    assert.equal(result.status, "ok");
    assert.equal(result.attempts, 2);
  });

  test("returns specific invalid-shape reasons for null and string JSON", async () => {
    for (const body of [null, "not an object"]) {
      const result = await fetchCompanyAnalysis(
        "Northstar",
        options(async () => response(200, body)),
      );

      assert.equal(result.status, "unavailable");
      assert.equal(result.reason, "invalid response shape");
      assert.equal(result.attempts, 1);
    }
  });

  test("does not retry malformed JSON or a non-object JSON body", async () => {
    const cases = [
      { reason: "invalid JSON response", json: async () => { throw new SyntaxError("bad JSON"); } },
      { reason: "invalid response shape", json: async () => [] },
    ];

    for (const body of cases) {
      let calls = 0;
      const result = await fetchCompanyAnalysis("Northstar", options(async () => {
        calls += 1;
        return { status: 200, json: body.json };
      }));

      assert.equal(result.status, "unavailable");
      assert.equal(result.reason, body.reason);
      assert.equal(result.attempts, 1);
      assert.equal(calls, 1);
    }
  });

  test("shortens an attempt timeout to the remaining total budget", async () => {
    const timeoutLengths = [];
    let time = 0;
    await fetchCompanyAnalysis("Northstar", options(async (_url, init) => {
      if (time === 0) {
        time = 8600;
        return response(503);
      }
      assert.ok(init.signal);
      return response(200, {});
    }, {
      now: () => time,
      createTimeout: ms => {
        timeoutLengths.push(ms);
        return AbortSignal.timeout(ms);
      },
    }));

    assert.deepEqual(timeoutLengths, [5000, 3400]);
  });

  test("never starts an attempt beyond the deadline and preserves the last failure", async () => {
    let time = 0;
    let calls = 0;
    const result = await fetchCompanyAnalysis("Northstar", options(async () => {
      calls += 1;
      time = 12000;
      return response(503);
    }, { now: () => time }));

    assert.equal(result.status, "unavailable");
    assert.equal(result.reason, "HTTP 503; gave up at the 12s deadline after 1 attempt");
    assert.equal(result.attempts, 1);
    assert.equal(calls, 1);
  });

  test("checks the deadline again after sleeping", async () => {
    let time = 0;
    let calls = 0;
    const result = await fetchCompanyAnalysis("Northstar", options(async () => {
      calls += 1;
      return response(503);
    }, {
      now: () => time,
      sleep: async () => { time = 12000; },
    }));

    assert.equal(result.attempts, 1);
    assert.equal(calls, 1);
    assert.match(result.reason, /HTTP 503; gave up at the .* deadline after 1 attempt/);
  });

  test("ignores a rejected injected sleep", async () => {
    let calls = 0;
    const result = await fetchCompanyAnalysis("Northstar", options(async () => {
      calls += 1;
      return response(503);
    }, { sleep: async () => { throw new Error("sleep failed"); } }));

    assert.equal(result.status, "unavailable");
    assert.equal(calls, 3);
  });

  test("uses the full-jitter delay formula", async () => {
    const delays = [];
    let calls = 0;
    await fetchCompanyAnalysis("Northstar", options(async () => {
      calls += 1;
      return response(503);
    }, {
      random: () => 0.25,
      sleep: async ms => delays.push(ms),
    }));

    assert.deepEqual(delays, [75, 150]);
    assert.equal(calls, 3);
  });

  test("reports unknown fixture values by name", async () => {
    const result = await fetchCompanyAnalysis("Northstar", { fixture: "bogus" });

    assert.equal(result.status, "unavailable");
    assert.match(result.reason, /bogus/);
  });

  test("loads high, medium, and low fixtures without fetching", async () => {
    for (const fixture of ["high", "medium", "low"]) {
      const result = await fetchCompanyAnalysis("Northstar", {
        fixture,
        fetch: () => assert.fail("fixture mode must not fetch"),
      });

      assert.equal(result.status, "ok");
      assert.equal(result.attempts, 0);
    }
  });

  test("runs the down fixture instantly without injected sleep", async () => {
    const result = await fetchCompanyAnalysis("Northstar", { fixture: "down" });

    assert.equal(result.status, "unavailable");
    assert.equal(result.attempts, 3);
    assert.equal(result.reason, "HTTP 503 after 3 attempts");
  });
});
