import os from "node:os";
import path from "node:path";

function numberFromEnv(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function csv(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function loadConfig(overrides = {}) {
  const production = process.env.NODE_ENV === "production";
  const config = {
    production,
    host: process.env.HOST || "0.0.0.0",
    port: numberFromEnv(process.env.PORT, 8787),
    frontendOrigins: csv(
      process.env.FRAMEBOOST_ALLOWED_ORIGINS ||
        "https://tqagxtqagx-sys.github.io,http://127.0.0.1:4173,http://localhost:4173",
    ),
    directMediaHosts: csv(process.env.FRAMEBOOST_DIRECT_MEDIA_HOSTS),
    maxRedirects: numberFromEnv(process.env.FRAMEBOOST_MAX_REDIRECTS, 4),
    sourceTimeoutMs: numberFromEnv(process.env.FRAMEBOOST_SOURCE_TIMEOUT_MS, 20_000),
    commandTimeoutMs: numberFromEnv(process.env.FRAMEBOOST_COMMAND_TIMEOUT_MS, 120_000),
    maxSourceBytes: numberFromEnv(process.env.FRAMEBOOST_MAX_SOURCE_BYTES, 750 * 1024 * 1024),
    maxDurationSeconds: numberFromEnv(process.env.FRAMEBOOST_MAX_DURATION_SECONDS, 30 * 60),
    maxConcurrentJobs: numberFromEnv(process.env.FRAMEBOOST_MAX_CONCURRENT_JOBS, 2),
    maxConcurrentJobsPerClient: numberFromEnv(
      process.env.FRAMEBOOST_MAX_CONCURRENT_JOBS_PER_CLIENT,
      1,
    ),
    sourceTtlMs: numberFromEnv(process.env.FRAMEBOOST_SOURCE_TTL_MS, 30 * 60 * 1000),
    jobTtlMs: numberFromEnv(process.env.FRAMEBOOST_JOB_TTL_MS, 30 * 60 * 1000),
    downloadTtlMs: numberFromEnv(process.env.FRAMEBOOST_DOWNLOAD_TTL_MS, 15 * 60 * 1000),
    cleanupIntervalMs: numberFromEnv(process.env.FRAMEBOOST_CLEANUP_INTERVAL_MS, 60_000),
    tempRoot: process.env.FRAMEBOOST_TEMP_ROOT || path.join(os.tmpdir(), "frameboost"),
    publicBaseUrl: String(process.env.FRAMEBOOST_PUBLIC_BASE_URL || "").replace(/\/$/, ""),
    signingSecret: process.env.FRAMEBOOST_SIGNING_SECRET || "development-only-change-me",
    ffmpegBin: process.env.FFMPEG_BIN || "ffmpeg",
    ffprobeBin: process.env.FFPROBE_BIN || "ffprobe",
    ytdlpBin: process.env.YTDLP_BIN || "yt-dlp",
    userAgent: "FrameBoost/2.0 (+https://tqagxtqagx-sys.github.io/frameboost/)",
    ...overrides,
  };
  if (config.production && config.signingSecret.length < 32) {
    throw new Error("FRAMEBOOST_SIGNING_SECRET must contain at least 32 characters in production.");
  }
  return config;
}
