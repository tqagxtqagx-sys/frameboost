import assert from "node:assert/strict";
import test from "node:test";

import {
  inspectDirectRedirects,
  isBlockedAddress,
  sanitizeFilename,
  validateSourceUrl,
} from "../server/security.mjs";

const config = {
  directMediaHosts: ["media.example.com", "redirect.example.com"],
  maxRedirects: 3,
  sourceTimeoutMs: 1000,
  maxSourceBytes: 10_000,
  userAgent: "FrameBoost test",
};
const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

test("blocks private and reserved IPv4 and IPv6 ranges", () => {
  for (const address of ["127.0.0.1", "10.0.0.2", "169.254.169.254", "192.168.1.1", "::1", "fd00::1", "fe80::1"])
    assert.equal(isBlockedAddress(address), true, address);
  assert.equal(isBlockedAddress("8.8.8.8"), false);
  assert.equal(isBlockedAddress("2606:4700:4700::1111"), false);
});

test("accepts only approved web hosts and removes fragments", async () => {
  const result = await validateSourceUrl("https://media.example.com/video.mp4#secret", config, {
    lookup: publicLookup,
  });
  assert.equal(result.platform, "direct");
  assert.equal(result.url, "https://media.example.com/video.mp4");
  await assert.rejects(
    validateSourceUrl("https://evil.example/video.mp4", config, { lookup: publicLookup }),
    { code: "UNSUPPORTED_HOST" },
  );
  await assert.rejects(validateSourceUrl("file:///etc/passwd", config), { code: "UNSAFE_PROTOCOL" });
});

test("blocks credentials, unsafe ports, and private literal hosts", async () => {
  await assert.rejects(validateSourceUrl("https://user:pass@media.example.com/video.mp4", config), {
    code: "URL_CREDENTIALS_BLOCKED",
  });
  await assert.rejects(validateSourceUrl("https://media.example.com:8080/video.mp4", config), {
    code: "UNSAFE_PORT",
  });
  await assert.rejects(
    validateSourceUrl("http://127.0.0.1/video.mp4", { ...config, directMediaHosts: ["127.0.0.1"] }),
    { code: "PRIVATE_ADDRESS" },
  );
});

test("revalidates redirect targets", async () => {
  const fetchImpl = async () => new Response(null, {
    status: 302,
    headers: { location: "http://127.0.0.1/private.mp4" },
  });
  await assert.rejects(
    inspectDirectRedirects("https://redirect.example.com/video.mp4", {
      ...config,
      directMediaHosts: ["redirect.example.com", "127.0.0.1"],
    }, { lookup: publicLookup, fetchImpl }),
    { code: "PRIVATE_ADDRESS" },
  );
});

test("sanitizes filenames without directory traversal", () => {
  assert.equal(sanitizeFilename("../../my:video?.mp4"), "my-video-.mp4");
  assert.equal(sanitizeFilename(""), "frameboost-video");
});
