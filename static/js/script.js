/**
 * NewsAgg v5 – script.js
 *
 * KEY FEATURES:
 *  1. Dark mode
 *  2. Mobile nav
 *  3. Toast notifications
 *  4. Bookmark AJAX
 *  5. AI Panel – Summarize, Sentiment
 *  6. Translate & Read Aloud (merged, one-click flow)
 *       - Calls /api/translate → immediately speaks result with Web Speech API
 *       - Waveform animates while speaking
 *       - Stop button pauses speech
 *  7. Voice Search
 *       - Mic button in navbar opens fullscreen overlay
 *       - Always-on "Hey News" wake-word detection (background continuous recognition)
 *       - Shows live transcript, submits search on silence
 *  8. Card tilt + scroll-reveal
 */
(function () {
  "use strict";

  /* ══════════════════════════════════════════════════════════
     UTILITIES
     ══════════════════════════════════════════════════════════ */

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s)
    .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
    .replace(/"/g,"&quot;");

  /* ══════════════════════════════════════════════════════════
     1. DARK MODE
     ══════════════════════════════════════════════════════════ */
  const THEME_KEY = "newsagg-theme";
  const htmlEl    = document.documentElement;
  const checkbox  = $("theme-checkbox");

  function applyTheme(t) {
    htmlEl.setAttribute("data-theme", t);
    localStorage.setItem(THEME_KEY, t);
    if (checkbox) checkbox.checked = t === "dark";
  }
  const savedTheme = localStorage.getItem(THEME_KEY)
    || (window.matchMedia?.("(prefers-color-scheme:dark)").matches ? "dark" : "light");
  applyTheme(savedTheme);
  checkbox?.addEventListener("change", () => applyTheme(checkbox.checked ? "dark" : "light"));

  /* ══════════════════════════════════════════════════════════
     2. MOBILE NAV
     ══════════════════════════════════════════════════════════ */
  const hamburger = $("nav-toggle");
  hamburger?.addEventListener("click", () => {
    const open = document.body.classList.toggle("nav-open");
    hamburger.classList.toggle("is-open", open);
    hamburger.setAttribute("aria-expanded", String(open));
  });

  /* ══════════════════════════════════════════════════════════
     3. TOAST
     ══════════════════════════════════════════════════════════ */
  const toastEl = $("toast");
  let toastTimer;
  function showToast(msg, type = "default", ms = 3200) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.className = "toast toast--visible" + (type !== "default" ? " toast--" + type : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("toast--visible"), ms);
  }

  /* ══════════════════════════════════════════════════════════
     4. BOOKMARKS
     ══════════════════════════════════════════════════════════ */
  document.addEventListener("click", async (e) => {
    const btn = e.target.closest(".bookmark-btn");
    if (!btn || btn.disabled) return;
    e.preventDefault();
    btn.disabled = true;
    const p = {
      title: btn.dataset.title || "", description: btn.dataset.description || "",
      url: btn.dataset.url || "", image: btn.dataset.image || "",
      source: btn.dataset.source || "", published: btn.dataset.published || "",
    };
    if (!p.url) { showToast("No URL found.", "error"); btn.disabled = false; return; }
    try {
      const res = await fetch("/bookmark/add", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p),
      });
      const d = await res.json();
      if (d.success) { btn.classList.add("bookmarked"); showToast("Bookmarked ✓", "success"); }
      else { showToast(d.message || "Could not bookmark.", "error"); btn.disabled = false; }
    } catch { showToast("Network error.", "error"); btn.disabled = false; }
  });

  /* ══════════════════════════════════════════════════════════
     5. AI PANEL
     ══════════════════════════════════════════════════════════ */
  const panel    = $("ai-panel");
  const backdrop = $("ai-backdrop");
  const closeBtn = $("ai-panel-close");
  const tabs     = panel?.querySelectorAll(".ai-panel__tab");
  const panes    = panel?.querySelectorAll(".ai-tab-pane");
  let currentArticle = {};

  function openPanel(article, initialTab = "summarize") {
    if (!panel) return;
    currentArticle = article;

    const img = $("panel-img");
    if (img) { img.src = article.image || ""; img.alt = article.title || ""; }
    const srcEl = $("panel-source"); if (srcEl) srcEl.textContent = article.source || "";
    const ttl   = $("panel-title");  if (ttl)   ttl.textContent   = article.title  || "";

    ["summarize-result","sentiment-result","translate-result"].forEach(id => {
      const el = $(id); if (el) el.innerHTML = "";
    });

    // Reset translate tab state
    stopSpeaking();
    const goBtn = $("tl-go-btn");
    if (goBtn) {
      goBtn.classList.remove("is-speaking");
      goBtn.disabled = false;
      $("tl-go-icon").textContent = "🌐";
      $("tl-go-label").textContent = "Translate & Read Aloud";
    }
    const stopBtn = $("tl-stop-btn");
    if (stopBtn) stopBtn.classList.add("hidden");
    const waveform = $("tl-waveform");
    if (waveform) waveform.classList.remove("active");

    switchTab(initialTab);
    panel.classList.add("is-open");
    document.body.style.overflow = "hidden";
    setTimeout(() => closeBtn?.focus(), 350);
  }

  function closePanel() {
    panel?.classList.remove("is-open");
    document.body.style.overflow = "";
    stopSpeaking();
  }

  function switchTab(name) {
    tabs?.forEach(t => t.classList.toggle("ai-panel__tab--active", t.dataset.tab === name));
    panes?.forEach(p => p.classList.toggle("ai-tab-pane--active", p.dataset.pane === name));
  }

  closeBtn?.addEventListener("click", closePanel);
  backdrop?.addEventListener("click", closePanel);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closePanel();
      // Safe call — closeVoiceOverlay may not exist if Speech API unavailable
      if (typeof closeVoiceOverlay === "function") closeVoiceOverlay();
    }
  });
  tabs?.forEach(t => t.addEventListener("click", () => switchTab(t.dataset.tab)));

  // Open panel from card
  document.addEventListener("click", (e) => {
    const trigger = e.target.closest(".ai-panel-trigger");
    if (trigger) {
      e.preventDefault();
      const card = trigger.closest(".news-card");
      if (card) openPanel(extractCard(card));
      return;
    }
    const quickBtn = e.target.closest(".card-ai-btn");
    if (quickBtn) {
      e.preventDefault();
      const card = quickBtn.closest(".news-card");
      if (card) openPanel(extractCard(card), quickBtn.dataset.ai);
    }
  });

  function extractCard(card) {
    return {
      title:       card.dataset.title       || card.querySelector(".news-card__title a")?.textContent?.trim() || "",
      description: card.dataset.description || card.querySelector(".news-card__desc")?.textContent?.trim()   || "",
      url:         card.dataset.url         || card.querySelector("a[href]")?.href || "",
      image:       card.dataset.image       || card.querySelector(".news-card__image")?.src || "",
      source:      card.dataset.source      || card.querySelector(".news-card__source-badge")?.textContent?.trim() || "",
      published:   card.dataset.published   || "",
    };
  }

  /* ── Spinner / Error helpers ──────────────────────────────── */
  function showSpinner(id, msg = "Analyzing…") {
    const el = $(id); if (!el) return;
    el.innerHTML = `<div class="ai-spinner">
      <div class="ai-spinner__dot"></div><div class="ai-spinner__dot"></div><div class="ai-spinner__dot"></div>
      <span>${esc(msg)}</span></div>`;
  }
  function showError(id, msg) {
    const el = $(id); if (el) el.innerHTML = `<div class="ai-error">⚠ ${esc(msg)}</div>`;
  }

  /* ══════════════════════════════════════════════════════════
     6. SUMMARIZE  (with bias mode rendering)
     ══════════════════════════════════════════════════════════ */
  async function doSummarize(mode) {
    const label = mode === "abstractive" ? "Running BART model…"
                : mode === "bias"        ? "Checking bias…"
                : "Summarizing…";
    showSpinner("summarize-result", label);
    const btns = panel?.querySelectorAll('[data-action="summarize"]');
    btns?.forEach(b => b.disabled = true);
    try {
      const res = await fetch("/api/summarize", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: currentArticle.title, description: currentArticle.description, mode }),
      });
      const d = await res.json();
      if (d.error) { showError("summarize-result", d.error); return; }

      if (mode === "bias" && d.mode === "bias-check") {
        // Special bias result card
        const biasClass = {
          "Left-leaning": "left", "Right-leaning": "right",
          "Center": "center", "Neutral": "neutral",
        }[d.bias] || "neutral";
        const biasIcon = {
          "Left-leaning": "◀", "Right-leaning": "▶",
          "Center": "⚖️", "Neutral": "⚖️",
        }[d.bias] || "⚖️";
        const kwHtml = d.keywords?.length
          ? d.keywords.map(k => `<span class="ai-bias-result__tag">${esc(k)}</span>`).join("")
          : "";
        $("summarize-result").innerHTML = `
          <div class="ai-bias-result ${biasClass}">
            <div class="ai-bias-result__header">
              <span class="ai-bias-result__icon">${biasIcon}</span>
              <span class="ai-bias-result__title">${esc(d.bias)} · ${d.bias_score}% confidence</span>
            </div>
            <div class="ai-bias-result__detail">${esc(d.summary)}</div>
            ${kwHtml ? `<div class="ai-bias-result__meta">${kwHtml}</div>` : ""}
          </div>`;
      } else {
        $("summarize-result").innerHTML = `
          <div class="ai-summary-card">
            <div class="ai-summary-card__mode">✦ ${esc(d.mode)}</div>
            <p class="ai-summary-card__text">${esc(d.summary)}</p>
          </div>`;
      }
    } catch { showError("summarize-result", "Request failed. Please try again."); }
    finally { btns?.forEach(b => b.disabled = false); }
  }

  /* ══════════════════════════════════════════════════════════
     7. SENTIMENT
     ══════════════════════════════════════════════════════════ */
  async function doAnalyze() {
    showSpinner("sentiment-result", "Detecting sentiment & bias…");
    const btn = panel?.querySelector('[data-action="analyze"]');
    if (btn) btn.disabled = true;
    try {
      const res = await fetch("/api/analyze", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: currentArticle.title, description: currentArticle.description }),
      });
      const d = await res.json();
      if (d.error) { showError("sentiment-result", d.error); return; }

      const polPct  = Math.round(((d.polarity + 1) / 2) * 100);
      const posBar  = d.polarity > 0 ? polPct : 0;
      const negBar  = d.polarity < 0 ? Math.round((1 - (d.polarity + 1) / 2) * 100) : 0;
      const subjPct = Math.round(d.subjectivity * 100);
      const biasMap = {"Left-leaning":"left","Right-leaning":"right","Center":"center","Neutral":"neutral"};
      const lblMap  = {"Positive":"positive","Negative":"negative","Neutral":"neutral"};
      const biasClass = biasMap[d.bias] || "neutral";
      const lblClass  = lblMap[d.label] || "neutral";
      const emoji     = d.label === "Positive" ? "😊" : d.label === "Negative" ? "😔" : "😐";

      const kw = d.keywords?.length
        ? `<div class="ai-keywords"><div class="ai-keywords__label">Key Topics</div>
           <div class="ai-keywords__list">${d.keywords.map(k=>`<span class="ai-keyword">${esc(k)}</span>`).join("")}</div></div>` : "";

      $("sentiment-result").innerHTML = `
        <div class="ai-sentiment-card">
          <div class="ai-sentiment-header">
            <div class="ai-sentiment-label ${lblClass}">${emoji} ${esc(d.label)}</div>
            <span class="ai-sentiment-conf">Confidence: ${Math.round(d.confidence*100)}%</span>
          </div>
          <div class="ai-meter-group">
            <div class="ai-meter-row">
              <span class="ai-meter-label"><span>Positive</span><span>${posBar}%</span></span>
              <div class="ai-meter"><div class="ai-meter__fill ai-meter__fill--pos" data-w="${posBar}"></div></div>
            </div>
            <div class="ai-meter-row">
              <span class="ai-meter-label"><span>Negative</span><span>${negBar}%</span></span>
              <div class="ai-meter"><div class="ai-meter__fill ai-meter__fill--neg" data-w="${negBar}"></div></div>
            </div>
            <div class="ai-meter-row">
              <span class="ai-meter-label"><span>Subjectivity</span><span>${subjPct}%</span></span>
              <div class="ai-meter"><div class="ai-meter__fill ai-meter__fill--subj" data-w="${subjPct}"></div></div>
            </div>
          </div>
          <div class="ai-bias-row">
            <span class="ai-bias-label">Political Bias</span>
            <span class="ai-bias-badge ${biasClass}">${esc(d.bias)} (${Math.round(d.bias_score*100)}%)</span>
          </div>
          ${kw}
        </div>`;

      // Animate meters after a tick
      requestAnimationFrame(() => setTimeout(() => {
        document.querySelectorAll("#sentiment-result .ai-meter__fill[data-w]").forEach(bar => {
          bar.style.width = bar.dataset.w + "%";
        });
      }, 80));

    } catch { showError("sentiment-result", "Request failed. Please try again."); }
    finally { if (btn) btn.disabled = false; }
  }

  /* ══════════════════════════════════════════════════════════
     8A. FACT CHECK
     ══════════════════════════════════════════════════════════ */
  async function doFactCheck() {
    showSpinner("factcheck-result", "Checking facts…");
    const btn = panel?.querySelector('[data-action="factcheck"]');
    if (btn) btn.disabled = true;

    try {
      const res = await fetch("/api/factcheck", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: currentArticle.title }),
      });
      const d = await res.json();

      if (d.error && !d.claims) { showError("factcheck-result", d.error); return; }

      // Always show heuristic rating first
      const iconMap = { green:"✅", red:"🚩", orange:"⚠️", grey:"❓" };
      const color   = d.color || "grey";
      const icon    = iconMap[color] || "❓";
      const noteText = d.no_key
        ? "⚙ Built-in heuristic · Add GOOGLE_FACTCHECK_KEY to .env for live verification"
        : "⚙ Heuristic analysis + Google Fact Check Tools";

      // Google verified claims (shown as bonus if found)
      let claimsHtml = "";
      if (d.claims && d.claims.length > 0) {
        const rows = d.claims.map(c => {
          const rl = (c.rating || "").toLowerCase();
          const rc = rl.includes("true") ? "true" : rl.includes("false") ? "false"
                   : rl.includes("mix")  ? "mixed" : "other";
          return `
            <div class="fc-claim">
              <div class="fc-claim__header">
                <span class="fc-claim__text">${esc(c.text || "Claim")}</span>
                <span class="fc-claim__rating fc-claim__rating--${rc}">${esc(c.rating)}</span>
              </div>
              <div class="fc-claim__meta">
                <span>By ${esc(c.claimant || "Unknown")}</span>
                ${c.date ? `<span>· ${esc(c.date)}</span>` : ""}
                <span>· Checked by ${esc(c.publisher)}</span>
                ${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">View →</a>` : ""}
              </div>
            </div>`;
        }).join("");
        claimsHtml = `
          <div style="margin-top:.875rem">
            <div style="font-size:.7rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;
              color:var(--ink-faint);margin-bottom:.5rem;font-family:var(--fm)">
              ✅ Verified Claims Found
            </div>
            <div class="fc-claims">${rows}</div>
          </div>`;
      }

      $("factcheck-result").innerHTML = `
        <div class="fc-heuristic">
          <div class="fc-heuristic__badge ${esc(color)}">
            <span class="fc-heuristic__icon">${icon}</span>
            <span class="fc-heuristic__rating ${esc(color)}">${esc(d.rating || "Unverified")}</span>
          </div>
          <div class="fc-heuristic__detail">${esc(d.detail || "")}</div>
          ${claimsHtml}
          <div class="fc-heuristic__note">${noteText}</div>
        </div>`;

    } catch { showError("factcheck-result", "Fact check request failed. Please try again."); }
    finally { if (btn) btn.disabled = false; }
  }

  /* ══════════════════════════════════════════════════════════
     8B. GEO ALERT
     ══════════════════════════════════════════════════════════ */
  (async function initGeoAlert() {
    const GEO_DISMISSED_KEY = "newsagg-geo-dismissed";
    if (sessionStorage.getItem(GEO_DISMISSED_KEY)) return;

    const banner   = $("geo-banner");
    const flagEl   = $("geo-flag");
    const locEl    = $("geo-location");
    const subEl    = $("geo-sub");
    const linkEl   = $("geo-link");
    const dismissEl= $("geo-dismiss");
    if (!banner) return;

    try {
      const res  = await fetch("/api/geoalert", { cache: "no-store" });
      const data = await res.json();

      const country = data.country || "Your Region";
      const city    = data.city && data.city !== "Unknown" ? `${data.city}, ` : "";
      const code    = data.country_code || "in";
      const flag    = data.flag || "🌍";

      if (flagEl) flagEl.textContent = flag;
      if (locEl)  locEl.textContent  = `${city}${country}`;
      if (subEl)  subEl.textContent  = data.local
        ? `Local headlines detected for your region`
        : data.message || "Showing default region news";

      if (linkEl) {
        linkEl.href = `/?country=${encodeURIComponent(code)}`;
        linkEl.textContent = `View ${country} News →`;
      }

      // Animate in
      banner.classList.remove("hidden");
      requestAnimationFrame(() => {
        banner.style.opacity = "";
        banner.style.transform = "";
      });

      // Auto-dismiss after 12 seconds
      const autoDismiss = setTimeout(() => hideBanner(), 12000);

      dismissEl?.addEventListener("click", () => {
        clearTimeout(autoDismiss);
        hideBanner();
      });

    } catch { /* Silently ignore geo errors */ }

    function hideBanner() {
      if (!banner) return;
      banner.style.opacity = "0";
      banner.style.transform = "translateX(-50%) translateY(120px)";
      setTimeout(() => banner.classList.add("hidden"), 400);
      sessionStorage.setItem(GEO_DISMISSED_KEY, "1");
    }
  })();
  /* ══════════════════════════════════════════════════════════
     9. TRANSLATE & READ ALOUD
     ══════════════════════════════════════════════════════════ */
  let ttsUtterance   = null;
  let ttsWaveTimer   = null;
  let isSpeaking     = false;

  function stopSpeaking() {
    isSpeaking = false;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    clearInterval(ttsWaveTimer);

    const waveform = $("tl-waveform");
    if (waveform) {
      waveform.classList.remove("active");
      // Reset bar heights
      waveform.querySelectorAll(".tl-waveform__bar").forEach(b => b.style.animationDelay = "");
    }
    const goBtn = $("tl-go-btn");
    if (goBtn) {
      goBtn.classList.remove("is-speaking");
      goBtn.disabled = false;
      $("tl-go-icon").textContent = "🌐";
      $("tl-go-label").textContent = "Translate & Read Aloud";
    }
    const stopBtn = $("tl-stop-btn");
    if (stopBtn) stopBtn.classList.add("hidden");
  }

  async function doTranslateAndSpeak() {
    // If currently speaking, act as stop button
    if (isSpeaking) { stopSpeaking(); return; }

    const langSel  = $("tl-lang");
    const rateSlid = $("tl-rate");
    const lang     = langSel?.value || "hi";
    const rate     = parseFloat(rateSlid?.value || "0.9");
    const langName = (window.NEWSAGG_LANGS || {})[lang] || lang;

    const textToProcess = `${currentArticle.title || ""}. ${currentArticle.description || ""}`.trim().slice(0, 500);
    if (!textToProcess) { showError("translate-result", "No article text available."); return; }

    // Update button to loading state
    const goBtn = $("tl-go-btn");
    if (goBtn) {
      goBtn.disabled = true;
      $("tl-go-icon").textContent = "⏳";
      $("tl-go-label").textContent = `Translating to ${langName}…`;
    }

    showSpinner("translate-result", `Translating to ${langName}…`);

    let translatedText = textToProcess;

    // Skip translation if English selected
    if (lang !== "en") {
      try {
        const res  = await fetch("/api/translate", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: textToProcess, lang }),
        });
        const data = await res.json();

        if (data.error || data.method === "unavailable") {
          showError("translate-result", data.error || "Translation unavailable. Trying to speak in English instead.");
          translatedText = textToProcess; // fall back to English
        } else {
          translatedText = data.translated;

          // Show translated text card
          $("translate-result").innerHTML = `
            <div class="tl-result-card">
              <div class="tl-result-card__header">
                <span class="tl-result-card__lang">🌐 ${esc(langName)}</span>
                <span class="tl-result-card__method">via ${esc(data.method)}</span>
              </div>
              <p class="tl-result-card__text">${esc(translatedText)}</p>
            </div>`;
        }
      } catch {
        showError("translate-result", "Translation failed. Speaking in English.");
        translatedText = textToProcess;
      }
    } else {
      $("translate-result").innerHTML = `
        <div class="tl-result-card">
          <div class="tl-result-card__header">
            <span class="tl-result-card__lang">🔊 English</span>
          </div>
          <p class="tl-result-card__text">${esc(translatedText)}</p>
        </div>`;
    }

    // ── Now speak the (translated) text ───────────────────────
    if (!("speechSynthesis" in window)) {
      showError("translate-result", "Your browser doesn't support speech synthesis.");
      if (goBtn) { goBtn.disabled = false; $("tl-go-icon").textContent = "🌐"; $("tl-go-label").textContent = "Translate & Read Aloud"; }
      return;
    }

    // Ensure voices are loaded (Chrome loads them async)
    await ensureVoices();

    ttsUtterance        = new SpeechSynthesisUtterance(translatedText.slice(0, 800));
    ttsUtterance.lang   = lang;
    ttsUtterance.rate   = rate;
    ttsUtterance.pitch  = 1;
    ttsUtterance.volume = 1;

    // Find best matching voice
    const voices  = window.speechSynthesis.getVoices();
    const langPre = lang.split("-")[0];
    const voice   = voices.find(v => v.lang === lang)
                 || voices.find(v => v.lang.startsWith(langPre))
                 || voices.find(v => v.lang.startsWith("en")); // absolute fallback
    if (voice) ttsUtterance.voice = voice;

    // UI: speaking state
    isSpeaking = true;
    if (goBtn) {
      goBtn.disabled = false; // re-enable so user can click to stop
      goBtn.classList.add("is-speaking");
      $("tl-go-icon").textContent = "⏸";
      $("tl-go-label").textContent = "Speaking… (click to stop)";
    }
    const stopBtn = $("tl-stop-btn");
    if (stopBtn) stopBtn.classList.remove("hidden");

    // Animate waveform bars
    const waveform = $("tl-waveform");
    if (waveform) {
      waveform.classList.add("active");
      waveform.querySelectorAll(".tl-waveform__bar").forEach((bar, i) => {
        bar.style.animationDelay = `${(i * 0.07).toFixed(2)}s`;
      });
    }

    ttsUtterance.onend = () => {
      isSpeaking = false;
      stopSpeaking();
    };
    ttsUtterance.onerror = (err) => {
      isSpeaking = false;
      stopSpeaking();
      // Only show error for non-interruption errors
      if (err.error !== "interrupted" && err.error !== "canceled") {
        showError("translate-result", `Speech error: ${err.error || "unknown"}. Try a different browser or language.`);
      }
    };

    // Chrome bug: speechSynthesis pauses after ~15s, need periodic resume
    clearInterval(ttsWaveTimer);
    ttsWaveTimer = setInterval(() => {
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();
      if (!window.speechSynthesis.speaking) {
        clearInterval(ttsWaveTimer);
      }
    }, 5000);

    window.speechSynthesis.speak(ttsUtterance);
  }

  // Wait for voices to be populated (Chrome loads them asynchronously)
  function ensureVoices() {
    return new Promise(resolve => {
      const voices = window.speechSynthesis.getVoices();
      if (voices.length > 0) { resolve(voices); return; }
      // Chrome fires onvoiceschanged
      const handler = () => resolve(window.speechSynthesis.getVoices());
      window.speechSynthesis.addEventListener("voiceschanged", handler, { once: true });
      setTimeout(() => resolve(window.speechSynthesis.getVoices()), 1000); // safety fallback
    });
  }

  // Speed slider label
  const rateSlider = $("tl-rate");
  const rateLabel  = $("tl-rate-val");
  rateSlider?.addEventListener("input", () => {
    if (rateLabel) rateLabel.textContent = parseFloat(rateSlider.value).toFixed(1) + "×";
  });

  // Translate & Speak button
  $("tl-go-btn")?.addEventListener("click", doTranslateAndSpeak);

  // Stop button
  $("tl-stop-btn")?.addEventListener("click", stopSpeaking);

  // Wire up all AI action buttons
  document.addEventListener("click", (e) => {
    const btn = e.target.closest(".ai-action-btn[data-action]");
    if (!btn) return;
    const { action, mode } = btn.dataset;
    if (action === "summarize") doSummarize(mode || "short");
    if (action === "analyze")   doAnalyze();
    if (action === "factcheck") doFactCheck();
  });

  /* ══════════════════════════════════════════════════════════
     WEATHER WIDGET
     Uses: browser Geolocation → Open-Meteo API (free, no key)
           + ip-api.com fallback if location denied
     ══════════════════════════════════════════════════════════ */
  (async function initWeather() {
    const WMO_ICONS = {
      0:"☀️",1:"🌤️",2:"⛅",3:"☁️",
      45:"🌫️",48:"🌫️",
      51:"🌦️",53:"🌦️",55:"🌧️",
      61:"🌧️",63:"🌧️",65:"🌧️",
      71:"🌨️",73:"🌨️",75:"❄️",
      80:"🌦️",81:"🌧️",82:"⛈️",
      95:"⛈️",96:"⛈️",99:"⛈️",
    };
    const WMO_DESC = {
      0:"Clear sky",1:"Mainly clear",2:"Partly cloudy",3:"Overcast",
      45:"Foggy",48:"Foggy",
      51:"Light drizzle",53:"Drizzle",55:"Heavy drizzle",
      61:"Light rain",63:"Rain",65:"Heavy rain",
      71:"Light snow",73:"Snow",75:"Heavy snow",
      80:"Rain showers",81:"Rain showers",82:"Violent showers",
      95:"Thunderstorm",96:"Thunderstorm",99:"Thunderstorm",
    };

    function getIcon(code) { return WMO_ICONS[code] ?? "🌡️"; }
    function getDesc(code) { return WMO_DESC[code]  ?? "Unknown"; }

    async function fetchWeather(lat, lon, cityName) {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}`
        + `&current=temperature_2m,weathercode,relativehumidity_2m,windspeed_10m`
        + `&windspeed_unit=kmh&timezone=auto`;

      const res  = await fetch(url);
      const data = await res.json();
      const cur  = data.current;

      const temp     = Math.round(cur.temperature_2m);
      const code     = cur.weathercode;
      const humidity = cur.relativehumidity_2m;
      const wind     = Math.round(cur.windspeed_10m);
      const icon     = getIcon(code);
      const desc     = getDesc(code);

      // Navbar mini widget
      const wIcon = $("w-icon");  if (wIcon)  wIcon.textContent  = icon;
      const wTemp = $("w-temp");  if (wTemp)  wTemp.textContent  = `${temp}°`;
      const wDesc = $("w-desc");  if (wDesc)  wDesc.textContent  = desc;

      // Hover card
      const wcIcon = $("wc-icon"); if (wcIcon) wcIcon.textContent = icon;
      const wcCity = $("wc-city"); if (wcCity) wcCity.textContent = cityName;
      const wcDesc = $("wc-desc"); if (wcDesc) wcDesc.textContent = desc;
      const wcTemp = $("wc-temp"); if (wcTemp) wcTemp.textContent = `${temp}°C`;
      const wcHum  = $("wc-humidity"); if (wcHum)  wcHum.textContent  = `${humidity}%`;
      const wcWind = $("wc-wind");     if (wcWind) wcWind.textContent = `${wind} km/h`;
    }

    // Try browser geolocation first (most accurate)
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            const { latitude: lat, longitude: lon } = pos.coords;
            // Reverse geocode city name using open-meteo nominatim
            let city = "Your Location";
            try {
              const geo = await fetch(
                `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json`,
                { headers: { "Accept-Language": "en" } }
              );
              const gd = await geo.json();
              city = gd.address?.city || gd.address?.town || gd.address?.village || gd.address?.county || "Your Location";
            } catch {}
            await fetchWeather(lat, lon, city);
          } catch { fallbackToIP(); }
        },
        () => fallbackToIP(),   // permission denied → use IP
        { timeout: 6000 }
      );
    } else {
      fallbackToIP();
    }

    // IP-based location fallback
    async function fallbackToIP() {
      try {
        const geo = await fetch("https://ipapi.co/json/", { cache: "no-store" });
        const d   = await geo.json();
        const lat  = d.latitude  || 20.59;
        const lon  = d.longitude || 78.96;
        const city = d.city || d.region || "India";
        await fetchWeather(lat, lon, city);
      } catch {
        // Complete failure — hide widget gracefully
        const w = $("weather-widget");
        if (w) w.style.display = "none";
      }
    }
  })();

  /* ══════════════════════════════════════════════════════════
     9. VOICE SEARCH
     ──────────────────────────────────────────────────────────
     SINGLE-RECOGNIZER architecture:
       One SpeechRecognition instance, always continuous.
       State machine:
         IDLE       → listening silently for "Hey News" wake word
         OVERLAY    → overlay open, collecting search query
       Both "Hey News" AND mic button click lead to OVERLAY state
       with the exact same UI and behaviour.
     ══════════════════════════════════════════════════════════ */

  const WAKE_PHRASE    = "hey news";
  const SpeechRecog    = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voiceOverlay   = $("voice-overlay");
  const voiceOrb       = $("voice-orb");
  const voicePrompt    = $("voice-prompt");
  const voiceTranscr   = $("voice-transcript");
  const micBtn         = $("mic-btn");
  const voiceStatus    = $("voice-status");
  const voiceStatusTxt = $("voice-status-text");
  const searchInput    = $("search-input");
  const searchForm     = $("search-form");

  if (!SpeechRecog) {
    if (micBtn) {
      micBtn.title = "Voice search not supported in this browser (use Chrome/Edge)";
      micBtn.style.opacity = "0.35";
      micBtn.style.pointerEvents = "none";
    }
  } else {

    // ── State ────────────────────────────────────────────────
    const STATE = { IDLE: "idle", OVERLAY: "overlay", STOPPED: "stopped" };
    let voiceState      = STATE.STOPPED;
    let recognizer      = null;
    let silenceTimer    = null;
    let restartTimer    = null;
    let builtTranscript = "";   // accumulates final results
    let interimText     = "";   // current interim chunk
    let waveAnimTimer   = null;
    const voiceWave     = $("voice-waveform");

    // ── Create & start recognizer ─────────────────────────────
    function startRecognizer() {
      clearTimeout(restartTimer);

      // Hard-stop any existing instance first
      if (recognizer) {
        recognizer.onend   = null;
        recognizer.onerror = null;
        recognizer.onresult = null;
        try { recognizer.abort(); } catch {}
        recognizer = null;
      }

      recognizer = new SpeechRecog();
      recognizer.continuous     = true;
      recognizer.interimResults = true;
      recognizer.lang           = "en-US";
      recognizer.maxAlternatives = 1;

      recognizer.onstart = () => {
        // Only animate orb when overlay is open
        if (voiceState === STATE.OVERLAY) {
          setListeningUI(true);
        }
      };

      recognizer.onresult = (e) => {
        // Accumulate transcript correctly — don't reset finalTranscript every event
        let newFinal  = "";
        let newInterim = "";

        for (let i = e.resultIndex; i < e.results.length; i++) {
          const text = e.results[i][0].transcript;
          if (e.results[i].isFinal) {
            newFinal += text + " ";
          } else {
            newInterim += text;
          }
        }

        if (newFinal) builtTranscript += newFinal;
        interimText = newInterim;

        const fullText = (builtTranscript + interimText).trim();
        const fullLower = fullText.toLowerCase();

        // ── Helper: strip ALL occurrences of wake phrase ────────
        function stripWake(t) {
          return t.replace(/hey\s*news[,.\s]*/gi, "").replace(/\s{2,}/g, " ").trim();
        }

        // ── IDLE state: watch for wake word ────────────────────
        if (voiceState === STATE.IDLE) {
          if (fullLower.includes(WAKE_PHRASE)) {
            builtTranscript = "";   // discard everything — start fresh
            interimText     = "";
            playWakeBeep();
            transitionToOverlay("\uD83C\uDFA4 Listening\u2026 say your search now");
          }
          return; // never update UI in idle state
        }

        // ── OVERLAY state: show live transcript ────────────────
        if (voiceState === STATE.OVERLAY) {
          const display = stripWake(builtTranscript + interimText);
          if (voiceTranscr) voiceTranscr.textContent = display;
          if (searchInput)  searchInput.value = display;
          clearTimeout(silenceTimer);
          if (display.length > 1) scheduleAutoSubmit(display);
        }      };

      recognizer.onerror = (e) => {
        // "aborted" and "no-speech" are normal — just restart
        if (e.error === "aborted" || e.error === "no-speech") {
          scheduleRestart(300);
          return;
        }
        if (e.error === "not-allowed" || e.error === "service-not-allowed") {
          if (voiceState === STATE.OVERLAY) {
            setVoicePrompt("❌ Microphone permission denied.\nAllow mic access in browser settings.");
            setTimeout(closeVoiceOverlay, 3000);
          }
          voiceState = STATE.STOPPED;
          return;
        }
        // All other errors: restart after short delay
        scheduleRestart(1000);
      };

      recognizer.onend = () => {
        // Auto-restart unless we deliberately stopped
        if (voiceState !== STATE.STOPPED) {
          scheduleRestart(200);
        } else {
          setListeningUI(false);
        }
      };

      builtTranscript = "";
      interimText     = "";

      try {
        recognizer.start();
      } catch (err) {
        // "already started" race condition — try again shortly
        scheduleRestart(500);
      }
    }

    function scheduleRestart(ms = 300) {
      clearTimeout(restartTimer);
      if (voiceState === STATE.STOPPED) return;
      restartTimer = setTimeout(startRecognizer, ms);
    }

    // ── State transitions ─────────────────────────────────────
    function beginListening() {
      // Called on first mic click or first keyboard press
      // Starts recognizer in IDLE mode (no overlay, just wake-word watching)
      voiceState = STATE.IDLE;
      startRecognizer();
    }

    function transitionToOverlay(prompt = "Listening…") {
      voiceState = STATE.OVERLAY;
      builtTranscript = "";
      interimText     = "";

      // Open overlay UI
      if (voiceOverlay) voiceOverlay.classList.remove("hidden");
      if (voiceTranscr) voiceTranscr.textContent = "";
      setVoicePrompt(prompt);
      if (voiceStatus)    voiceStatus.classList.remove("hidden");
      if (voiceStatusTxt) voiceStatusTxt.textContent = "Listening…";
      setListeningUI(true);
      animateVoiceWaveform(true);
    }

    function closeVoiceOverlay() {
      clearTimeout(silenceTimer);
      if (voiceOverlay)  voiceOverlay.classList.add("hidden");
      if (voiceStatus)   voiceStatus.classList.add("hidden");
      setListeningUI(false);
      animateVoiceWaveform(false);
      builtTranscript = "";
      interimText     = "";

      // Go back to IDLE (keep listening for wake word)
      voiceState = STATE.IDLE;
      // Recognizer is still running — just change state, no restart needed
    }

    function scheduleAutoSubmit(text) {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => {
        // Final safety strip of wake phrase before submitting
        const clean = text.replace(/hey\s*news[,.\s]*/gi, "").replace(/\s{2,}/g, " ").trim();
        if (clean.length > 1) submitVoiceSearch(clean);
      }, 1800);
    }

    function submitVoiceSearch(query) {
      clearTimeout(silenceTimer);
      const clean = query.trim();
      if (!clean) return;

      // Fill search box and close overlay
      if (searchInput) searchInput.value = clean;
      closeVoiceOverlay();
      showToast(`🎤 Searching: "${clean}"`, "default", 2500);

      // Small delay so UI settles before navigation
      setTimeout(() => {
        if (searchForm) searchForm.submit();
      }, 350);
    }

    // ── UI helpers ────────────────────────────────────────────
    function setVoicePrompt(text) {
      if (voicePrompt)    voicePrompt.textContent    = text;
      if (voiceStatusTxt) voiceStatusTxt.textContent = text;
    }

    function setListeningUI(active) {
      if (voiceOrb) voiceOrb.classList.toggle("is-listening", active);
      if (micBtn)   micBtn.classList.toggle("is-listening",   active);
    }

    function animateVoiceWaveform(active) {
      clearInterval(waveAnimTimer);
      if (!voiceWave) return;
      const bars = voiceWave.querySelectorAll(".voice-waveform__bar");
      if (!active) {
        bars.forEach(b => {
          b.style.height     = "4px";
          b.style.opacity    = "0.25";
          b.style.transition = "height 0.3s ease";
        });
        return;
      }
      function tick() {
        bars.forEach(b => {
          const h = Math.floor(Math.random() * 30) + 4;
          b.style.height     = h + "px";
          b.style.opacity    = (0.4 + (h / 34) * 0.6).toFixed(2);
          b.style.transition = `height ${(Math.random() * 0.08 + 0.04).toFixed(2)}s ease`;
        });
      }
      tick();
      waveAnimTimer = setInterval(tick, 100);
    }

    function playWakeBeep() {
      try {
        const ctx  = new (window.AudioContext || window.webkitAudioContext)();
        const osc  = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        // Two-tone rising beep (like Siri)
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.linearRampToValueAtTime(880, ctx.currentTime + 0.15);
        osc.type = "sine";
        gain.gain.setValueAtTime(0.18, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.3);
      } catch {}
    }

    // ── Event listeners ───────────────────────────────────────

    // Mic button: toggle overlay
    micBtn?.addEventListener("click", () => {
      if (voiceState === STATE.OVERLAY) {
        closeVoiceOverlay();
      } else {
        // If recognizer isn't running yet, start it
        if (voiceState === STATE.STOPPED) {
          voiceState = STATE.IDLE; // will be set to OVERLAY immediately below
        }
        transitionToOverlay("Listening…");
        // If recognizer not running, start it now
        if (!recognizer) startRecognizer();
      }
    });

    $("voice-overlay-close")?.addEventListener("click", closeVoiceOverlay);

    voiceOverlay?.addEventListener("click", (e) => {
      if (e.target === voiceOverlay) closeVoiceOverlay();
    });

    // ── Bootstrap: start listening on first user gesture ──────
    // (browsers require user gesture before mic permission prompt)
    let hasStarted = false;
    function bootstrap() {
      if (hasStarted) return;
      hasStarted = true;
      voiceState = STATE.IDLE;
      startRecognizer();
    }

    // Start on any interaction
    document.addEventListener("click",   bootstrap, { once: true });
    document.addEventListener("keydown", bootstrap, { once: true });
    document.addEventListener("scroll",  bootstrap, { once: true });

  } // end SpeechRecog block

  // closeVoiceOverlay needs to be callable from Escape keydown above
  // Define a safe no-op fallback for when SpeechRecog is unavailable
  if (!window.SpeechRecognition && !window.webkitSpeechRecognition) {
    // eslint-disable-next-line no-unused-vars
    var closeVoiceOverlay = function() {};
  }

  /* ══════════════════════════════════════════════════════════
     10. CARD TILT
     ══════════════════════════════════════════════════════════ */
  if (!window.matchMedia("(pointer:coarse)").matches &&
      !window.matchMedia("(prefers-reduced-motion:reduce)").matches) {
    document.querySelectorAll(".news-card").forEach(card => {
      card.addEventListener("mousemove", e => {
        const r = card.getBoundingClientRect();
        const dx = (e.clientX - r.left - r.width  / 2) / (r.width  / 2);
        const dy = (e.clientY - r.top  - r.height / 2) / (r.height / 2);
        card.style.transform  = `translateY(-6px) rotateX(${(-dy*3).toFixed(2)}deg) rotateY(${(dx*3).toFixed(2)}deg)`;
        card.style.transition = "transform .1s ease";
      });
      card.addEventListener("mouseleave", () => {
        card.style.transform  = "";
        card.style.transition = "transform .35s cubic-bezier(.34,1.2,.64,1)";
      });
    });
  }

  /* ══════════════════════════════════════════════════════════
     11. SCROLL-REVEAL
     ══════════════════════════════════════════════════════════ */
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      entries => entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.style.animationPlayState = "running";
          io.unobserve(entry.target);
        }
      }),
      { threshold: 0.1 }
    );
    document.querySelectorAll(".news-card").forEach((card, i) => {
      if (i >= 4) { card.style.animationPlayState = "paused"; io.observe(card); }
    });
  }

  /* ══════════════════════════════════════════════════════════
     12. LOADING INDICATOR
     ══════════════════════════════════════════════════════════ */
  const loadingEl = $("loading");
  if (loadingEl) {
    document.addEventListener("click", (e) => {
      const a = e.target.closest("a[href]");
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (href.startsWith("http") || href.startsWith("#") ||
          href.startsWith("javascript") || a.target === "_blank") return;
      loadingEl.classList.remove("hidden");
    });
    window.addEventListener("pageshow", () => loadingEl.classList.add("hidden"));
  }



  /* ══════════════════════════════════════════════════════════
     SCROLL PROGRESS BAR
     ══════════════════════════════════════════════════════════ */
  const scrollBar = $("scroll-progress");
  if (scrollBar) {
    window.addEventListener("scroll", () => {
      const doc  = document.documentElement;
      const pct  = (doc.scrollTop / (doc.scrollHeight - doc.clientHeight)) * 100;
      scrollBar.style.width = Math.min(pct, 100) + "%";
    }, { passive: true });
  }

  /* ══════════════════════════════════════════════════════════
     BREAKING NEWS TICKER
     Pulls from window.NEWSAGG_ARTICLES (passed from template)
     Auto-refreshes every 5 minutes
     ══════════════════════════════════════════════════════════ */
  function buildTicker(articles) {
    const inner = $("ticker-inner");
    if (!inner) return;
    if (!articles || articles.length === 0) {
      inner.innerHTML = '<span class="breaking-ticker__loading">No headlines available</span>';
      return;
    }
    // Show top 8 headlines, duplicated for seamless loop
    const top = articles.slice(0, 8);
    const items = [...top, ...top].map(a =>
      `<a class="breaking-ticker__item" href="${a.url || '#'}" target="_blank" rel="noopener">${a.title || ''}</a>`
    ).join("");
    inner.innerHTML = items;
    // Adjust animation speed based on total content width
    const totalChars = top.reduce((s, a) => s + (a.title || "").length, 0);
    const duration   = Math.max(25, totalChars * 0.18);
    inner.style.animationDuration = duration + "s";
  }

  buildTicker(window.NEWSAGG_ARTICLES || []);

  /* ══════════════════════════════════════════════════════════
     DAILY AI DIGEST
     Summarises top 5 articles from the current page feed
     ══════════════════════════════════════════════════════════ */
  const digestBtn      = $("digest-btn");
  const digestModal    = $("digest-modal");
  const digestBackdrop = $("digest-backdrop");
  const digestClose    = $("digest-close");
  const digestBody     = $("digest-body");
  const digestRefresh  = $("digest-refresh");
  const digestDate     = $("digest-date");

  // Set today's date
  if (digestDate) {
    digestDate.textContent = new Date().toLocaleDateString("en-IN", {
      weekday:"short", day:"numeric", month:"short", year:"numeric"
    });
  }

  function openDigest() {
    if (!digestModal) return;
    digestModal.classList.remove("hidden");
    document.body.style.overflow = "hidden";
    generateDigest();
  }

  function closeDigest() {
    digestModal?.classList.add("hidden");
    document.body.style.overflow = "";
  }

  async function generateDigest() {
    if (!digestBody) return;

    const articles = (window.NEWSAGG_ARTICLES || []).slice(0, 5);
    if (articles.length === 0) {
      digestBody.innerHTML = `<div class="ai-error">⚠ No articles available to summarise. Browse to a news page first.</div>`;
      return;
    }

    // Show loading
    digestBody.innerHTML = `
      <div class="digest-loading">
        <div class="digest-loading__dots"><span></span><span></span><span></span></div>
        <p>Summarising today's top ${articles.length} stories…</p>
      </div>`;

    // Summarise each article (in parallel)
    const summaries = await Promise.all(articles.map(async (a) => {
      try {
        const res = await fetch("/api/summarize", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: a.title, description: a.description, mode: "short" }),
        });
        const d = await res.json();

        // Get sentiment for tone badge
        const sRes = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: a.title, description: a.description }),
        });
        const s = await sRes.json();

        return { ...a, summary: d.summary || a.description, sentiment: s.label || "Neutral" };
      } catch {
        return { ...a, summary: a.description || "No summary available.", sentiment: "Neutral" };
      }
    }));

    // Render digest
    const storiesHtml = summaries.map((a, i) => {
      const sentClass = (a.sentiment || "neutral").toLowerCase();
      return `
        <div class="digest-story">
          <span class="digest-story__num">Story ${i + 1} of ${summaries.length}</span>
          <div class="digest-story__title">${esc(a.title || "")}</div>
          <div class="digest-story__summary">${esc(a.summary || "")}</div>
          <div class="digest-story__meta">
            <span class="digest-story__source">${esc(a.source || "")}</span>
            <span class="digest-story__sentiment ${sentClass}">${a.sentiment}</span>
            ${a.url ? `<a class="digest-story__link" href="${esc(a.url)}" target="_blank" rel="noopener">Read full →</a>` : ""}
          </div>
        </div>`;
    }).join("");

    digestBody.innerHTML = `
      <div class="digest-intro">
        ✦ Your personalised AI briefing — ${summaries.length} top stories summarised from today's headlines.
      </div>
      ${storiesHtml}`;
  }

  digestBtn?.addEventListener("click", openDigest);
  digestClose?.addEventListener("click", closeDigest);
  digestBackdrop?.addEventListener("click", closeDigest);
  digestRefresh?.addEventListener("click", generateDigest);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && digestModal && !digestModal.classList.contains("hidden")) closeDigest();
  });

  /* ══════════════════════════════════════════════════════════
     SHARE BUTTON
     Native share API → WhatsApp / Twitter / Copy fallback
     ══════════════════════════════════════════════════════════ */
  let activeSharePopup = null;

  document.addEventListener("click", async (e) => {
    const btn = e.target.closest(".share-btn");

    // Close any open share popup on outside click
    if (!btn && activeSharePopup) {
      activeSharePopup.remove();
      activeSharePopup = null;
      return;
    }
    if (!btn) return;

    e.stopPropagation();

    // Close existing popup first
    if (activeSharePopup) { activeSharePopup.remove(); activeSharePopup = null; return; }

    const title = btn.dataset.title || "Check out this article";
    const url   = btn.dataset.url   || window.location.href;
    const text  = `${title} — ${url}`;

    // Use native share API if available (mobile)
    if (navigator.share) {
      try { await navigator.share({ title, url }); return; } catch {}
    }

    // Show custom share popup
    const popup = document.createElement("div");
    popup.className = "share-popup";
    popup.innerHTML = `
      <button class="share-popup__btn share-popup__btn--whatsapp" data-action="whatsapp">💬 WhatsApp</button>
      <button class="share-popup__btn share-popup__btn--twitter" data-action="twitter">𝕏 Twitter</button>
      <button class="share-popup__btn share-popup__btn--copy" data-action="copy">🔗 Copy</button>`;

    popup.addEventListener("click", async (pe) => {
      const action = pe.target.closest("[data-action]")?.dataset.action;
      if (action === "whatsapp") {
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
      } else if (action === "twitter") {
        window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}`, "_blank");
      } else if (action === "copy") {
        try {
          await navigator.clipboard.writeText(url);
          showToast("Link copied!", "success");
        } catch {
          showToast("Could not copy link", "error");
        }
      }
      popup.remove();
      activeSharePopup = null;
    });

    btn.closest(".news-card__actions").appendChild(popup);
    activeSharePopup = popup;
  });

})(); // end IIFE
