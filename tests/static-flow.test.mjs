import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const projectFile = (file) => new URL(`../${file}`, import.meta.url);

test("ships a base-path-safe GitHub Pages frontend", async () => {
  const html = await readFile(projectFile("index.html"), "utf8");
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /\.\/app\/runtime-config\.js/);
  assert.match(html, /\.\/app\/link-downloader\.js/);
  assert.doesNotMatch(html, /(?:src|href)="\/assets\//);
  assert.doesNotMatch(html, /README|Your site is taking shape/);
});

test("requires authorization and exposes real source choices", async () => {
  const html = await readFile(projectFile("index.html"), "utf8");
  for (const id of [
    "video-url",
    "authorization-confirmed",
    "inspect-link",
    "local-video",
    "quality-options",
    "audio-option",
    "upscale-option",
    "start-job",
    "cancel-job",
    "download-output",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(html, /I own this video or have permission to download and process it\./);
  assert.match(html, /not AI Upscaling/i);
});

test("shows every required backend processing stage", async () => {
  const html = await readFile(projectFile("index.html"), "utf8");
  for (const stage of [
    "Validating link",
    "Checking authorization and source support",
    "Fetching video information",
    "Preparing download",
    "Downloading video",
    "Downloading audio when required",
    "Merging streams",
    "Upscaling when selected",
    "Encoding output",
    "Verifying output",
    "Preparing secure download",
  ]) assert.match(html, new RegExp(stage));
});

test("frontend progress is rendered from backend job state", async () => {
  const source = await readFile(projectFile("app/link-downloader.js"), "utf8");
  assert.match(source, /payload\.job/);
  assert.match(source, /job\.downloadedBytes/);
  assert.match(source, /job\.speedBytesPerSecond/);
  assert.match(source, /DELETE/);
  assert.doesNotMatch(source, /Math\.random\(\).*percent|fakeProgress|simulateProgress/i);
});

test("backend uses safe process arguments, FFmpeg verification, and signed downloads", async () => {
  const app = await readFile(projectFile("server/app.mjs"), "utf8");
  const media = await readFile(projectFile("server/media.mjs"), "utf8");
  const security = await readFile(projectFile("server/security.mjs"), "utf8");
  assert.match(media, /shell: false/);
  assert.match(media, /ffprobeJson/);
  assert.match(app, /createHmac\("sha256"/);
  assert.match(app, /verifyOutput/);
  assert.match(app, /safeRemove/);
  assert.match(security, /PRIVATE_ADDRESS/);
  assert.match(security, /UNSAFE_REDIRECT/);
});

test("production build contains all frontend runtime files", async () => {
  for (const file of [
    "dist/index.html",
    "dist/.nojekyll",
    "dist/app/globals.css",
    "dist/app/workflow.css",
    "dist/app/runtime-config.js",
    "dist/app/link-downloader.js",
  ]) await access(projectFile(file));
});
