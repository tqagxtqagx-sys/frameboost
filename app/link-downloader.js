"use strict";

const STAGES = [
  "Validating link",
  "Checking authorization and source support",
  "Fetching video information",
  "Preparing download",
  "Downloading video",
  "Downloading audio when required",
  "Merging streams",
  "Upscaling when selected",
  "Encoding output",
  "Verifying output",
  "Preparing secure download",
];

const apiBaseUrl = String(window.FRAMEBOOST_CONFIG?.apiBaseUrl || "").replace(/\/$/, "");
const elements = {
  root: document.documentElement,
  themeButton: document.getElementById("theme-toggle"),
  backendBanner: document.getElementById("backend-banner"),
  backendTitle: document.getElementById("backend-status-title"),
  backendMessage: document.getElementById("backend-status-message"),
  form: document.getElementById("link-form"),
  url: document.getElementById("video-url"),
  authorization: document.getElementById("authorization-confirmed"),
  inspectButton: document.getElementById("inspect-link"),
  chooseLocalButton: document.getElementById("choose-local"),
  localFile: document.getElementById("local-video"),
  errorPanel: document.getElementById("workflow-error"),
  errorTitle: document.getElementById("error-title"),
  errorMessage: document.getElementById("error-message"),
  dismissError: document.getElementById("dismiss-error"),
  sourcePanel: document.getElementById("source-panel"),
  sourceTitle: document.getElementById("source-title"),
  sourceThumbnail: document.getElementById("source-thumbnail"),
  thumbnailPlaceholder: document.getElementById("thumbnail-placeholder"),
  sourcePlatform: document.getElementById("source-platform"),
  sourceCreator: document.getElementById("source-creator"),
  sourceDuration: document.getElementById("source-duration"),
  sourceBestResolution: document.getElementById("source-best-resolution"),
  qualityOptions: document.getElementById("quality-options"),
  audioOption: document.getElementById("audio-option"),
  upscaleOption: document.getElementById("upscale-option"),
  estimatedSize: document.getElementById("estimated-size"),
  startJob: document.getElementById("start-job"),
  replaceSource: document.getElementById("replace-source"),
  processingPanel: document.getElementById("processing-panel"),
  processingStage: document.getElementById("processing-stage"),
  processingStatus: document.getElementById("processing-status"),
  progressTrack: document.getElementById("progress-track"),
  progressFill: document.getElementById("progress-fill"),
  progressPercent: document.getElementById("progress-percent"),
  downloadedBytes: document.getElementById("downloaded-bytes"),
  totalBytes: document.getElementById("total-bytes"),
  downloadSpeed: document.getElementById("download-speed"),
  elapsedTime: document.getElementById("elapsed-time"),
  remainingTime: document.getElementById("remaining-time"),
  processingMessage: document.getElementById("processing-message"),
  stageItems: [...document.querySelectorAll("#stage-list [data-stage]")],
  cancelJob: document.getElementById("cancel-job"),
  resultPanel: document.getElementById("result-panel"),
  resultPreview: document.getElementById("result-preview"),
  resultPlatform: document.getElementById("result-platform"),
  resultSourceResolution: document.getElementById("result-source-resolution"),
  resultDownloadedResolution: document.getElementById("result-downloaded-resolution"),
  resultFinalResolution: document.getElementById("result-final-resolution"),
  resultUpscale: document.getElementById("result-upscale"),
  resultAudio: document.getElementById("result-audio"),
  resultDuration: document.getElementById("result-duration"),
  resultSize: document.getElementById("result-size"),
  resultTime: document.getElementById("result-time"),
  downloadOutput: document.getElementById("download-output"),
  processAnother: document.getElementById("process-another"),
};

const state = {
  backendReady: false,
  source: null,
  job: null,
  polling: false,
  clientId: null,
};

function getClientId() {
  if (state.clientId) return state.clientId;
  try {
    const stored = sessionStorage.getItem("frameboost-client-id");
    if (stored) state.clientId = stored;
    else {
      state.clientId = crypto.randomUUID();
      sessionStorage.setItem("frameboost-client-id", state.clientId);
    }
  } catch {
    state.clientId = crypto.randomUUID();
  }
  return state.clientId;
}

