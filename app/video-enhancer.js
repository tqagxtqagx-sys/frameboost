"use strict";

const MB = 1024 * 1024;
const MAX_OUTPUT_PIXELS = 1920 * 1920;
const STAGE_NAMES = [
  "Loading video",
  "Preparing processing engine",
  "Reading video information",
  "Decoding video",
  "Enhancing frames",
  "Encoding output",
  "Verifying output",
  "Preparing download",
];

const elements = {
  root: document.documentElement,
  themeButton: document.getElementById("theme-toggle"),
  selectButton: document.getElementById("select-file"),
  fileInput: document.getElementById("video-file"),
  fileToast: document.getElementById("file-toast"),
  fileDetails: document.getElementById("file-details"),
  clearFileButton: document.getElementById("clear-file"),
  inputPanel: document.getElementById("input-panel"),
  originalPreview: document.getElementById("original-preview"),
  outputResolution: document.getElementById("output-resolution"),
  enhanceButton: document.getElementById("enhance-video"),
  replaceButton: document.getElementById("replace-video"),
  errorPanel: document.getElementById("workflow-error"),
  errorTitle: document.getElementById("error-title"),
  errorMessage: document.getElementById("error-message"),
  dismissErrorButton: document.getElementById("dismiss-error"),
  processingPanel: document.getElementById("processing-panel"),
  processingStage: document.getElementById("processing-stage"),
  processingStatus: document.getElementById("processing-status"),
  processingMessage: document.getElementById("processing-message"),
  progressTrack: document.getElementById("progress-track"),
  progressFill: document.getElementById("progress-fill"),
  progressPercent: document.getElementById("progress-percent"),
  elapsedTime: document.getElementById("elapsed-time"),
  remainingTime: document.getElementById("remaining-time"),
  stageItems: [...document.querySelectorAll("#stage-list [data-stage]")],
  cancelButton: document.getElementById("cancel-processing"),
  resultPanel: document.getElementById("result-panel"),
  outputPreview: document.getElementById("output-preview"),
  downloadLink: document.getElementById("download-output"),
  processAnotherButton: document.getElementById("process-another"),
  compareOriginal: document.getElementById("compare-original"),
  compareOutput: document.getElementById("compare-output"),
  syncComparisonButton: document.getElementById("sync-comparison"),
  processingVideo: document.getElementById("processing-video"),
  processingCanvas: document.getElementById("processing-canvas"),
};

const metadataElements = {
  name: document.getElementById("meta-name"),
  size: document.getElementById("meta-size"),
  duration: document.getElementById("meta-duration"),
  dimensions: document.getElementById("meta-dimensions"),
  resolution: document.getElementById("meta-resolution"),
  format: document.getElementById("meta-format"),
};

const resultElements = {
  originalResolution: document.getElementById("result-original-resolution"),
  outputResolution: document.getElementById("result-output-resolution"),
  originalSize: document.getElementById("result-original-size"),
  outputSize: document.getElementById("result-output-size"),
  originalDuration: document.getElementById("result-original-duration"),
  outputDuration: document.getElementById("result-output-duration"),
  processingTime: document.getElementById("result-processing-time"),
  format: document.getElementById("result-format"),
};

const state = {
  inputFile: null,
  inputUrl: null,
  inputMetadata: null,
  outputBlob: null,
  outputUrl: null,
  outputMetadata: null,
  processing: false,
  job: null,
};

class FrameBoostError extends Error {
  constructor(code, userMessage, technicalMessage = userMessage) {
    super(technicalMessage);
    this.name = "FrameBoostError";
    this.code = code;
    this.userMessage = userMessage;
  }
}

