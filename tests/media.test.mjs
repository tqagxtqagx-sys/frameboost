import assert from "node:assert/strict";
import test from "node:test";

import { runProcess } from "../server/media.mjs";

test("terminates media commands that exceed the backend timeout", async () => {
  await assert.rejects(
    runProcess(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { timeoutMs: 40 }),
    { code: "BACKEND_TIMEOUT", statusCode: 504 },
  );
});

test("cancels active media commands through AbortSignal", async () => {
  const controller = new AbortController();
  const operation = runProcess(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], {
    timeoutMs: 10_000,
    signal: controller.signal,
  });
  controller.abort();
  await assert.rejects(operation, { name: "AbortError" });
});
