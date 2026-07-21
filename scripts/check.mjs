import { spawnSync } from "node:child_process";

const files = [
  "app/link-downloader.js",
  "scripts/build.mjs",
  "scripts/check.mjs",
  "scripts/media-integration-test.mjs",
  "server/app.mjs",
  "server/config.mjs",
  "server/index.mjs",
  "server/media.mjs",
  "server/security.mjs",
  "tests/api.test.mjs",
  "tests/media.test.mjs",
  "tests/security.test.mjs",
  "tests/static-flow.test.mjs",
];

for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) process.exit(result.status || 1);
}