class CancelledError extends Error {
  constructor() {
    super("The user cancelled video processing.");
    this.name = "CancelledError";
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 بايت";
  const units = ["بايت", "ك.ب", "م.ب", "ج.ب"];
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  return `${(bytes / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
}

function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const rounded = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(rounded / 60);
  const remainingSeconds = rounded % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

function resolutionLabel(width, height) {
  const longSide = Math.max(width, height);
  const shortSide = Math.min(width, height);
  if (longSide >= 3840 && shortSide >= 2160) return "2160p / 4K";
  if (longSide >= 1920 && shortSide >= 1080) return "1080p / Full HD";
  if (longSide >= 1280 && shortSide >= 720) return "720p / HD";
  if (longSide >= 854 && shortSide >= 480) return "480p / SD";
  return `${width}×${height}`;
}

function maxInputBytes() {
  const deviceMemory = Number(navigator.deviceMemory) || 4;
  const estimatedLimit = Math.max(128 * MB, deviceMemory * 96 * MB);
  return Math.min(512 * MB, estimatedLimit);
}

function isSupportedMp4(file) {
  return file.type === "video/mp4" || /\.mp4$/i.test(file.name);
}

function showError(title, message, error = null) {
  elements.errorTitle.textContent = title;
  elements.errorMessage.textContent = message;
  elements.errorPanel.hidden = false;
  console.error("[FrameBoost]", title, message, error || "");
}

function clearError() {
  elements.errorPanel.hidden = true;
  elements.errorTitle.textContent = "";
  elements.errorMessage.textContent = "";
}

function setControlsForProcessing(processing) {
  state.processing = processing;
  elements.fileInput.disabled = processing;
  elements.selectButton.disabled = processing;
  elements.replaceButton.disabled = processing;
  elements.outputResolution.disabled = processing;
  elements.enhanceButton.disabled = processing || !state.inputMetadata;
  elements.cancelButton.disabled = !processing;
}

function revokeUrl(key) {
  const value = state[key];
  if (value) URL.revokeObjectURL(value);
  state[key] = null;
}

function detachVideo(video) {
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function clearOutput() {
  detachVideo(elements.outputPreview);
  detachVideo(elements.compareOutput);
  revokeUrl("outputUrl");
  state.outputBlob = null;
  state.outputMetadata = null;
  elements.downloadLink.hidden = true;
  elements.downloadLink.removeAttribute("href");
  elements.downloadLink.removeAttribute("download");
  elements.resultPanel.hidden = true;
}

function clearInput() {
  clearOutput();
  detachVideo(elements.originalPreview);
  detachVideo(elements.compareOriginal);
  detachVideo(elements.processingVideo);
  revokeUrl("inputUrl");
  state.inputFile = null;
  state.inputMetadata = null;
  elements.fileInput.value = "";
  elements.fileToast.hidden = true;
  elements.fileDetails.textContent = "";
  elements.inputPanel.hidden = true;
  elements.enhanceButton.disabled = true;
  elements.processingPanel.hidden = true;
  resetProgress();
}

function resetForAnotherVideo(scroll = false) {
  if (state.processing && state.job) state.job.controller.abort();
  clearInput();
  clearError();
  setControlsForProcessing(false);
  if (scroll) {
    document.getElementById("top").scrollIntoView({ behavior: "smooth" });
  }
}

function waitForMedia(video, url, { requireCanPlay = true, timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const successEvent = requireCanPlay ? "canplay" : "loadedmetadata";

    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.removeEventListener(successEvent, onSuccess);
      video.removeEventListener("error", onError);
    };

    const onSuccess = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        duration: video.duration,
        width: video.videoWidth,
        height: video.videoHeight,
      });
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const mediaError = video.error;
      reject(
        new FrameBoostError(
          "VIDEO_DECODE_FAILED",
          "تعذر على المتصفح فك ترميز الفيديو. تأكد أن الملف MP4 بترميز H.264 متوافق.",
          `Media error code: ${mediaError?.code ?? "unknown"}`,
        ),
      );
    };

    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new FrameBoostError(
          "METADATA_TIMEOUT",
          "استغرقت قراءة بيانات الفيديو وقتًا طويلًا. جرّب ملف MP4 آخر.",
        ),
      );
    }, timeoutMs);

    video.addEventListener(successEvent, onSuccess, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.src = url;
    video.load();

    if (
      (requireCanPlay && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) ||
      (!requireCanPlay && video.readyState >= HTMLMediaElement.HAVE_METADATA)
    ) {
      onSuccess();
    }
  });
}

async function handleSelectedFile(file) {
  if (state.processing) return;

  clearError();
  clearInput();

  if (!file) {
    showError("لم يتم اختيار ملف", "اختر ملف MP4 قبل بدء التحسين.");
    return;
  }

  if (!isSupportedMp4(file)) {
    showError(
      "تنسيق غير مدعوم",
      "الإصدار المستقر الحالي يدعم ملفات MP4 فقط.",
      new Error(`Unsupported type: ${file.type || "unknown"}`),
    );
    return;
  }

  const memoryLimit = maxInputBytes();
  if (file.size > memoryLimit) {
    showError(
      "الملف أكبر من ذاكرة المتصفح المتاحة",
      `الحد الآمن المقدر لهذا الجهاز هو ${formatBytes(memoryLimit)}. اختر ملفًا أصغر.`,
      new Error(`Input size ${file.size} exceeds ${memoryLimit}`),
    );
    return;
  }

  state.inputFile = file;
  state.inputUrl = URL.createObjectURL(file);
  elements.fileDetails.textContent = `${file.name} · ${formatBytes(file.size)}`;
  elements.fileToast.hidden = false;

  try {
    const media = await waitForMedia(elements.originalPreview, state.inputUrl);
    if (
      !Number.isFinite(media.duration) ||
      media.duration <= 0 ||
      media.width <= 0 ||
      media.height <= 0
    ) {
      throw new FrameBoostError(
        "INVALID_METADATA",
        "تعذر قراءة مدة الفيديو أو أبعاده بصورة صحيحة.",
      );
    }

    if (media.width * media.height > 3840 * 2160) {
      throw new FrameBoostError(
        "RESOLUTION_TOO_LARGE",
        "دقة الفيديو أكبر من الحد الآمن للمعالجة داخل المتصفح. استخدم فيديو بدقة 4K أو أقل.",
      );
    }

    state.inputMetadata = {
      ...media,
      format: "MP4",
      resolution: resolutionLabel(media.width, media.height),
    };

    elements.compareOriginal.src = state.inputUrl;
    elements.compareOriginal.load();
    metadataElements.name.textContent = file.name;
    metadataElements.size.textContent = formatBytes(file.size);
    metadataElements.duration.textContent = formatClock(media.duration);
    metadataElements.dimensions.textContent = `${media.width}×${media.height}`;
    metadataElements.resolution.textContent = state.inputMetadata.resolution;
    metadataElements.format.textContent = "MP4";

    const originalOption = elements.outputResolution.querySelector('option[value="original"]');
    originalOption.textContent = `Original resolution (${media.width}×${media.height})`;
    elements.outputResolution.value = "original";
    elements.inputPanel.hidden = false;
    elements.enhanceButton.disabled = false;
    elements.inputPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    const normalized = normalizeError(error);
    clearInput();
    showError("تعذر تحميل الفيديو", normalized.userMessage, error);
  }
}

function normalizeError(error) {
  if (error instanceof FrameBoostError) return error;
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return new FrameBoostError(
      "PLAYBACK_BLOCKED",
      "منع المتصفح تشغيل الفيديو. اضغط Enhance Video مرة أخرى للسماح بالمعالجة.",
      error.message,
    );
  }
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return new FrameBoostError(
      "OUT_OF_MEMORY",
      "نفدت ذاكرة المتصفح أثناء المعالجة. أغلق التبويبات الأخرى أو اختر دقة وملفًا أصغر.",
      error.message,
    );
  }
  if (/memory|allocation|out of memory/i.test(error?.message || "")) {
    return new FrameBoostError(
      "OUT_OF_MEMORY",
      "نفدت ذاكرة المتصفح أثناء المعالجة. اختر دقة أقل أو ملفًا أصغر.",
      error.message,
    );
  }
  return new FrameBoostError(
    "UNEXPECTED_ERROR",
    "حدث خطأ غير متوقع أثناء معالجة الفيديو. يمكنك المحاولة مجددًا.",
    error?.stack || error?.message || String(error),
  );
}

function resetProgress() {
  elements.progressFill.style.width = "0%";
  elements.progressPercent.textContent = "0%";
  elements.progressTrack.setAttribute("aria-valuenow", "0");
  elements.elapsedTime.textContent = "00:00";
  elements.remainingTime.textContent = "—";
  elements.processingStage.textContent = STAGE_NAMES[0];
  elements.processingStatus.textContent = "بانتظار البدء";
  elements.processingMessage.textContent = "سترتبط النسبة بالإطارات التي تمت معالجتها فعليًا.";
  for (const item of elements.stageItems) {
    item.classList.remove("current", "complete");
  }
}

function updateStage(stageNumber, percent, message, status = "جاري المعالجة") {
  const safePercent = Math.max(0, Math.min(100, percent));
  elements.processingStage.textContent = STAGE_NAMES[stageNumber - 1];
  elements.processingStatus.textContent = status;
  elements.processingMessage.textContent = message;
  elements.progressFill.style.width = `${safePercent}%`;
  elements.progressPercent.textContent = `${Math.round(safePercent)}%`;
  elements.progressTrack.setAttribute("aria-valuenow", String(Math.round(safePercent)));

  for (const item of elements.stageItems) {
    const itemStage = Number(item.dataset.stage);
    item.classList.toggle("complete", itemStage < stageNumber || safePercent === 100);
    item.classList.toggle("current", itemStage === stageNumber && safePercent < 100);
  }
}

function assertBrowserSupport() {
  const canvas = elements.processingCanvas;
  const hasWebGL = Boolean(canvas.getContext("webgl") || canvas.getContext("experimental-webgl"));
  if (!hasWebGL) {
    throw new FrameBoostError(
      "WEBGL_UNAVAILABLE",
      "هذا المتصفح لا يوفّر WebGL المطلوب لتحسين الإطارات.",
    );
  }
  if (typeof canvas.captureStream !== "function") {
    throw new FrameBoostError(
      "CANVAS_CAPTURE_UNAVAILABLE",
      "هذا المتصفح لا يدعم تسجيل الفيديو المعالج من Canvas.",
    );
  }
  if (typeof MediaRecorder === "undefined") {
    throw new FrameBoostError(
      "MEDIA_RECORDER_UNAVAILABLE",
      "هذا المتصفح لا يدعم MediaRecorder المطلوب لترميز النتيجة.",
    );
  }
}

function chooseOutputMimeType() {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

function makeEven(value) {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

function outputDimensions(metadata, setting) {
  if (setting === "original") {
    return { width: makeEven(metadata.width), height: makeEven(metadata.height) };
  }

  const shortSide = Number(setting);
  const landscape = metadata.width >= metadata.height;
  const aspectRatio = metadata.width / metadata.height;
  const width = landscape ? shortSide * aspectRatio : shortSide;
  const height = landscape ? shortSide : shortSide / aspectRatio;
  const dimensions = { width: makeEven(width), height: makeEven(height) };

  if (dimensions.width * dimensions.height > MAX_OUTPUT_PIXELS) {
    throw new FrameBoostError(
      "OUTPUT_TOO_LARGE",
      "دقة الإخراج المختارة أكبر من الحد الموثوق للمعالجة داخل المتصفح.",
    );
  }
  return dimensions;
}

function outputBitrate(width, height) {
  const pixels = width * height;
  if (pixels >= 1920 * 1080) return 8_000_000;
  if (pixels >= 1280 * 720) return 5_000_000;
  return 3_000_000;
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) || "Unknown WebGL shader error";
    gl.deleteShader(shader);
    throw new FrameBoostError(
      "SHADER_COMPILE_FAILED",
      "تعذر تجهيز مرشح تحسين الفيديو في المتصفح.",
      message,
    );
  }
  return shader;
}

function createWebGLEngine(canvas, sourceWidth, sourceHeight) {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    preserveDrawingBuffer: false,
  });
  if (!gl) {
    throw new FrameBoostError(
      "WEBGL_CONTEXT_FAILED",
      "تعذر إنشاء محرك WebGL لمعالجة الإطارات.",
    );
  }

  const vertexSource = `
    attribute vec2 a_position;
    attribute vec2 a_texCoord;
    varying vec2 v_texCoord;
    void main() {
      gl_Position = vec4(a_position, 0.0, 1.0);
      v_texCoord = a_texCoord;
    }
  `;

  const fragmentSource = `
    precision mediump float;
    uniform sampler2D u_video;
    uniform vec2 u_texel;
    varying vec2 v_texCoord;

    void main() {
      vec3 center = texture2D(u_video, v_texCoord).rgb;
      vec3 north = texture2D(u_video, v_texCoord + vec2(0.0, -u_texel.y)).rgb;
      vec3 south = texture2D(u_video, v_texCoord + vec2(0.0, u_texel.y)).rgb;
      vec3 east = texture2D(u_video, v_texCoord + vec2(u_texel.x, 0.0)).rgb;
      vec3 west = texture2D(u_video, v_texCoord + vec2(-u_texel.x, 0.0)).rgb;
      vec3 diagonalA = texture2D(u_video, v_texCoord + u_texel).rgb;
      vec3 diagonalB = texture2D(u_video, v_texCoord - u_texel).rgb;

      vec3 localAverage = (north + south + east + west + diagonalA + diagonalB) / 6.0;
      vec3 denoised = mix(center, localAverage, 0.08);
      vec3 sharpened = denoised + (denoised - localAverage) * 0.62;
      float luminance = dot(sharpened, vec3(0.2126, 0.7152, 0.0722));
      vec3 saturated = mix(vec3(luminance), sharpened, 1.08);
      vec3 contrasted = (saturated - 0.5) * 1.045 + 0.5;
      vec3 lifted = pow(max(contrasted, 0.0), vec3(0.985));
      gl_FragColor = vec4(clamp(lifted, 0.0, 1.0), 1.0);
    }
  `;

  const vertexShader = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
  const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new FrameBoostError(
      "SHADER_LINK_FAILED",
      "تعذر تشغيل مرشح تحسين الفيديو.",
      gl.getProgramInfoLog(program) || "Unknown WebGL link error",
    );
  }

  gl.useProgram(program);
  const positionBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const positionLocation = gl.getAttribLocation(program, "a_position");
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);

  const textureCoordinateBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, textureCoordinateBuffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
    gl.STATIC_DRAW,
  );
  const textureCoordinateLocation = gl.getAttribLocation(program, "a_texCoord");
  gl.enableVertexAttribArray(textureCoordinateLocation);
  gl.vertexAttribPointer(textureCoordinateLocation, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.uniform1i(gl.getUniformLocation(program, "u_video"), 0);
  gl.uniform2f(
    gl.getUniformLocation(program, "u_texel"),
    1 / sourceWidth,
    1 / sourceHeight,
  );
  gl.viewport(0, 0, canvas.width, canvas.height);

  return {
    draw(video) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        video,
      );
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    },
    destroy() {
      gl.deleteTexture(texture);
      gl.deleteBuffer(positionBuffer);
      gl.deleteBuffer(textureCoordinateBuffer);
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      gl.deleteProgram(program);
    },
  };
}

function waitForSeek(video, time) {
  return new Promise((resolve, reject) => {
    if (Math.abs(video.currentTime - time) < 0.01) {
      resolve();
      return;
    }
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new FrameBoostError("SEEK_FAILED", "تعذر بدء قراءة الفيديو من البداية."));
    };
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    video.currentTime = time;
  });
}

function processDecodedFrames(video, engine, signal, onFrame) {
  return new Promise((resolve, reject) => {
    let callbackId = null;
    let animationId = null;
    let settled = false;

    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
      if (callbackId !== null && typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(callbackId);
      }
      if (animationId !== null) window.cancelAnimationFrame(animationId);
    };

    const finish = (action, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      action(value);
    };

    const onAbort = () => finish(reject, new CancelledError());
    const onEnded = () => {
      try {
        engine.draw(video);
        onFrame(video.duration);
        finish(resolve);
      } catch (error) {
        finish(reject, error);
      }
    };
    const onError = () =>
      finish(
        reject,
        new FrameBoostError("DECODE_FAILED", "فشل فك ترميز الفيديو أثناء المعالجة."),
      );

    const drawFrame = (mediaTime) => {
      if (signal.aborted) {
        onAbort();
        return false;
      }
      try {
        engine.draw(video);
        onFrame(mediaTime);
        return true;
      } catch (error) {
        finish(reject, error);
        return false;
      }
    };

    const videoFrameCallback = (_now, metadata) => {
      if (!drawFrame(metadata.mediaTime ?? video.currentTime) || settled) return;
      callbackId = video.requestVideoFrameCallback(videoFrameCallback);
    };

    const animationCallback = () => {
      if (!drawFrame(video.currentTime) || settled) return;
      animationId = window.requestAnimationFrame(animationCallback);
    };

    signal.addEventListener("abort", onAbort, { once: true });
    video.addEventListener("ended", onEnded, { once: true });
    video.addEventListener("error", onError, { once: true });

    if (typeof video.requestVideoFrameCallback === "function") {
      callbackId = video.requestVideoFrameCallback(videoFrameCallback);
    } else {
      console.warn("[FrameBoost] requestVideoFrameCallback unavailable; using animation frames.");
      animationId = window.requestAnimationFrame(animationCallback);
    }
  });
}

function createRecorder(stream, mimeType, bitrate, chunks) {
  let recorder;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: bitrate,
    });
  } catch (error) {
    throw new FrameBoostError(
      "ENCODER_INIT_FAILED",
      "تعذر تهيئة مرمز الفيديو في هذا المتصفح.",
      error.message,
    );
  }

  const stopped = new Promise((resolve, reject) => {
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    });
    recorder.addEventListener("stop", resolve, { once: true });
    recorder.addEventListener(
      "error",
      (event) =>
        reject(
          new FrameBoostError(
            "ENCODING_FAILED",
            "فشل ترميز الفيديو الناتج.",
            event.error?.message || "MediaRecorder error",
          ),
        ),
      { once: true },
    );
  });

  return { recorder, stopped };
}

async function blobFingerprint(blob) {
  const sampleSize = 128 * 1024;
  const head = new Uint8Array(await blob.slice(0, sampleSize).arrayBuffer());
  const tailStart = Math.max(0, blob.size - sampleSize);
  const tail = new Uint8Array(await blob.slice(tailStart).arrayBuffer());
  const combined = new Uint8Array(head.length + tail.length + 16);
  combined.set(head, 0);
  combined.set(tail, head.length);
  new DataView(combined.buffer).setBigUint64(
    combined.length - 8,
    BigInt(blob.size),
    true,
  );
  const digest = await crypto.subtle.digest("SHA-256", combined);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function resolveInfiniteDuration(video) {
  if (Number.isFinite(video.duration) && video.duration > 0) {
    return Promise.resolve(video.duration);
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timeoutId);
      video.removeEventListener("durationchange", onDuration);
      video.removeEventListener("timeupdate", onDuration);
    };
    const onDuration = () => {
      if (!Number.isFinite(video.duration) || video.duration <= 0) return;
      const duration = video.duration;
      cleanup();
      video.currentTime = 0;
      resolve(duration);
    };
    const timeoutId = window.setTimeout(() => {
      cleanup();
      reject(
        new FrameBoostError(
          "OUTPUT_DURATION_INVALID",
          "تعذر التحقق من مدة الفيديو الناتج.",
        ),
      );
    }, 10000);
    video.addEventListener("durationchange", onDuration);
    video.addEventListener("timeupdate", onDuration);
    video.currentTime = 1e7;
  });
}

async function verifyOutput(outputBlob, targetDimensions) {
  if (!(outputBlob instanceof Blob) || outputBlob.size <= 1024) {
    throw new FrameBoostError("EMPTY_OUTPUT", "ملف الإخراج فارغ أو غير صالح.");
  }
  if (!outputBlob.type.startsWith("video/")) {
    throw new FrameBoostError("INVALID_OUTPUT_TYPE", "نوع ملف الإخراج ليس فيديو صالحًا.");
  }

  const outputFingerprint = await blobFingerprint(outputBlob);
  const inputFingerprint = await blobFingerprint(state.inputFile);
  if (outputFingerprint === inputFingerprint) {
    throw new FrameBoostError(
      "OUTPUT_MATCHES_INPUT",
      "فشل التحقق: ملف الإخراج مطابق للملف الأصلي.",
    );
  }

  const outputUrl = URL.createObjectURL(outputBlob);
  const probe = document.createElement("video");
  probe.muted = true;
  probe.playsInline = true;
  probe.preload = "auto";
  probe.className = "verification-video";
  document.body.append(probe);

  try {
    const media = await waitForMedia(probe, outputUrl, { timeoutMs: 30000 });
    const duration = await resolveInfiniteDuration(probe);
    if (media.width <= 0 || media.height <= 0 || duration <= 0) {
      throw new FrameBoostError("INVALID_OUTPUT", "بيانات الفيديو الناتج غير صالحة.");
    }
    if (
      Math.abs(media.width - targetDimensions.width) > 2 ||
      Math.abs(media.height - targetDimensions.height) > 2
    ) {
      throw new FrameBoostError(
        "OUTPUT_RESOLUTION_MISMATCH",
        "دقة الفيديو الناتج لا تطابق الإعداد المختار.",
        `Expected ${targetDimensions.width}x${targetDimensions.height}, got ${media.width}x${media.height}`,
      );
    }

    try {
      await probe.play();
      probe.pause();
    } catch (error) {
      throw new FrameBoostError(
        "OUTPUT_PLAYBACK_FAILED",
        "تم إنشاء الملف، لكن المتصفح لم يتمكن من تشغيله.",
        error.message,
      );
    }

    return { ...media, duration, outputUrl, fingerprint: outputFingerprint };
  } catch (error) {
    URL.revokeObjectURL(outputUrl);
    throw error;
  } finally {
    detachVideo(probe);
    probe.remove();
  }
}

function extensionForMimeType(mimeType) {
  return mimeType.includes("mp4") ? "mp4" : "webm";
}

function renderResult(processingSeconds, mimeType) {
  const input = state.inputMetadata;
  const output = state.outputMetadata;
  elements.outputPreview.src = state.outputUrl;
  elements.compareOutput.src = state.outputUrl;
  elements.outputPreview.load();
  elements.compareOutput.load();

  resultElements.originalResolution.textContent = `${input.width}×${input.height}`;
  resultElements.outputResolution.textContent = `${output.width}×${output.height}`;
  resultElements.originalSize.textContent = formatBytes(state.inputFile.size);
  resultElements.outputSize.textContent = formatBytes(state.outputBlob.size);
  resultElements.originalDuration.textContent = formatClock(input.duration);
  resultElements.outputDuration.textContent = formatClock(output.duration);
  resultElements.processingTime.textContent = formatClock(processingSeconds);
  resultElements.format.textContent = mimeType.includes("mp4") ? "MP4" : "WebM";

  const extension = extensionForMimeType(mimeType);
  const baseName = state.inputFile.name.replace(/\.mp4$/i, "");
  const outputLabel = elements.outputResolution.value === "original"
    ? "original"
    : `${elements.outputResolution.value}p`;
  elements.downloadLink.href = state.outputUrl;
  elements.downloadLink.download = `${baseName}-enhanced-${outputLabel}.${extension}`;
  elements.downloadLink.hidden = false;
  elements.resultPanel.hidden = false;
  elements.resultPanel.scrollIntoView({ behavior: "smooth", block: "start" });
}

function cleanupJobRuntime(job) {
  if (!job) return;
  if (job.timerId) window.clearInterval(job.timerId);
  if (job.recorder && job.recorder.state !== "inactive") {
    try {
      job.recorder.stop();
    } catch (error) {
      console.warn("[FrameBoost] Recorder cleanup failed", error);
    }
  }
  for (const stream of job.streams || []) {
    for (const track of stream.getTracks()) track.stop();
  }
  if (job.engine) job.engine.destroy();
  elements.processingVideo.pause();
  elements.processingVideo.removeAttribute("src");
  elements.processingVideo.load();
  state.job = null;
}

async function startEnhancement() {
  clearError();
  if (!state.inputFile || !state.inputMetadata || !state.inputUrl) {
    showError("لم يتم اختيار ملف", "اختر ملف MP4 صالحًا قبل الضغط على Enhance Video.");
    return;
  }
  if (state.processing) return;

  clearOutput();
  resetProgress();
  elements.processingPanel.hidden = false;
  setControlsForProcessing(true);
  elements.processingPanel.scrollIntoView({ behavior: "smooth", block: "start" });

  const controller = new AbortController();
  const startedAt = performance.now();
  const job = {
    controller,
    startedAt,
    timerId: null,
    engine: null,
    recorder: null,
    streams: [],
    frameRatio: 0,
  };
  state.job = job;

  job.timerId = window.setInterval(() => {
    const elapsed = (performance.now() - startedAt) / 1000;
    elements.elapsedTime.textContent = formatClock(elapsed);
    elements.remainingTime.textContent =
      job.frameRatio > 0.01 && job.frameRatio < 1
        ? formatClock((elapsed * (1 - job.frameRatio)) / job.frameRatio)
        : "—";
  }, 250);

  try {
    updateStage(1, 2, "جارٍ تحميل مصدر MP4 المحلي…");
    assertBrowserSupport();
    await waitForMedia(elements.processingVideo, state.inputUrl);
    elements.processingVideo.muted = true;
    elements.processingVideo.playbackRate = 1;

    updateStage(2, 7, "جارٍ تجهيز مرشح WebGL ومرمز الفيديو…");
    const mimeType = chooseOutputMimeType();
    if (!mimeType) {
      throw new FrameBoostError(
        "ENCODER_UNAVAILABLE",
        "لا يدعم هذا المتصفح أي تنسيق ترميز فيديو مناسب.",
      );
    }

    const dimensions = outputDimensions(
      state.inputMetadata,
      elements.outputResolution.value,
    );
    elements.processingCanvas.width = dimensions.width;
    elements.processingCanvas.height = dimensions.height;
    job.engine = createWebGLEngine(
      elements.processingCanvas,
      state.inputMetadata.width,
      state.inputMetadata.height,
    );

    updateStage(3, 12, "تمت قراءة المدة والأبعاد وإعداد دقة الإخراج.");
    await waitForSeek(elements.processingVideo, 0);
    job.engine.draw(elements.processingVideo);

    const outputStream = elements.processingCanvas.captureStream(30);
    job.streams.push(outputStream);
    if (typeof elements.processingVideo.captureStream === "function") {
      const sourceStream = elements.processingVideo.captureStream();
      job.streams.push(sourceStream);
      for (const audioTrack of sourceStream.getAudioTracks()) {
        outputStream.addTrack(audioTrack);
      }
    } else {
      console.warn("[FrameBoost] Audio capture is unavailable; output will be video-only.");
    }

    const chunks = [];
    const recorderSetup = createRecorder(
      outputStream,
      mimeType,
      outputBitrate(dimensions.width, dimensions.height),
      chunks,
    );
    job.recorder = recorderSetup.recorder;
    job.recorder.start(1000);

    updateStage(4, 18, "بدأ المتصفح فك ترميز الإطارات من الملف الأصلي.");
    await elements.processingVideo.play();

    await processDecodedFrames(
      elements.processingVideo,
      job.engine,
      controller.signal,
      (mediaTime) => {
        const ratio = Math.max(
          0,
          Math.min(1, mediaTime / state.inputMetadata.duration),
        );
        job.frameRatio = ratio;
        const percent = 18 + ratio * 72;
        if (ratio < 0.86) {
          updateStage(
            5,
            percent,
            `تمت معالجة ${Math.round(ratio * 100)}% من زمن الفيديو بإطارات WebGL فعلية.`,
          );
        } else {
          updateStage(
            6,
            percent,
            "جارٍ إنهاء ترميز الإطارات الأخيرة وتجميع ملف الإخراج…",
          );
        }
      },
    );

    if (controller.signal.aborted) throw new CancelledError();
    updateStage(6, 92, "تمت معالجة الإطارات؛ جارٍ إغلاق المرمز وتجميع البيانات…");
    if (job.recorder.state !== "inactive") job.recorder.stop();
    await recorderSetup.stopped;
    if (controller.signal.aborted) throw new CancelledError();

    state.outputBlob = new Blob(chunks, { type: job.recorder.mimeType || mimeType });
    updateStage(7, 96, "جارٍ فحص الحجم والنوع والمدة والدقة وقابلية التشغيل…");
    const verified = await verifyOutput(state.outputBlob, dimensions);
    state.outputUrl = verified.outputUrl;
    state.outputMetadata = verified;

    updateStage(8, 99, "تم التحقق؛ جارٍ تجهيز رابط تنزيل من ملف الإخراج الجديد…");
    const processingSeconds = (performance.now() - startedAt) / 1000;
    renderResult(processingSeconds, state.outputBlob.type);
    updateStage(8, 100, "اكتملت المعالجة والتحقق. ملف التنزيل هو الناتج المرمّز الجديد.", "مكتمل");
  } catch (error) {
    clearOutput();
    if (error instanceof CancelledError || controller.signal.aborted) {
      updateStage(1, 0, "تم إلغاء المعالجة وتنظيف الملفات المؤقتة.", "ملغي");
      showError("تم إلغاء المعالجة", "تم تنظيف النتيجة المؤقتة ويمكنك المحاولة مجددًا.");
    } else {
      const normalized = normalizeError(error);
      elements.processingStatus.textContent = "فشل";
      showError("فشلت معالجة الفيديو", normalized.userMessage, error);
    }
  } finally {
    cleanupJobRuntime(job);
    setControlsForProcessing(false);
  }
}

function cancelProcessing() {
  if (!state.processing || !state.job) return;
  elements.processingStatus.textContent = "جارٍ الإلغاء…";
  elements.processingMessage.textContent = "يتم إيقاف فك الترميز والترميز وتنظيف الذاكرة.";
  state.job.controller.abort();
  elements.processingVideo.pause();
}

async function syncComparison() {
  if (!state.outputUrl || !state.inputUrl) return;
  const sharedTime = Math.min(
    elements.compareOriginal.currentTime,
    Math.max(0, state.outputMetadata.duration - 0.05),
  );
  elements.compareOutput.currentTime = sharedTime;
  elements.compareOriginal.currentTime = sharedTime;
  try {
    await Promise.all([elements.compareOriginal.play(), elements.compareOutput.play()]);
  } catch (error) {
    console.warn("[FrameBoost] Comparison playback requires a direct user action", error);
  }
}

elements.themeButton.addEventListener("click", () => {
  const nextTheme = elements.root.dataset.theme === "light" ? "dark" : "light";
  elements.root.dataset.theme = nextTheme;
  try {
    localStorage.setItem("frameboost-theme", nextTheme);
  } catch (error) {
    console.warn("[FrameBoost] Theme preference could not be saved", error);
  }
});

elements.selectButton.addEventListener("click", () => elements.fileInput.click());
elements.replaceButton.addEventListener("click", () => elements.fileInput.click());
elements.fileInput.addEventListener("change", () =>
  handleSelectedFile(elements.fileInput.files?.[0] || null),
);
elements.clearFileButton.addEventListener("click", () => resetForAnotherVideo());
elements.dismissErrorButton.addEventListener("click", clearError);
elements.enhanceButton.addEventListener("click", startEnhancement);
elements.cancelButton.addEventListener("click", cancelProcessing);
elements.processAnotherButton.addEventListener("click", () => resetForAnotherVideo(true));
elements.syncComparisonButton.addEventListener("click", syncComparison);

window.addEventListener("beforeunload", () => {
  if (state.job) state.job.controller.abort();
  cleanupJobRuntime(state.job);
  revokeUrl("inputUrl");
  revokeUrl("outputUrl");
});

resetProgress();
setControlsForProcessing(false);
