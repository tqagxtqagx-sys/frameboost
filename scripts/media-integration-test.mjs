import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

import { runFfmpeg, runProcess, verifyOutput } from "../server/media.mjs";

const directory = await mkdtemp(path.join(os.tmpdir(), "frameboost-media-test-"));
const videoPath = path.join(directory, "video-only.mp4");
const audioPath = path.join(directory, "audio-only.m4a");
const mergedPath = path.join(directory, "merged.mkv");
const outputPath = path.join(directory, "verified-output.mp4");
const config = {
  ffmpegBin: process.env.FFMPEG_BIN || ffmpegStatic,
  ffprobeBin: process.env.FFPROBE_BIN || ffprobeStatic.path,
  commandTimeoutMs: 120_000,
};

try {
  await runProcess(config.ffmpegBin, [
    "-hide_banner",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x360:rate=30",
    "-t",
    "5",
    "-an",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    videoPath,
  ]);
  await runProcess(config.ffmpegBin, [
    "-hide_banner",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000",
    "-t",
    "5",
    "-vn",
    "-c:a",
    "aac",
    audioPath,
  ]);
  await runFfmpeg({
    args: [
      "-i",
      videoPath,
      "-i",
      audioPath,
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c",
      "copy",
      "-shortest",
      mergedPath,
    ],
    duration: 5,
    config,
    onProgress: () => {},
  });
  await runFfmpeg({
    args: [
      "-i",
      mergedPath,
      "-map",
      "0:v:0",
      "-map",
      "0:a:0",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      outputPath,
    ],
    duration: 5,
    config,
    onProgress: () => {},
  });
  const verified = await verifyOutput(
    outputPath,
    { width: 640, height: 360, audioRequired: true },
    config,
  );
  const file = await stat(outputPath);
  console.log(
    JSON.stringify(
      {
        ok: true,
        video: `${verified.width}x${verified.height}`,
        audio: verified.hasAudio,
        duration: verified.duration,
        bytes: file.size,
      },
      null,
      2,
    ),
  );
} finally {
  await rm(directory, { recursive: true, force: true });
}
