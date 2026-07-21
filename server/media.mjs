import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { inspectDirectRedirects, SecurityError } from "./security.mjs";

export class MediaError extends Error {
  constructor(code, message, statusCode = 422, technicalMessage = message) {
    super(technicalMessage);
    this.name = "MediaError";
    this.code = code;
    this.userMessage = message;
    this.statusCode = statusCode;
  }
}

function abortError() {
  const error = new Error("The operation was cancelled.");
  error.name = "AbortError";
  return error;
}

export function runProcess(binary, args, options = {}) {
  const {
    signal,
    timeoutMs = 120_000,
    onStdout,
    onStderr,
    maxOutputBytes = 10 * 1024 * 1024,
    cwd,
  } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(binary, args, {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const finish = (action, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      action(value);
    };
    const terminate = () => {
      if (!child.killed) child.kill("SIGTERM");
      setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      }, 1500).unref();
    };
    const onAbort = () => {
      terminate();
      finish(reject, abortError());
    };
    const timeout = setTimeout(() => {
      terminate();
      finish(
        reject,
        new MediaError("BACKEND_TIMEOUT", "The media operation exceeded its time limit.", 504),
      );
    }, timeoutMs);
    timeout.unref();

    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout = (stdout + chunk).slice(-maxOutputBytes);
      onStdout?.(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-maxOutputBytes);
      onStderr?.(chunk);
    });
    child.on("error", (error) => {
      const code = error.code === "ENOENT" ? "PROCESSING_ENGINE_UNAVAILABLE" : "PROCESS_START_FAILED";
      finish(
        reject,
        new MediaError(code, "The backend media engine is unavailable.", 503, error.message),
      );
    });
    child.on("close", (code, childSignal) => {
      if (settled) return;
      if (code === 0) finish(resolve, { stdout, stderr, code });
      else {
        finish(
          reject,
          new MediaError(
            "PROCESS_FAILED",
            "The media tool could not complete this operation.",
            422,
            `${binary} exited with ${code ?? childSignal}: ${stderr.slice(-3000)}`,
          ),
        );
      }
    });
  });
}

