import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { buildServer } from "../server/app.mjs";

async function testServer() {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "frameboost-api-test-"));
  return buildServer({
    logger: false,
    production: false,
    tempRoot,
    signingSecret: "test-signing-secret-that-is-long-enough",
    frontendOrigins: ["https://tqagxtqagx-sys.github.io"],
    directMediaHosts: ["127.0.0.1"],
    cleanupIntervalMs: 60_000,
  });
}

test("health endpoint reports the backend service", async (context) => {
  const app = await testServer();
  context.after(() => app.close());
  const response = await app.inject({ method: "GET", url: "/health" });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().ok, true);
});

test("source inspection requires explicit authorization", async (context) => {
  const app = await testServer();
  context.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/v1/sources/inspect",
    payload: { url: "https://youtube.com/watch?v=test", authorizationConfirmed: false },
  });
  assert.equal(response.statusCode, 403);
  assert.equal(response.json().error.code, "DOWNLOAD_NOT_AUTHORIZED");
});

test("SSRF protection rejects localhost before media tools run", async (context) => {
  const app = await testServer();
  context.after(() => app.close());
  const response = await app.inject({
    method: "POST",
    url: "/v1/sources/inspect",
    payload: { url: "http://127.0.0.1/video.mp4", authorizationConfirmed: true },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "PRIVATE_ADDRESS");
});

test("unknown jobs and disallowed CORS origins fail visibly", async (context) => {
  const app = await testServer();
  context.after(() => app.close());
  const unknown = await app.inject({ method: "GET", url: "/v1/jobs/missing" });
  assert.equal(unknown.statusCode, 404);
  assert.equal(unknown.json().error.code, "JOB_NOT_FOUND");

  const cors = await app.inject({
    method: "GET",
    url: "/health",
    headers: { origin: "https://evil.example" },
  });
  assert.equal(cors.statusCode, 403);
  assert.equal(cors.json().error.code, "CORS_BLOCKED");
});

test("rejects a quality that was not returned by source inspection", async (context) => {
  const app = await testServer();
  context.after(() => app.close());
  app.frameboost.sources.set("source-test", {
    id: "source-test",
    ownerKey: "127.0.0.1:quality-client",
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    qualities: [{ id: "q1", width: 640, height: 360, hasAudio: false }],
    audioOptions: [{ id: "none", label: "Video only" }],
  });
  const response = await app.inject({
    method: "POST",
    url: "/v1/jobs",
    headers: { "x-frameboost-client": "quality-client" },
    payload: {
      sourceId: "source-test",
      qualityId: "invented-4k",
      audioMode: "none",
      upscale: "none",
      authorizationConfirmed: true,
    },
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "QUALITY_NOT_AVAILABLE");
});
