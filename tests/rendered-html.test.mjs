import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the FrameBoost phase-one experience", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>FrameBoost/);
  assert.match(html, /خصوصية بلا مساومة/);
  assert.match(html, /فيديوك لا يغادر جهازك أبدًا/);
  assert.match(html, /اختر فيديو/);
  assert.match(html, /المعالجة والتصدير وFFmpeg ليست مفعّلة/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});

test("keeps phase one honest and removes starter-only assets", async () => {
  const [page, layout, packageJson] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
  ]);

  assert.match(page, /type="file"/);
  assert.match(page, /video\/mp4,video\/quicktime,video\/webm/);
  assert.match(page, /لن يتم رفعه إلى أي خادم/);
  assert.match(layout, /lang="ar" dir="rtl"/);
  assert.match(layout, /frameboost-theme/);
  assert.match(page, /fileInputRef\.current\.value = ""/);
  assert.doesNotMatch(page, /fake|upload\(|fetch\(|FormData|SkeletonPreview/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  await assert.rejects(access(new URL("../app/_sites-preview", import.meta.url)));
});

test("ships a standalone GitHub Pages entry point", async () => {
  const indexHtml = await readFile(
    new URL("../index.html", import.meta.url),
    "utf8",
  );

  assert.match(indexHtml, /^<!doctype html>/i);
  assert.match(indexHtml, /<title>FrameBoost/);
  assert.match(indexHtml, /\.\/app\/globals\.css/);
  assert.match(indexHtml, /id="theme-toggle"/);
  assert.match(indexHtml, /id="video-file"/);
  assert.match(indexHtml, /localStorage\.setItem\("frameboost-theme"/);
  assert.doesNotMatch(indexHtml, /<script[^>]+src=/i);
});
