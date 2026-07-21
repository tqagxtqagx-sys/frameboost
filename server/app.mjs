import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";

import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";

import { loadConfig } from "./config.mjs";
import {
  downloadDirectFile,
  downloadPlatformStream,
  evenWidthForHeight,
  inspectDirect,
  inspectLocal,
  inspectPlatform,
  MediaError,
  runFfmpeg,
  verifyOutput,
} from "./media.mjs";
import {
  sanitizeFilename,
  SecurityError,
  validateSourceUrl,
} from "./security.mjs";

const ACTIVE_STATES = new Set(["queued", "running", "cancelling"]);
const UPSCALE_HEIGHTS = new Set([1080, 1440, 2160]);

function nowIso() {
  return new Date().toISOString();
}

function publicSource(source) {
  return {
    id: source.id,
    platform: source.platform,
    platformName: source.platformName,
    title: source.title,
    creator: source.creator,
    duration: source.duration,
    thumbnail: source.thumbnail,
    bestWidth: source.bestWidth,
    bestHeight: source.bestHeight,
    qualities: source.qualities.map(({ formatId: _formatId, ...quality }) => quality),
    audioOptions: source.audioOptions,
    expiresAt: source.expiresAt,
    authorizationWarning:
      "Only download and process content you own or are authorized to use. FrameBoost does not bypass access controls.",
  };
}

function publicJob(job) {
  return {
    id: job.id,
    state: job.state,
    stage: job.stage,
    stageNumber: job.stageNumber,
    percent: Math.round(job.percent * 10) / 10,
    statusMessage: job.statusMessage,
    downloadedBytes: job.downloadedBytes,
    totalBytes: job.totalBytes,
    speedBytesPerSecond: job.speedBytesPerSecond,
    elapsedSeconds: Math.max(0, (Date.now() - job.startedAt) / 1000),
    etaSeconds: job.etaSeconds,
    error: job.error,
    result: job.result,
    createdAt: job.createdAt,
    expiresAt: job.expiresAt,
  };
}

function clientKey(request) {
  const clientId = String(request.headers["x-frameboost-client"] || "").trim();
  return `${request.ip}:${clientId.slice(0, 128)}`;
}

function requireAuthorization(value) {
  if (value !== true && value !== "confirmed") {
    const error = new SecurityError(
      "DOWNLOAD_NOT_AUTHORIZED",
      "You must confirm that you own the video or have permission to download and process it.",
      403,
    );
    throw error;
  }
}

function errorPayload(error) {
  return {
    code: error.code || "INTERNAL_ERROR",
    message:
      error.userMessage ||
      (error.statusCode && error.statusCode < 500
        ? error.message
        : "The backend could not complete this request."),
  };
}

