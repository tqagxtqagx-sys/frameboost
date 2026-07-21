"use client";

import { ChangeEvent, useRef, useState } from "react";

const formats = ["MP4", "MOV", "WEBM", "MKV"];

function formatBytes(bytes: number) {
  if (bytes === 0) return "0 بايت";
  const units = ["بايت", "ك.ب", "م.ب", "ج.ب"];
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );

  return `${(bytes / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
}

function Wordmark() {
  return (
    <a className="wordmark" href="#top" aria-label="FrameBoost — الرئيسية">
      <span className="brand-mark" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      <span>FrameBoost</span>
    </a>
  );
}

function ThemeIcon() {
  return (
    <span className="theme-icon" aria-hidden="true">
      <span className="theme-icon-sun">☀</span>
      <span className="theme-icon-moon">☾</span>
    </span>
  );
}

export default function Home() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function toggleTheme() {
    const next =
      document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;

    try {
      window.localStorage.setItem("frameboost-theme", next);
    } catch {
      // The visual toggle should still work when browser storage is unavailable.
    }
  }

  function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(file);
  }

  function clearSelectedFile() {
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  return (
    <main id="top">
      <header className="site-header">
        <div className="nav-shell">
          <Wordmark />
          <nav className="nav-links" aria-label="التنقل الرئيسي">
            <a href="#experience">التجربة</a>
            <a href="#privacy">الخصوصية</a>
            <a href="#roadmap">خارطة الطريق</a>
          </nav>
          <div className="nav-actions">
            <button
              className="theme-toggle"
              type="button"
              onClick={toggleTheme}
              aria-label="تبديل المظهر بين الداكن والفاتح"
            >
              <ThemeIcon />
            </button>
            <a className="nav-cta" href="#experience">
              جرّب الواجهة
            </a>
          </div>
        </div>
      </header>

      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <div className="eyebrow">
            <span className="status-dot" aria-hidden="true" />
            الإصدار التأسيسي · المرحلة الأولى
          </div>
          <h1 id="hero-title">
            وضوح أفضل لفيديوهاتك.
            <span>خصوصية بلا مساومة.</span>
          </h1>
          <p className="hero-lede">
            مشروع تطبيق سطح مكتب لتحسين الفيديو على جهازك مباشرة. بدون رفع،
            وبدون معالجة سحابية، وبدون حساب إلزامي.
          </p>
          <div className="hero-actions">
            <a className="primary-button" href="#experience">
              استكشف النسخة الأولى
              <span aria-hidden="true">←</span>
            </a>
            <a className="text-link" href="#roadmap">
              كيف سنبنيه؟
            </a>
          </div>
          <div className="trust-row" aria-label="مبادئ المشروع">
            <span><b aria-hidden="true">✓</b> معالجة محلية</span>
            <span><b aria-hidden="true">✓</b> مفتوح وشفاف</span>
            <span><b aria-hidden="true">✓</b> بلا تتبّع للمحتوى</span>
          </div>
        </div>

        <div className="visual-stage" aria-label="معاينة واجهة FrameBoost">
          <div className="ambient ambient-one" />
          <div className="ambient ambient-two" />
          <div className="app-window">
            <div className="window-bar">
              <div className="window-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              <div className="mini-wordmark">
                <span className="mini-mark" aria-hidden="true" />
                FrameBoost
              </div>
              <div className="phase-pill">MVP · Phase 1</div>
            </div>
            <div className="app-body">
              <aside className="app-sidebar" aria-hidden="true">
                <div className="side-logo">F</div>
                <div className="side-item active"><span>⌂</span> الرئيسية</div>
                <div className="side-item"><span>⚙</span> الإعدادات</div>
                <div className="side-version">v0.1</div>
              </aside>
              <div className="drop-area">
                <div className="upload-orbit" aria-hidden="true">
                  <span className="orbit-ring" />
                  <span className="upload-glyph">↑</span>
                </div>
                <div className="drop-label">ابدأ بفيديو تملكه</div>
                <p>اختر ملفًا من جهازك — لن يتم رفعه إلى أي خادم.</p>
                <button
                  className="select-button"
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                >
                  اختر فيديو
                </button>
                <input
                  ref={fileInputRef}
                  className="visually-hidden"
                  type="file"
                  accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mkv"
                  onChange={handleFileSelect}
                  aria-label="اختر فيديو من جهازك"
                />
                <div className="format-list">
                  {formats.map((format) => <span key={format}>{format}</span>)}
                </div>
              </div>
            </div>
            <div className="privacy-strip">
              <span className="shield" aria-hidden="true">◆</span>
              <div>
                <b>فيديوك لا يغادر جهازك أبدًا</b>
                <span>كل المعالجة ستتم محليًا داخل تطبيق سطح المكتب.</span>
              </div>
              <span className="local-badge">LOCAL ONLY</span>
            </div>
          </div>

          {selectedFile && (
            <div className="file-toast" role="status" aria-live="polite">
              <span className="toast-check" aria-hidden="true">✓</span>
              <div>
                <b>تم اختيار الملف محليًا</b>
                <span>{selectedFile.name} · {formatBytes(selectedFile.size)}</span>
              </div>
              <button type="button" onClick={clearSelectedFile} aria-label="إزالة الملف المحدد">×</button>
            </div>
          )}
        </div>
      </section>

      <section className="principles" id="privacy" aria-labelledby="privacy-title">
        <div className="section-kicker">الخصوصية هي البنية، وليست إضافة</div>
        <h2 id="privacy-title">مصمم ليحترم ملفاتك منذ السطر الأول.</h2>
        <div className="principle-grid">
          <article>
            <span className="card-number">01</span>
            <div className="card-icon lock-icon" aria-hidden="true">⌾</div>
            <h3>لا رفع إلى السحابة</h3>
            <p>الملفات والإطارات والصوت تبقى على جهازك. لا خوادم فيديو ولا تخزين بعيد.</p>
          </article>
          <article>
            <span className="card-number">02</span>
            <div className="card-icon chip-icon" aria-hidden="true">▦</div>
            <h3>قوة جهازك أولًا</h3>
            <p>الخطة هي الاستفادة من CPU أو GPU المتاح، مع خيار برمجي آمن عند الحاجة.</p>
          </article>
          <article>
            <span className="card-number">03</span>
            <div className="card-icon eye-icon" aria-hidden="true">◉</div>
            <h3>لا تتبّع للمحتوى</h3>
            <p>لا نحلل أسماء الملفات أو محتوى الفيديو، ولا نطلب حسابًا للمعالجة الأساسية.</p>
          </article>
        </div>
      </section>

      <section className="experience" id="experience" aria-labelledby="experience-title">
        <div className="experience-copy">
          <div className="section-kicker">نسخة أولى صادقة</div>
          <h2 id="experience-title">واجهة بسيطة اليوم. معالجة حقيقية لاحقًا.</h2>
          <p>
            هذه المرحلة تثبّت الهوية، التنقل، الوضعين الداكن والفاتح، وتجربة
            اختيار الفيديو فقط. لن نعرض شريط تقدم وهميًا أو ندّعي وجود تحسين لم يُبنَ بعد.
          </p>
          <div className="limit-note">
            <span aria-hidden="true">i</span>
            <p><b>تنبيه المرحلة الأولى</b> المعالجة والتصدير وFFmpeg ليست مفعّلة في هذه النسخة.</p>
          </div>
        </div>
        <div className="signal-panel" aria-hidden="true">
          <div className="signal-header"><span>معالجة محلية</span><b>قريبًا</b></div>
          <div className="signal-screen">
            <div className="frame-lines">
              {Array.from({ length: 12 }).map((_, index) => <span key={index} />)}
            </div>
            <div className="scan-line" />
            <div className="frame-badge">FRAME 001</div>
          </div>
          <div className="signal-footer">
            <span>TAURI</span><span>RUST</span><span>FFMPEG</span>
          </div>
        </div>
      </section>

      <section className="roadmap" id="roadmap" aria-labelledby="roadmap-title">
        <div className="roadmap-heading">
          <div className="section-kicker">خارطة تنفيذ تدريجية</div>
          <h2 id="roadmap-title">نبدأ بالأساس، ثم نرفع الجودة.</h2>
        </div>
        <ol className="roadmap-list">
          <li className="current">
            <span className="roadmap-dot" />
            <div><small>الآن · 01</small><h3>الواجهة والأساس</h3><p>React + TypeScript، تنقل واضح، ووضعان لونيان.</p></div>
            <span className="roadmap-state">قيد التطوير</span>
          </li>
          <li>
            <span className="roadmap-dot" />
            <div><small>التالي · 02</small><h3>اختيار وفحص الفيديو</h3><p>تحقق آمن، معلومات الملف، ومعاينة بسيطة.</p></div>
            <span className="roadmap-state">مخطط</span>
          </li>
          <li>
            <span className="roadmap-dot" />
            <div><small>بعده · 03—05</small><h3>المعالجة والتحسين الأساسي</h3><p>FFmpeg، تقدم حقيقي، إلغاء، دقة، تقليل ضوضاء، وحدّة.</p></div>
            <span className="roadmap-state">لاحقًا</span>
          </li>
        </ol>
      </section>

      <section className="closing-cta">
        <span className="closing-grid" aria-hidden="true" />
        <div className="section-kicker">وضوح أكثر · قلق أقل</div>
        <h2>فيديوك لك. وسيبقى كذلك.</h2>
        <p>تجربة سطح مكتب قيد البناء، هدفها التحسين المحلي والشفافية من البداية.</p>
        <a className="primary-button" href="#top">العودة إلى البداية <span aria-hidden="true">↑</span></a>
      </section>

      <footer>
        <Wordmark />
        <p>عالج فقط الفيديوهات التي تملكها أو لديك إذن بتعديلها.</p>
        <span>© 2026 FrameBoost · إصدار تصوري</span>
      </footer>
    </main>
  );
}