function formatBytes(bytes) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(Number(bytes)) / Math.log(1024)), units.length - 1);
  return `${(Number(bytes) / 1024 ** index).toFixed(index >= 2 ? 1 : 0)} ${units[index]}`;
}

function formatClock(seconds) {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) < 0) return "—";
  const value = Math.round(Number(seconds));
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

function showError(title, message, technical = null) {
  elements.errorTitle.textContent = title;
  elements.errorMessage.textContent = message;
  elements.errorPanel.hidden = false;
  console.error("[FrameBoost]", title, message, technical || "");
}

function clearError() {
  elements.errorPanel.hidden = true;
  elements.errorTitle.textContent = "";
  elements.errorMessage.textContent = "";
}

function friendlyError(error) {
  const code = error?.code || "BACKEND_ERROR";
  const titles = {
    INVALID_URL: "رابط غير صالح",
    UNSUPPORTED_HOST: "منصة أو نطاق غير مدعوم",
    DOWNLOAD_NOT_AUTHORIZED: "التأكيد مطلوب",
    PRIVATE_VIDEO: "فيديو خاص",
    LOGIN_REQUIRED: "تسجيل الدخول مطلوب",
    DRM_OR_PROTECTED: "محتوى محمي",
    REGION_RESTRICTED: "تقييد جغرافي",
    VIDEO_UNAVAILABLE: "الفيديو غير متاح",
    NO_DOWNLOADABLE_MEDIA: "لا توجد وسائط قابلة للتنزيل",
    QUALITY_NOT_AVAILABLE: "الجودة غير متاحة",
    RATE_LIMITED: "طلبات كثيرة",
    FILE_TOO_LARGE: "الملف كبير جدًا",
    VIDEO_TOO_LONG: "الفيديو طويل جدًا",
    BACKEND_TIMEOUT: "انتهت مهلة المعالجة",
    PROCESSING_ENGINE_UNAVAILABLE: "محرك المعالجة غير متاح",
    CORS_BLOCKED: "الواجهة غير مسموح لها بالاتصال",
    CANCELLED: "تم إلغاء المهمة",
  };
  return { title: titles[code] || "تعذر إكمال العملية", message: error?.message || "حدث خطأ غير متوقع.", code };
}

async function api(path, options = {}) {
  if (!apiBaseUrl) throw { code: "BACKEND_UNAVAILABLE", message: "لم يتم ضبط عنوان Backend في نسخة الموقع الحالية." };
  let response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...options,
      headers: {
        "x-frameboost-client": getClientId(),
        ...(options.body && !(options.body instanceof FormData)
          ? { "content-type": "application/json" }
          : {}),
        ...(options.headers || {}),
      },
    });
  } catch (error) {
    throw { code: "BACKEND_UNAVAILABLE", message: "تعذر الاتصال بخدمة المعالجة المنفصلة.", technical: error };
  }
  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) throw payload?.error || { code: "BACKEND_ERROR", message: `Backend returned HTTP ${response.status}.` };
  return payload;
}

function updateButtons() {
  const authorized = elements.authorization.checked;
  elements.inspectButton.disabled = !state.backendReady || !authorized;
  elements.chooseLocalButton.disabled = !state.backendReady || !authorized;
}

function setBackendState(kind, title, message) {
  elements.backendBanner.classList.toggle("is-ready", kind === "ready");
  elements.backendBanner.classList.toggle("is-error", kind === "error");
  elements.backendTitle.textContent = title;
  elements.backendMessage.textContent = message;
}