function signDownload(job, config) {
  const payload = Buffer.from(
    JSON.stringify({ jobId: job.id, expires: Date.now() + config.downloadTtlMs }),
  ).toString("base64url");
  const signature = crypto
    .createHmac("sha256", config.signingSecret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${signature}`;
}

function verifyDownloadToken(token, config) {
  const [payload, signature] = String(token || "").split(".");
  if (!payload || !signature) throw new SecurityError("INVALID_DOWNLOAD", "Invalid download link.", 403);
  const expected = crypto
    .createHmac("sha256", config.signingSecret)
    .update(payload)
    .digest("base64url");
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    throw new SecurityError("INVALID_DOWNLOAD", "Invalid download link.", 403);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    throw new SecurityError("INVALID_DOWNLOAD", "Invalid download link.", 403);
  }
  if (!parsed.jobId || Number(parsed.expires) < Date.now()) {
    throw new SecurityError("DOWNLOAD_EXPIRED", "This temporary download link has expired.", 410);
  }
  return parsed;
}

function updateJob(job, patch) {
  Object.assign(job, patch, { updatedAt: Date.now() });
}

function weightedDownloadProgress(job, progress, start, end) {
  const ratio = Math.max(0, Math.min(1, Number(progress.percent || 0) / 100));
  updateJob(job, {
    percent: start + ratio * (end - start),
    downloadedBytes: progress.downloadedBytes || 0,
    totalBytes: progress.totalBytes,
    speedBytesPerSecond: progress.speedBytesPerSecond,
    etaSeconds: progress.etaSeconds,
  });
}

async function safeRemove(target) {
  if (!target) return;
  await rm(target, { recursive: true, force: true }).catch(() => {});
}

export async function buildServer(overrides = {}) {
  const config = loadConfig(overrides);
  await mkdir(config.tempRoot, { recursive: true, mode: 0o700 });
  const staleDirectories = await readdir(config.tempRoot).catch(() => []);
  await Promise.all(
    staleDirectories
      .filter((name) => name.startsWith("job-") || name.startsWith("source-"))
      .map((name) => safeRemove(path.join(config.tempRoot, name))),
  );
  const app = Fastify({
    logger: overrides.logger ?? config.production,
    bodyLimit: Math.min(config.maxSourceBytes, 16 * 1024 * 1024),
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    routerOptions: { maxParamLength: 512 },
    trustProxy: config.production,
  });
  const sources = new Map();
  const jobs = new Map();

  await app.register(cors, {
    credentials: false,
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["content-type", "x-frameboost-client", "x-frameboost-authorization"],
    origin(origin, callback) {
      if (!origin || config.frontendOrigins.includes(origin)) callback(null, true);
      else callback(new SecurityError("CORS_BLOCKED", "This frontend origin is not approved.", 403), false);
    },
  });
  await app.register(rateLimit, {
    max: 45,
    timeWindow: "1 minute",
    errorResponseBuilder: () => ({
      error: { code: "RATE_LIMITED", message: "Too many requests. Please try again shortly." },
    }),
  });
  await app.register(multipart, {
    limits: { files: 1, fileSize: config.maxSourceBytes, fields: 4, parts: 5 },
  });

  app.setErrorHandler((error, _request, reply) => {
    const statusCode = error.statusCode || (error.code === "FST_REQ_FILE_TOO_LARGE" ? 413 : 500);
    if (statusCode >= 500) app.log.error({ err: error, code: error.code }, "FrameBoost request failed");
    reply.status(statusCode).send({ error: errorPayload(error) });
  });

  app.get("/health", async () => ({
    ok: true,
    service: "frameboost-backend",
    version: "2.0.0",
    time: nowIso(),
  }));

  app.post("/v1/sources/inspect", async (request, reply) => {
    requireAuthorization(request.body?.authorizationConfirmed);
    const urlInfo = await validateSourceUrl(request.body?.url, config);
    const inspected = urlInfo.platform === "direct"
      ? await inspectDirect(urlInfo, config)
      : await inspectPlatform(urlInfo, config);
    const id = crypto.randomUUID();
    const source = {
      ...inspected,
      id,
      url: urlInfo.url,
      finalUrl: inspected.finalUrl,
      ownerKey: clientKey(request),
      createdAt: Date.now(),
      expiresAt: new Date(Date.now() + config.sourceTtlMs).toISOString(),
    };
    sources.set(id, source);
    reply.status(201).send({ source: publicSource(source) });
  });

  app.post("/v1/sources/upload", async (request, reply) => {
    requireAuthorization(request.headers["x-frameboost-authorization"]);
    const part = await request.file();
    if (!part) throw new SecurityError("NO_FILE", "Select a local video file.");
    if (!/^video\//i.test(part.mimetype) && !/\.(mp4|mov|m4v|webm)$/i.test(part.filename)) {
      throw new SecurityError("UNSUPPORTED_FORMAT", "Select a supported local video file.");
    }
    const sourceDirectory = await mkdtemp(path.join(config.tempRoot, "source-"));
    const inputPath = path.join(sourceDirectory, "input-media");
    try {
      await pipeline(part.file, (await import("node:fs")).createWriteStream(inputPath, { flags: "wx", mode: 0o600 }));
      if (part.file.truncated) {
        throw new SecurityError("FILE_TOO_LARGE", "The uploaded file exceeds the configured size limit.", 413);
      }
      const inspected = await inspectLocal(inputPath, sanitizeFilename(part.filename), config);
      const id = crypto.randomUUID();
      const source = {
        ...inspected,
        id,
        ownerKey: clientKey(request),
        sourceDirectory,
        createdAt: Date.now(),
        expiresAt: new Date(Date.now() + config.sourceTtlMs).toISOString(),
      };
      sources.set(id, source);
      reply.status(201).send({ source: publicSource(source) });
    } catch (error) {
      await safeRemove(sourceDirectory);
      throw error;
    }
  });

  async function processJob(job, source, quality, settings) {
    const signal = job.controller.signal;
    const startedAt = Date.now();
    let inputVideo;
    let inputAudio = null;
    try {
      updateJob(job, {
        state: "running",
        stageNumber: 4,
        stage: "Preparing download",
        percent: 20,
        statusMessage: "Preparing an isolated temporary job directory.",
      });
      const jobDirectory = await mkdtemp(path.join(config.tempRoot, "job-"));
      job.jobDirectory = jobDirectory;

      updateJob(job, {
        stageNumber: 5,
        stage: "Downloading video",
        percent: 22,
        statusMessage: "Downloading the selected authorized video stream.",
      });
      if (source.platform === "local") {
        inputVideo = path.join(jobDirectory, "video-local");
        await copyFile(source.inputPath, inputVideo);
        const file = await stat(inputVideo);
        weightedDownloadProgress(
          job,
          { downloadedBytes: file.size, totalBytes: file.size, percent: 100 },
          22,
          48,
        );
      } else if (source.platform === "direct") {
        inputVideo = path.join(jobDirectory, "video-direct.mp4");
        await downloadDirectFile({
          source,
          outputPath: inputVideo,
          config,
          signal,
          onProgress: (progress) => weightedDownloadProgress(job, progress, 22, 48),
        });
      } else {
        inputVideo = await downloadPlatformStream({
          source,
          format: quality.formatId,
          outputDirectory: jobDirectory,
          prefix: "video-platform",
          config,
          signal,
          onProgress: (progress) => weightedDownloadProgress(job, progress, 22, 48),
        });
      }

      const separateAudio =
        settings.audioMode === "best" && !quality.hasAudio && source.platform !== "local" && source.platform !== "direct";
      if (separateAudio) {
        updateJob(job, {
          stageNumber: 6,
          stage: "Downloading audio when required",
          percent: 48,
          downloadedBytes: 0,
          totalBytes: null,
          statusMessage: "Downloading the best compatible audio stream.",
        });
        inputAudio = await downloadPlatformStream({
          source,
          format: "bestaudio/best",
          outputDirectory: jobDirectory,
          prefix: "audio-platform",
          config,
          signal,
          onProgress: (progress) => weightedDownloadProgress(job, progress, 48, 60),
        });
      } else {
        updateJob(job, { percent: 60, downloadedBytes: 0, totalBytes: null });
      }

      let encodingInput = inputVideo;
      if (inputAudio) {
        updateJob(job, {
          stageNumber: 7,
          stage: "Merging streams",
          percent: 60,
          statusMessage: "Merging the separate video and audio streams without shell interpolation.",
        });
        const mergedPath = path.join(jobDirectory, "merged-input.mkv");
        await runFfmpeg({
          args: [
            "-i",
            inputVideo,
            "-i",
            inputAudio,
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c",
            "copy",
            "-shortest",
            mergedPath,
          ],
          duration: source.duration,
          config,
          signal,
          onProgress: (percent) => updateJob(job, { percent: 60 + (percent / 100) * 8 }),
        });
        encodingInput = mergedPath;
      } else {
        updateJob(job, { percent: 68 });
      }

      const upscaleHeight = settings.upscale === "none" ? null : Number(settings.upscale);
      const targetHeight = upscaleHeight || quality.height;
      const targetWidth = evenWidthForHeight(quality.width, quality.height, targetHeight);
      const outputPath = path.join(jobDirectory, "frameboost-output.mp4");
      updateJob(job, {
        stageNumber: upscaleHeight ? 8 : 9,
        stage: upscaleHeight ? "Upscaling when selected" : "Encoding output",
        percent: 68,
        statusMessage: upscaleHeight
          ? `Upscaling with a Lanczos resize to ${targetHeight}p; this is not AI upscaling.`
          : "Encoding a stable MP4 output at the selected source resolution.",
      });
      const audioArguments = settings.audioMode === "none"
        ? ["-an"]
        : ["-map", "0:v:0", "-map", "0:a:0?", "-c:a", "aac", "-b:a", "192k"];
      const filterArguments = upscaleHeight
        ? ["-vf", `scale=${targetWidth}:${targetHeight}:flags=lanczos`]
        : [];
      await runFfmpeg({
        args: [
          "-i",
          encodingInput,
          ...audioArguments,
          ...filterArguments,
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-crf",
          "20",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          outputPath,
        ],
        duration: source.duration,
        config,
        signal,
        onProgress: (percent) => {
          const weighted = 68 + (percent / 100) * 24;
          updateJob(job, {
            percent: weighted,
            stageNumber: upscaleHeight && percent < 82 ? 8 : 9,
            stage: upscaleHeight && percent < 82 ? "Upscaling when selected" : "Encoding output",
          });
        },
      });

      updateJob(job, {
        stageNumber: 10,
        stage: "Verifying output",
        percent: 94,
        statusMessage: "Verifying MP4 structure, streams, duration, audio, resolution, and size.",
      });
      const verified = await verifyOutput(
        outputPath,
        {
          width: targetWidth,
          height: targetHeight,
          audioRequired: settings.audioMode === "best" && source.hasAudio,
        },
        config,
        { signal },
      );
      const outputName = `${sanitizeFilename(source.title)}-${targetHeight}p-frameboost.mp4`;
      const finalPath = path.join(jobDirectory, outputName);
      await rename(outputPath, finalPath);
      job.outputPath = finalPath;
      const token = signDownload(job, config);
      const downloadPath = `/v1/downloads/${token}`;
      updateJob(job, {
        state: "complete",
        stageNumber: 11,
        stage: "Preparing secure download",
        percent: 100,
        statusMessage: "The verified temporary download is ready.",
        etaSeconds: 0,
        speedBytesPerSecond: null,
        result: {
          platform: source.platformName,
          sourceResolution: `${source.bestWidth}×${source.bestHeight}`,
          downloadedResolution: `${quality.width}×${quality.height}`,
          finalResolution: `${verified.width}×${verified.height}`,
          upscalingUsed: Boolean(upscaleHeight),
          upscaleMethod: upscaleHeight ? "Lanczos resize (not AI)" : "None",
          duration: verified.duration,
          finalFileSize: verified.fileSize,
          processingSeconds: (Date.now() - startedAt) / 1000,
          mimeType: verified.mimeType,
          hasAudio: verified.hasAudio,
          downloadUrl: `${config.publicBaseUrl}${downloadPath}`,
          downloadExpiresAt: new Date(Date.now() + config.downloadTtlMs).toISOString(),
        },
      });
    } catch (error) {
      if (signal.aborted || error.name === "AbortError") {
        updateJob(job, {
          state: "cancelled",
          stage: "Cancelled",
          statusMessage: "The job was cancelled and temporary files are being removed.",
          error: { code: "CANCELLED", message: "The job was cancelled." },
        });
      } else {
        const normalized = errorPayload(error);
        updateJob(job, {
          state: "failed",
          stage: "Failed",
          statusMessage: normalized.message,
          error: normalized,
        });
        app.log.error({ err: error, jobId: job.id, code: normalized.code }, "FrameBoost job failed");
      }
      await safeRemove(job.jobDirectory);
      job.jobDirectory = null;
      job.outputPath = null;
    }
  }

  app.post("/v1/jobs", async (request, reply) => {
    requireAuthorization(request.body?.authorizationConfirmed);
    const source = sources.get(request.body?.sourceId);
    if (!source || Date.parse(source.expiresAt) <= Date.now()) {
      throw new SecurityError("SOURCE_EXPIRED", "The inspected source has expired. Inspect it again.", 410);
    }
    const ownerKey = clientKey(request);
    if (source.ownerKey !== ownerKey) {
      throw new SecurityError("SOURCE_ACCESS_DENIED", "This source belongs to another client session.", 403);
    }
    const quality = source.qualities.find((item) => item.id === request.body?.qualityId);
    if (!quality) throw new SecurityError("QUALITY_NOT_AVAILABLE", "The selected source quality is unavailable.");
    const audioMode = request.body?.audioMode || "best";
    if (!source.audioOptions.some((option) => option.id === audioMode)) {
      throw new SecurityError("AUDIO_NOT_AVAILABLE", "The selected audio option is unavailable.");
    }
    const upscale = request.body?.upscale || "none";
    if (upscale !== "none") {
      const target = Number(upscale);
      if (!UPSCALE_HEIGHTS.has(target) || target <= quality.height) {
        throw new SecurityError(
          "INVALID_UPSCALE",
          "Choose an upscale resolution higher than the selected source quality.",
        );
      }
    }
    const activeJobs = [...jobs.values()].filter((job) => ACTIVE_STATES.has(job.state));
    if (activeJobs.length >= config.maxConcurrentJobs) {
      throw new SecurityError("JOB_LIMIT_REACHED", "The backend is at its concurrent job limit.", 429);
    }
    if (activeJobs.filter((job) => job.ownerKey === ownerKey).length >= config.maxConcurrentJobsPerClient) {
      throw new SecurityError("CLIENT_JOB_LIMIT", "You already have an active processing job.", 429);
    }

    const id = crypto.randomUUID();
    const job = {
      id,
      ownerKey,
      state: "queued",
      stageNumber: 4,
      stage: "Preparing download",
      percent: 20,
      statusMessage: "The job is queued.",
      downloadedBytes: 0,
      totalBytes: null,
      speedBytesPerSecond: null,
      etaSeconds: null,
      error: null,
      result: null,
      controller: new AbortController(),
      createdAt: nowIso(),
      startedAt: Date.now(),
      updatedAt: Date.now(),
      expiresAt: new Date(Date.now() + config.jobTtlMs).toISOString(),
      jobDirectory: null,
      outputPath: null,
    };
    jobs.set(id, job);
    void processJob(job, source, quality, { audioMode, upscale });
    reply.status(202).send({ job: publicJob(job) });
  });

  app.get("/v1/jobs/:jobId", async (request) => {
    const job = jobs.get(request.params.jobId);
    if (!job) throw new SecurityError("JOB_NOT_FOUND", "The processing job was not found.", 404);
    if (job.ownerKey !== clientKey(request)) {
      throw new SecurityError("JOB_ACCESS_DENIED", "This job belongs to another client session.", 403);
    }
    return { job: publicJob(job) };
  });

  app.delete("/v1/jobs/:jobId", async (request, reply) => {
    const job = jobs.get(request.params.jobId);
    if (!job) throw new SecurityError("JOB_NOT_FOUND", "The processing job was not found.", 404);
    if (job.ownerKey !== clientKey(request)) {
      throw new SecurityError("JOB_ACCESS_DENIED", "This job belongs to another client session.", 403);
    }
    if (ACTIVE_STATES.has(job.state)) {
      updateJob(job, { state: "cancelling", statusMessage: "Stopping the active media tools…" });
      job.controller.abort();
    }
    reply.status(202).send({ job: publicJob(job) });
  });

  app.get("/v1/downloads/:token", async (request, reply) => {
    const payload = verifyDownloadToken(request.params.token, config);
    const job = jobs.get(payload.jobId);
    if (!job || job.state !== "complete" || !job.outputPath) {
      throw new SecurityError("DOWNLOAD_UNAVAILABLE", "The temporary output is no longer available.", 410);
    }
    const file = await stat(job.outputPath).catch(() => null);
    if (!file?.size) throw new SecurityError("DOWNLOAD_UNAVAILABLE", "The output file is unavailable.", 410);
    const safeName = path.basename(job.outputPath).replace(/["\r\n]/g, "-");
    const preview = request.query?.preview === "1";
    const range = request.headers.range;
    reply
      .header("content-type", "video/mp4")
      .header("accept-ranges", "bytes")
      .header("cache-control", "private, no-store")
      .header("content-disposition", `${preview ? "inline" : "attachment"}; filename="${safeName}"`);

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) return reply.status(416).header("content-range", `bytes */${file.size}`).send();
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), file.size - 1) : file.size - 1;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= file.size) {
        return reply.status(416).header("content-range", `bytes */${file.size}`).send();
      }
      reply
        .status(206)
        .header("content-range", `bytes ${start}-${end}/${file.size}`)
        .header("content-length", String(end - start + 1));
      return reply.send(createReadStream(job.outputPath, { start, end }));
    }
    reply.header("content-length", String(file.size));
    return reply.send(createReadStream(job.outputPath));
  });

  const cleanupTimer = setInterval(async () => {
    const time = Date.now();
    for (const [id, source] of sources) {
      if (Date.parse(source.expiresAt) <= time) {
        if (source.sourceDirectory) await safeRemove(source.sourceDirectory);
        sources.delete(id);
      }
    }
    for (const [id, job] of jobs) {
      if (Date.parse(job.expiresAt) <= time && !ACTIVE_STATES.has(job.state)) {
        await safeRemove(job.jobDirectory);
        jobs.delete(id);
      }
    }
  }, config.cleanupIntervalMs);
  cleanupTimer.unref();

  app.addHook("onClose", async () => {
    clearInterval(cleanupTimer);
    for (const job of jobs.values()) job.controller.abort();
    const directories = await readdir(config.tempRoot).catch(() => []);
    await Promise.all(
      directories
        .filter((name) => name.startsWith("job-") || name.startsWith("source-"))
        .map((name) => safeRemove(path.join(config.tempRoot, name))),
    );
  });

  app.decorate("frameboost", { config, sources, jobs });
  return app;
}