export async function ffprobeJson(input, config, options = {}) {
  const args = [
    "-v",
    "error",
    "-show_format",
    "-show_streams",
    "-of",
    "json",
    input,
  ];
  let result;
  try {
    result = await runProcess(config.ffprobeBin, args, {
      signal: options.signal,
      timeoutMs: options.timeoutMs || config.commandTimeoutMs,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new MediaError(
      "INVALID_MEDIA",
      "The video could not be opened or validated.",
      422,
      error.message,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new MediaError("INVALID_MEDIA", "The media validator returned invalid information.");
  }
  const video = parsed.streams?.find((stream) => stream.codec_type === "video");
  const audio = parsed.streams?.find((stream) => stream.codec_type === "audio");
  const duration = Number(parsed.format?.duration || video?.duration || 0);
  const size = Number(parsed.format?.size || 0);
  if (!video || !video.width || !video.height || !Number.isFinite(duration) || duration <= 0) {
    throw new MediaError("INVALID_MEDIA", "The source does not contain a valid video stream.");
  }
  return {
    raw: parsed,
    width: Number(video.width),
    height: Number(video.height),
    duration,
    size: Number.isFinite(size) ? size : 0,
    hasAudio: Boolean(audio),
    videoCodec: video.codec_name || "unknown",
    audioCodec: audio?.codec_name || null,
    formatName: parsed.format?.format_name || "unknown",
  };
}

function platformDisplayName(platform) {
  return { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" }[platform] || "Direct video";
}

function mapPlatformError(error) {
  const message = error.message || "";
  if (/DRM|copyright|protected/i.test(message)) {
    return new MediaError("DRM_OR_PROTECTED", "This protected or DRM-controlled video cannot be downloaded.", 403, message);
  }
  if (/private|members-only|friends-only/i.test(message)) {
    return new MediaError("PRIVATE_VIDEO", "This video is private or access-restricted.", 403, message);
  }
  if (/login|sign in|cookies/i.test(message)) {
    return new MediaError("LOGIN_REQUIRED", "This video requires login, which FrameBoost does not bypass.", 403, message);
  }
  if (/geo|region|country/i.test(message)) {
    return new MediaError("REGION_RESTRICTED", "This video is unavailable in the backend region.", 451, message);
  }
  if (/unsupported url|no suitable extractor/i.test(message)) {
    return new MediaError("PLATFORM_UNSUPPORTED", "This platform link is not technically supported.", 422, message);
  }
  if (/unavailable|removed|not available/i.test(message)) {
    return new MediaError("VIDEO_UNAVAILABLE", "The video is unavailable or has been removed.", 404, message);
  }
  return new MediaError("NO_DOWNLOADABLE_MEDIA", "No permitted downloadable media was found for this link.", 422, message);
}

export async function inspectPlatform(urlInfo, config, options = {}) {
  const args = [
    "--ignore-config",
    "--no-playlist",
    "--no-warnings",
    "--dump-single-json",
    "--skip-download",
    "--socket-timeout",
    String(Math.ceil(config.sourceTimeoutMs / 1000)),
    "--retries",
    "1",
    urlInfo.url,
  ];
  let result;
  try {
    result = await runProcess(config.ytdlpBin, args, {
      signal: options.signal,
      timeoutMs: config.commandTimeoutMs,
      maxOutputBytes: 16 * 1024 * 1024,
    });
  } catch (error) {
    if (error.name === "AbortError" || error.code === "PROCESSING_ENGINE_UNAVAILABLE") throw error;
    throw mapPlatformError(error);
  }

  let info;
  try {
    info = JSON.parse(result.stdout);
  } catch {
    throw new MediaError("INVALID_SOURCE_METADATA", "The platform returned invalid video information.");
  }
  const duration = Number(info.duration || 0);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new MediaError("INVALID_SOURCE_METADATA", "The video duration could not be read.");
  }
  if (duration > config.maxDurationSeconds) {
    throw new MediaError("VIDEO_TOO_LONG", "The video exceeds the configured duration limit.", 413);
  }

  const formats = Array.isArray(info.formats) ? info.formats : [];
  const videoFormats = formats.filter(
    (format) => format.format_id && format.vcodec && format.vcodec !== "none" && Number(format.height) > 0,
  );
  if (!videoFormats.length) {
    throw new MediaError("NO_DOWNLOADABLE_MEDIA", "No permitted downloadable video formats were found.");
  }
  const grouped = new Map();
  for (const format of videoFormats) {
    const height = Number(format.height);
    const existing = grouped.get(height);
    const score =
      (format.ext === "mp4" ? 10_000 : 0) +
      (format.acodec && format.acodec !== "none" ? 2_000 : 0) +
      Number(format.tbr || 0);
    if (!existing || score > existing.score) grouped.set(height, { format, score });
  }
  const qualities = [...grouped.entries()]
    .sort(([a], [b]) => a - b)
    .map(([height, { format }], index) => ({
      id: `q${index + 1}`,
      formatId: String(format.format_id),
      width: Number(format.width || Math.round((height * 16) / 9)),
      height,
      label: height >= 2160 ? "2160p / 4K" : `${height}p`,
      extension: format.ext || "unknown",
      hasAudio: Boolean(format.acodec && format.acodec !== "none"),
      estimatedBytes: Number(format.filesize || format.filesize_approx || 0) || null,
    }));
  const audioFormats = formats.filter(
    (format) => format.format_id && format.acodec && format.acodec !== "none" && (!format.vcodec || format.vcodec === "none"),
  );
  const sourceHasAudio = audioFormats.length > 0 || qualities.some((quality) => quality.hasAudio);
  const bestQuality = qualities.reduce((best, quality) =>
    quality.width * quality.height > best.width * best.height ? quality : best,
  );
  return {
    platform: urlInfo.platform,
    platformName: platformDisplayName(urlInfo.platform),
    title: info.title || "Untitled video",
    creator: info.uploader || info.channel || info.creator || null,
    duration,
    thumbnail: /^https?:\/\//i.test(info.thumbnail || "") ? info.thumbnail : null,
    qualities,
    audioOptions: [
      ...(sourceHasAudio ? [{ id: "best", label: "Best compatible audio", available: true }] : []),
      { id: "none", label: "Video only", available: true },
    ],
    bestWidth: bestQuality.width,
    bestHeight: bestQuality.height,
    hasAudio: sourceHasAudio,
  };
}

export async function inspectDirect(urlInfo, config, options = {}) {
  const inspected = await inspectDirectRedirects(urlInfo.url, config, options);
  const media = await ffprobeJson(inspected.url, config, {
    signal: options.signal,
    timeoutMs: config.commandTimeoutMs,
  });
  if (media.duration > config.maxDurationSeconds) {
    throw new MediaError("VIDEO_TOO_LONG", "The video exceeds the configured duration limit.", 413);
  }
  const estimatedBytes = inspected.contentLength || media.size || null;
  return {
    finalUrl: inspected.url,
    platform: "direct",
    platformName: "Direct video",
    title: path.basename(new URL(inspected.url).pathname) || "Direct video",
    creator: new URL(inspected.url).hostname,
    duration: media.duration,
    thumbnail: null,
    qualities: [
      {
        id: "q1",
        formatId: null,
        width: media.width,
        height: media.height,
        label: `${media.height}p`,
        extension: "mp4",
        hasAudio: media.hasAudio,
        estimatedBytes,
      },
    ],
    audioOptions: [
      ...(media.hasAudio ? [{ id: "best", label: "Source audio", available: true }] : []),
      { id: "none", label: "Video only", available: true },
    ],
    bestWidth: media.width,
    bestHeight: media.height,
    hasAudio: media.hasAudio,
    estimatedBytes,
  };
}

export async function inspectLocal(inputPath, originalName, config, options = {}) {
  const media = await ffprobeJson(inputPath, config, { signal: options.signal });
  if (media.duration > config.maxDurationSeconds) {
    throw new MediaError("VIDEO_TOO_LONG", "The video exceeds the configured duration limit.", 413);
  }
  const file = await stat(inputPath);
  return {
    inputPath,
    platform: "local",
    platformName: "Local upload",
    title: originalName,
    creator: null,
    duration: media.duration,
    thumbnail: null,
    qualities: [
      {
        id: "q1",
        formatId: null,
        width: media.width,
        height: media.height,
        label: `${media.height}p`,
        extension: path.extname(originalName).slice(1).toLowerCase() || "video",
        hasAudio: media.hasAudio,
        estimatedBytes: file.size,
      },
    ],
    audioOptions: [
      ...(media.hasAudio ? [{ id: "best", label: "Source audio", available: true }] : []),
      { id: "none", label: "Video only", available: true },
    ],
    bestWidth: media.width,
    bestHeight: media.height,
    hasAudio: media.hasAudio,
    estimatedBytes: file.size,
  };
}

function parseYtDlpProgress(chunk, callback) {
  for (const line of chunk.split(/\r?\n/)) {
    if (!line.startsWith("FBPROGRESS|")) continue;
    const [, downloaded, total, speed, eta, percent] = line.trim().split("|");
    callback({
      downloadedBytes: Number(downloaded) || 0,
      totalBytes: Number(total) || null,
      speedBytesPerSecond: Number(speed) || null,
      etaSeconds: Number(eta) || null,
      percent: Number(String(percent).replace(/[^0-9.]/g, "")) || 0,
    });
  }
}

async function findDownloadedFile(directory, prefix) {
  const files = await readdir(directory);
  const match = files.find((file) => file.startsWith(`${prefix}.`) && !file.endsWith(".part"));
  if (!match) throw new MediaError("EMPTY_OUTPUT", "The downloader did not produce a media file.");
  return path.join(directory, match);
}

export async function downloadPlatformStream({ source, format, outputDirectory, prefix, config, signal, onProgress }) {
  const args = [
    "--ignore-config",
    "--no-playlist",
    "--no-warnings",
    "--newline",
    "--socket-timeout",
    String(Math.ceil(config.sourceTimeoutMs / 1000)),
    "--retries",
    "2",
    "--max-filesize",
    String(config.maxSourceBytes),
    "--progress-template",
    "download:FBPROGRESS|%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress._percent_str)s",
    "-f",
    format,
    "-o",
    path.join(outputDirectory, `${prefix}.%(ext)s`),
    source.url,
  ];
  let progressBuffer = "";
  try {
    await runProcess(config.ytdlpBin, args, {
      signal,
      timeoutMs: Math.max(config.commandTimeoutMs, 20 * 60 * 1000),
      onStdout: (chunk) => {
        progressBuffer = (progressBuffer + chunk).slice(-16_384);
        parseYtDlpProgress(progressBuffer, onProgress);
      },
      onStderr: (chunk) => {
        progressBuffer = (progressBuffer + chunk).slice(-16_384);
        parseYtDlpProgress(progressBuffer, onProgress);
      },
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw mapPlatformError(error);
  }
  return findDownloadedFile(outputDirectory, prefix);
}

export async function downloadDirectFile({ source, outputPath, config, signal, onProgress }) {
  const inspected = await inspectDirectRedirects(source.finalUrl || source.url, config);
  let response;
  try {
    response = await fetch(inspected.url, {
      redirect: "error",
      signal,
      headers: { "user-agent": config.userAgent },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new MediaError(
      "DOWNLOAD_FAILED",
      "The approved source could not be downloaded safely.",
      422,
      error.message,
    );
  }
  if (!response.ok || !response.body) {
    throw new MediaError("DOWNLOAD_FAILED", `The source returned HTTP ${response.status}.`);
  }
  const totalBytes = Number(response.headers.get("content-length")) || inspected.contentLength || null;
  if (totalBytes && totalBytes > config.maxSourceBytes) {
    throw new MediaError("FILE_TOO_LARGE", "The source exceeds the configured file-size limit.", 413);
  }
  let downloadedBytes = 0;
  const started = Date.now();
  const progressStream = new TransformStream({
    transform(chunk, controller) {
      downloadedBytes += chunk.byteLength;
      if (downloadedBytes > config.maxSourceBytes) {
        throw new MediaError("FILE_TOO_LARGE", "The downloaded source exceeded the file-size limit.", 413);
      }
      const elapsedSeconds = Math.max(0.001, (Date.now() - started) / 1000);
      const speedBytesPerSecond = downloadedBytes / elapsedSeconds;
      onProgress({
        downloadedBytes,
        totalBytes,
        speedBytesPerSecond,
        etaSeconds: totalBytes ? (totalBytes - downloadedBytes) / speedBytesPerSecond : null,
        percent: totalBytes ? (downloadedBytes / totalBytes) * 100 : 0,
      });
      controller.enqueue(chunk);
    },
  });
  const transformed = response.body.pipeThrough(progressStream);
  await pipeline(Readable.fromWeb(transformed), createWriteStream(outputPath, { flags: "wx" }));
  return outputPath;
}

function parseFfmpegProgress(chunk, duration, callback) {
  for (const line of chunk.split(/\r?\n/)) {
    const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line.trim());
    if (!match) continue;
    const seconds = Number(match[1]) / 1_000_000;
    callback(Math.max(0, Math.min(100, (seconds / duration) * 100)));
  }
}

export async function runFfmpeg({ args, duration, config, signal, onProgress }) {
  let progressBuffer = "";
  return runProcess(config.ffmpegBin, ["-hide_banner", "-y", ...args, "-progress", "pipe:1", "-nostats"], {
    signal,
    timeoutMs: Math.max(config.commandTimeoutMs, Math.ceil(duration * 12_000)),
    onStdout: (chunk) => {
      progressBuffer = (progressBuffer + chunk).slice(-8192);
      parseFfmpegProgress(progressBuffer, duration, onProgress);
    },
  });
}

export async function verifyOutput(outputPath, expected, config, options = {}) {
  const file = await stat(outputPath).catch(() => null);
  if (!file || file.size <= 1024) {
    throw new MediaError("EMPTY_OUTPUT", "The final output file is empty or missing.");
  }
  const media = await ffprobeJson(outputPath, config, { signal: options.signal });
  if (expected.audioRequired && !media.hasAudio) {
    throw new MediaError("AUDIO_MISSING", "The final video is missing its requested audio stream.");
  }
  if (
    expected.width &&
    expected.height &&
    (Math.abs(media.width - expected.width) > 2 || Math.abs(media.height - expected.height) > 2)
  ) {
    throw new MediaError(
      "OUTPUT_RESOLUTION_MISMATCH",
      "The final resolution does not match the selected output.",
      422,
      `Expected ${expected.width}x${expected.height}; received ${media.width}x${media.height}`,
    );
  }
  if (!/mp4|mov/i.test(media.formatName)) {
    throw new MediaError("INVALID_OUTPUT_TYPE", "The final output is not a valid MP4 file.");
  }
  return { ...media, fileSize: file.size, mimeType: "video/mp4" };
}

export function evenWidthForHeight(width, height, targetHeight) {
  const value = Math.max(2, Math.round((width / height) * targetHeight));
  return value % 2 === 0 ? value : value - 1;
}