function setProgress(stageNumber, percent, message, status = "جاري العمل") {
  const safeStage = Math.max(1, Math.min(STAGES.length, Number(stageNumber) || 1));
  const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
  elements.processingPanel.hidden = false;
  elements.processingStage.textContent = STAGES[safeStage - 1];
  elements.processingStatus.textContent = status;
  elements.processingMessage.textContent = message;
  elements.progressFill.style.width = `${safePercent}%`;
  elements.progressPercent.textContent = `${Math.round(safePercent)}%`;
  elements.progressTrack.setAttribute("aria-valuenow", String(Math.round(safePercent)));
  for (const item of elements.stageItems) {
    const number = Number(item.dataset.stage);
    item.classList.toggle("complete", number < safeStage || safePercent === 100);
    item.classList.toggle("current", number === safeStage && safePercent < 100);
  }
}

function resetMetrics() {
  elements.downloadedBytes.textContent = "0 B";
  elements.totalBytes.textContent = "—";
  elements.downloadSpeed.textContent = "—";
  elements.elapsedTime.textContent = "00:00";
  elements.remainingTime.textContent = "—";
}

function resetWorkflow() {
  state.source = null;
  state.job = null;
  state.polling = false;
  elements.url.value = "";
  elements.localFile.value = "";
  elements.sourcePanel.hidden = true;
  elements.processingPanel.hidden = true;
  elements.resultPanel.hidden = true;
  elements.resultPreview.pause();
  elements.resultPreview.removeAttribute("src");
  elements.resultPreview.load();
  elements.downloadOutput.hidden = true;
  elements.downloadOutput.removeAttribute("href");
  clearError();
  resetMetrics();
  updateButtons();
  elements.form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function selectedQuality() {
  const id = document.querySelector('input[name="source-quality"]:checked')?.value;
  return state.source?.qualities.find((quality) => quality.id === id) || null;
}

function rebuildUpscaleOptions() {
  const quality = selectedQuality();
  elements.upscaleOption.replaceChildren(new Option("No upscale", "none"));
  if (!quality) return;
  for (const height of [1080, 1440, 2160]) {
    if (height > quality.height) {
      const label = height === 2160 ? "Upscale to 2160p / 4K" : `Upscale to ${height}p`;
      elements.upscaleOption.add(new Option(label, String(height)));
    }
  }
  elements.estimatedSize.textContent = formatBytes(quality.estimatedBytes);
}

function renderSource(source) {
  state.source = source;
  elements.sourceTitle.textContent = source.title;
  elements.sourcePlatform.textContent = source.platformName;
  elements.sourceCreator.textContent = source.creator || "غير متاح";
  elements.sourceDuration.textContent = formatClock(source.duration);
  elements.sourceBestResolution.textContent = `${source.bestWidth}×${source.bestHeight}`;
  if (source.thumbnail) {
    elements.sourceThumbnail.src = source.thumbnail;
    elements.sourceThumbnail.hidden = false;
    elements.thumbnailPlaceholder.hidden = true;
  } else {
    elements.sourceThumbnail.hidden = true;
    elements.sourceThumbnail.removeAttribute("src");
    elements.thumbnailPlaceholder.hidden = false;
  }

  elements.qualityOptions.replaceChildren();
  source.qualities.forEach((quality, index) => {
    const label = document.createElement("label");
    label.className = "quality-option";
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "source-quality";
    input.value = quality.id;
    input.checked = index === source.qualities.length - 1;
    input.addEventListener("change", rebuildUpscaleOptions);
    const text = document.createElement("span");
    const strong = document.createElement("strong");
    strong.textContent = quality.label;
    const small = document.createElement("small");
    small.textContent = `${quality.width}×${quality.height} · ${quality.extension.toUpperCase()}${quality.hasAudio ? " · audio included" : " · video stream"}`;
    text.append(strong, small);
    label.append(input, text);
    elements.qualityOptions.append(label);
  });
  elements.audioOption.replaceChildren(
    ...source.audioOptions.map((option) => new Option(option.label, option.id)),
  );
  rebuildUpscaleOptions();
  elements.sourcePanel.hidden = false;
  elements.sourcePanel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function inspectLink(event) {
  event.preventDefault();
  clearError();
  if (!elements.authorization.checked) {
    showError("التأكيد مطلوب", "يجب تأكيد امتلاك الفيديو أو وجود إذن قبل فحص الرابط.");
    return;
  }
  if (!elements.url.value.trim()) {
    showError("الرابط مطلوب", "الصق رابط فيديو صالحًا أولًا.");
    return;
  }
  elements.inspectButton.disabled = true;
  resetMetrics();
  setProgress(1, 2, "يتحقق Backend من بنية الرابط والنطاق وDNS ومنع SSRF.", "فحص الرابط");
  try {
    const payload = await api("/v1/sources/inspect", {
      method: "POST",
      body: JSON.stringify({ url: elements.url.value.trim(), authorizationConfirmed: true }),
    });
    setProgress(3, 18, "تم التحقق من الدعم وجلب معلومات المصدر والجودات الفعلية.", "Source ready");
    renderSource(payload.source);
    elements.processingPanel.hidden = true;
  } catch (error) {
    elements.processingPanel.hidden = true;
    const friendly = friendlyError(error);
    showError(friendly.title, friendly.message, error);
  } finally {
    updateButtons();
  }
}

async function inspectLocalFile(file) {
  clearError();
  if (!file) return;
  if (!elements.authorization.checked) {
    showError("التأكيد مطلوب", "يجب تأكيد امتلاك الفيديو أو وجود إذن قبل رفعه.");
    return;
  }
  elements.chooseLocalButton.disabled = true;
  resetMetrics();
  setProgress(2, 5, "يرفع الملف المصرح إلى مساحة مؤقتة لفحصه بواسطة FFprobe.", "رفع وفحص");
  const formData = new FormData();
  formData.append("video", file, file.name);
  try {
    const payload = await api("/v1/sources/upload", {
      method: "POST",
      headers: { "x-frameboost-authorization": "confirmed" },
      body: formData,
    });
    setProgress(3, 18, "تم التحقق من الفيديو المحلي والجودة والصوت.", "Source ready");
    renderSource(payload.source);
    elements.processingPanel.hidden = true;
  } catch (error) {
    elements.processingPanel.hidden = true;
    const friendly = friendlyError(error);
    showError(friendly.title, friendly.message, error);
  } finally {
    updateButtons();
  }
}

function renderJob(job) {
  state.job = job;
  const status = {
    complete: "مكتمل",
    failed: "فشل",
    cancelled: "ملغي",
    cancelling: "جارٍ الإلغاء…",
  }[job.state] || "جاري العمل";
  setProgress(job.stageNumber, job.percent, job.statusMessage, status);
  elements.downloadedBytes.textContent = job.downloadedBytes ? formatBytes(job.downloadedBytes) : "0 B";
  elements.totalBytes.textContent = formatBytes(job.totalBytes);
  elements.downloadSpeed.textContent = job.speedBytesPerSecond ? `${formatBytes(job.speedBytesPerSecond)}/s` : "—";
  elements.elapsedTime.textContent = formatClock(job.elapsedSeconds);
  elements.remainingTime.textContent = formatClock(job.etaSeconds);
  elements.cancelJob.disabled = !["queued", "running", "cancelling"].includes(job.state);
}

function absoluteDownloadUrl(value) {
  return new URL(value, `${apiBaseUrl}/`).toString();
}

function renderResult(result) {
  const downloadUrl = absoluteDownloadUrl(result.downloadUrl);
  const separator = downloadUrl.includes("?") ? "&" : "?";
  elements.resultPreview.src = `${downloadUrl}${separator}preview=1`;
  elements.resultPreview.load();
  elements.resultPlatform.textContent = result.platform;
  elements.resultSourceResolution.textContent = result.sourceResolution;
  elements.resultDownloadedResolution.textContent = result.downloadedResolution;
  elements.resultFinalResolution.textContent = result.finalResolution;
  elements.resultUpscale.textContent = result.upscalingUsed ? result.upscaleMethod : "No upscale";
  elements.resultAudio.textContent = result.hasAudio ? "Included" : "Video only";
  elements.resultDuration.textContent = formatClock(result.duration);
  elements.resultSize.textContent = formatBytes(result.finalFileSize);
  elements.resultTime.textContent = formatClock(result.processingSeconds);
  elements.downloadOutput.href = downloadUrl;
  elements.downloadOutput.hidden = false;
  elements.resultPanel.hidden = false;
  elements.resultPanel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function pollJob(jobId) {
  state.polling = true;
  while (state.polling && state.job?.id === jobId) {
    try {
      const payload = await api(`/v1/jobs/${encodeURIComponent(jobId)}`);
      renderJob(payload.job);
      if (payload.job.state === "complete") {
        state.polling = false;
        renderResult(payload.job.result);
        return;
      }
      if (["failed", "cancelled"].includes(payload.job.state)) {
        state.polling = false;
        elements.sourcePanel.hidden = false;
        elements.cancelJob.disabled = true;
        elements.startJob.disabled = false;
        const friendly = friendlyError(payload.job.error);
        showError(friendly.title, friendly.message, payload.job.error);
        elements.sourcePanel.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
    } catch (error) {
      state.polling = false;
      const friendly = friendlyError(error);
      showError(friendly.title, friendly.message, error);
      return;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 750));
  }
}

async function startJob() {
  clearError();
  const quality = selectedQuality();
  if (!state.source || !quality) {
    showError("الجودة مطلوبة", "اختر جودة أصلية متاحة قبل بدء التنزيل.");
    return;
  }
  elements.startJob.disabled = true;
  elements.sourcePanel.hidden = true;
  resetMetrics();
  setProgress(4, 20, "ينشئ Backend مهمة مؤقتة مع حدود وقت وحجم وتزامن.", "بدء المهمة");
  try {
    const payload = await api("/v1/jobs", {
      method: "POST",
      body: JSON.stringify({
        sourceId: state.source.id,
        qualityId: quality.id,
        audioMode: elements.audioOption.value,
        upscale: elements.upscaleOption.value,
        authorizationConfirmed: true,
      }),
    });
    renderJob(payload.job);
    void pollJob(payload.job.id);
  } catch (error) {
    const friendly = friendlyError(error);
    showError(friendly.title, friendly.message, error);
    elements.sourcePanel.hidden = false;
  } finally {
    elements.startJob.disabled = false;
  }
}

async function cancelJob() {
  if (!state.job?.id) return;
  elements.cancelJob.disabled = true;
  try {
    const payload = await api(`/v1/jobs/${encodeURIComponent(state.job.id)}`, { method: "DELETE" });
    renderJob(payload.job);
  } catch (error) {
    const friendly = friendlyError(error);
    showError(friendly.title, friendly.message, error);
  }
}

async function checkBackend() {
  if (!apiBaseUrl) {
    setBackendState("error", "Backend غير مهيأ بعد", "يجب ضبط apiBaseUrl بعد نشر خدمة FFmpeg المنفصلة.");
    state.backendReady = false;
    updateButtons();
    return;
  }
  try {
    const health = await api("/health");
    state.backendReady = Boolean(health?.ok);
    setBackendState("ready", "خدمة المعالجة متصلة", "Backend جاهز لفحص الروابط وتشغيل FFmpeg.");
  } catch (error) {
    state.backendReady = false;
    setBackendState("error", "خدمة المعالجة غير متاحة", friendlyError(error).message);
  }
  updateButtons();
}

elements.themeButton.addEventListener("click", () => {
  const nextTheme = elements.root.dataset.theme === "light" ? "dark" : "light";
  elements.root.dataset.theme = nextTheme;
  try { localStorage.setItem("frameboost-theme", nextTheme); } catch {}
});
elements.authorization.addEventListener("change", updateButtons);
elements.form.addEventListener("submit", inspectLink);
elements.chooseLocalButton.addEventListener("click", () => elements.localFile.click());
elements.localFile.addEventListener("change", () => inspectLocalFile(elements.localFile.files?.[0] || null));
elements.dismissError.addEventListener("click", clearError);
elements.startJob.addEventListener("click", startJob);
elements.cancelJob.addEventListener("click", cancelJob);
elements.replaceSource.addEventListener("click", resetWorkflow);
elements.processAnother.addEventListener("click", resetWorkflow);

resetMetrics();
updateButtons();
void checkBackend();
