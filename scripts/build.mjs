import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";

const projectRoot = new URL("../", import.meta.url);
const outputRoot = new URL("../dist/", import.meta.url);
const outputApp = new URL("app/", outputRoot);
const files = [
  ["index.html", "index.html"],
  [".nojekyll", ".nojekyll"],
  ["app/globals.css", "app/globals.css"],
  ["app/workflow.css", "app/workflow.css"],
  ["app/link-downloader.js", "app/link-downloader.js"],
  ["app/runtime-config.js", "app/runtime-config.js"],
];

await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputApp, { recursive: true });

for (const [source, destination] of files) {
  await copyFile(new URL(source, projectRoot), new URL(destination, outputRoot));
}

if (process.env.FRAMEBOOST_API_URL) {
  const apiBaseUrl = String(process.env.FRAMEBOOST_API_URL).replace(/\/$/, "");
  await writeFile(
    new URL("app/runtime-config.js", outputRoot),
    `window.FRAMEBOOST_CONFIG = Object.freeze(${JSON.stringify({ apiBaseUrl }, null, 2)});\n`,
  );
}

const builtIndex = await readFile(new URL("index.html", outputRoot), "utf8");
for (const requiredPath of [
  "./app/globals.css",
  "./app/workflow.css",
  "./app/runtime-config.js",
  "./app/link-downloader.js",
]) {
  if (!builtIndex.includes(requiredPath)) {
    throw new Error(`Production index is missing ${requiredPath}`);
  }
}

console.log(`Built ${files.length} GitHub Pages files in dist/.`);
