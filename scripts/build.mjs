import { copyFile, mkdir, readFile, rm } from "node:fs/promises";

const projectRoot = new URL("../", import.meta.url);
const outputRoot = new URL("../dist/", import.meta.url);
const outputApp = new URL("app/", outputRoot);
const files = [
  ["index.html", "index.html"],
  [".nojekyll", ".nojekyll"],
  ["app/globals.css", "app/globals.css"],
  ["app/workflow.css", "app/workflow.css"],
  ["app/video-enhancer.js", "app/video-enhancer.js"],
];

await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputApp, { recursive: true });

for (const [source, destination] of files) {
  await copyFile(new URL(source, projectRoot), new URL(destination, outputRoot));
}

const builtIndex = await readFile(new URL("index.html", outputRoot), "utf8");
for (const requiredPath of [
  "./app/globals.css",
  "./app/workflow.css",
  "./app/video-enhancer.js",
]) {
  if (!builtIndex.includes(requiredPath)) {
    throw new Error(`Production index is missing ${requiredPath}`);
  }
}

console.log(`Built ${files.length} GitHub Pages files in dist/.`);
