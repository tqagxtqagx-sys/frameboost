import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const projectFile = (path) => new URL(`../${path}`, import.meta.url);

test("ships a standalone GitHub Pages application", async () => {
  const indexHtml = await readFile(projectFile("index.html"), "utf8");

  assert.match(indexHtml, /^<!doctype html>/i);
  assert.match(indexHtml, /<title>FrameBoost/);
  assert.match(indexHtml, /\.\/app\/globals\.css/);
  assert.match(indexHtml, /\.\/app\/workflow\.css/);
  assert.match(indexHtml, /\.\/app\/video-enhancer\.js/);
  assert.doesNotMatch(indexHtml, /(?:src|href)="\/assets\//);
  assert.doesNotMatch(indexHtml, /README|codex-preview|Your site is taking shape/);
});

test("exposes the complete video workflow and honest stages", async () => {
  const indexHtml = await readFile(projectFile("index.html"), "utf8");
  const requiredIds = [
    "video-file",
    "original-preview",
    "enhance-video",
    "processing-panel",
    "progress-track",
    "cancel-processing",
    "output-preview",
    "download-output",
    "process-another",
    "compare-original",
    "compare-output",
  ];
  for (const id of requiredIds) assert.match(indexHtml, new RegExp(`id="${id}"`));

  for (const stage of [
    "Loading video",
    "Preparing processing engine",
    "Reading video information",
    "Decoding video",
    "Enhancing frames",
    "Encoding output",
    "Verifying output",
    "Preparing download",
  ]) {
    assert.match(indexHtml, new RegExp(stage));
  }
});

test("processes and encodes frames instead of returning the input", async () => {
  const source = await readFile(projectFile("app/video-enhancer.js"), "utf8");

  assert.match(source, /createWebGLEngine/);
  assert.match(source, /gl\.texImage2D/);
  assert.match(source, /new MediaRecorder/);
  assert.match(source, /state\.outputBlob = new Blob\(chunks/);
  assert.match(source, /URL\.createObjectURL\(outputBlob\)/);
  assert.match(source, /blobFingerprint\(state\.inputFile\)/);
  assert.match(source, /URL\.revokeObjectURL/);
  assert.doesNotMatch(source, /URL\.createObjectURL\(state\.inputFile\)/);
  assert.doesNotMatch(source, /URL\.createObjectURL\(inputFile\)/);
});

test("production build contains every browser runtime file", async () => {
  for (const path of [
    "dist/index.html",
    "dist/.nojekyll",
    "dist/app/globals.css",
    "dist/app/workflow.css",
    "dist/app/video-enhancer.js",
  ]) {
    await access(projectFile(path));
  }
});
