(() => {
  "use strict";

  const KEYS = { SET: "got_reader_settings_v1", PROG: "got_reader_progress_v1", TTS: "got_reader_edge_tts_v1" };
  const DEF_SET = { mode: "interleaved", theme: "sepia", font: "Lora", fontSize: 18, lineHeight: 1.75 };
  const DEF_TTS = { mode: "vi", rate: 1, voiceEn: "en-GB-RyanNeural", voiceVi: "vi_VN-vais1000-medium" };
  const FONTS = { Lora: '"Lora",Georgia,serif', Merriweather: '"Merriweather",Georgia,serif', Georgia: 'Georgia,"Times New Roman",serif' };
  const GALLERY_MAIN = [
    ["assets/images/cover.jpeg", "Bìa sách — A Game of Thrones"],
    ["assets/images/00005.jpg", "Trang nhan đề gốc"],
    ["assets/images/00006.jpg", "Bản đồ Phương Bắc (The North)"],
    ["assets/images/00007.jpg", "Bản đồ Phương Nam (The South)"],
  ];
  const GALLERY_CRESTS = [
    ["00009.jpg", "House Baratheon"], ["00010.jpg", "House Stark"], ["00011.jpg", "House Lannister"],
    ["00012.jpg", "House Arryn"], ["00013.jpg", "House Tully"], ["00014.jpg", "House Tyrell"],
    ["00015.jpg", "House Greyjoy"], ["00016.jpg", "House Martell"], ["00017.jpg", "House Targaryen"],
  ];

  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => document.querySelectorAll(sel);

  const el = {
    html: document.documentElement,
    progressBar: $("readingProgressBar"), toolbarChapter: $("toolbarChapterLabel"),
    tocDrawer: $("tocDrawer"), drawerBackdrop: $("drawerBackdrop"), tocProgress: $("tocProgressText"),
    tocFilter: $("tocFilterInput"), tocList: $("tocList"),
    searchBar: $("searchBar"), searchInput: $("chapterSearchInput"), searchInfo: $("searchMatchInfo"),
    settingsPanel: $("settingsPanel"), fontSizeSlider: $("fontSizeSlider"), fontSizeVal: $("fontSizeValue"),
    lhSlider: $("lineHeightSlider"), lhVal: $("lineHeightValue"),
    metaBadge: $("chapterMetaBadge"), titleEn: $("chapterTitleEn"), titleVi: $("chapterTitleVi"),
    tapActions: $("tapRevealActions"), content: $("chapterContent"),
    btnPrevCh: $("btnPrevChapter"), btnNextCh: $("btnNextChapter"),
    galleryModal: $("galleryModal"), galleryMain: $("galleryMainGrid"), galleryCrests: $("galleryCrestGrid"),
    lightbox: $("lightbox"), lightboxImg: $("lightboxImg"), lightboxCap: $("lightboxCaption"),
    ttsPlayer: $("ttsPlayer"), seekBar: $("ttsSeekBar"), timeCur: $("ttsTimeCurrent"), timeTot: $("ttsTimeTotal"),
    playIcon: $("ttsPlayIcon"), ttsStatus: $("ttsStatusText"),
    btnPreload: $("btnPreloadChapter"), btnVoices: $("btnToggleVoices"), voicesDrawer: $("ttsVoicesDrawer"),
    voiceEn: $("voiceSelectEn"), voiceVi: $("voiceSelectVi"), toast: $("toast"),
  };

  const state = {
    set: { ...DEF_SET },
    chapters: [],
    chapterCache: new Map(),
    chId: null,
    chData: null,
    tocText: "",
    tocOnlyDone: false,
    matches: [],
    matchIdx: -1,
    observer: null,
    saveTimer: 0,
    scrollRaf: 0,
    tts: {
      ok: false, api: false, manifest: {}, bookManifest: {}, set: { ...DEF_TTS },
      audio: new Audio(), playing: false, paused: false, idx: -1, lang: "vi", tok: 0,
      bookActive: false, bookChId: null, bookLang: null, bookTs: null,
      blobs: new Map(), activeAbort: null, prefetchAbort: null, preloadAbort: null, preloading: false,
    },
  };

  /* ---------- Utilities ---------- */
  const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const md = (s) => esc(s).replace(/\*([^*]+)\*/g, "<em>$1</em>");
  const fmtTime = (sec) => {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec), m = Math.floor(s / 60), r = s % 60;
    return `${m}:${r < 10 ? "0" : ""}${r}`;
  };
  const readStore = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || "{}") }; } catch { return { ...d }; } };
  const writeStore = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const toast = (msg) => {
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.toast.classList.add("hidden"), 2500);
  };
  const fetchJson = async (url) => {
    try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch { return null; }
  };

  /* ---------- Settings & Progress ---------- */
  function applySettings() {
    const { mode, theme, font, fontSize, lineHeight } = state.set;
    el.html.dataset.mode = mode;
    el.html.dataset.theme = theme;
    el.html.style.setProperty("--reader-font", FONTS[font] || FONTS.Lora);
    el.html.style.setProperty("--reader-size", `${fontSize}px`);
    el.html.style.setProperty("--reader-lh", String(lineHeight));
    $$(".mode-btn").forEach((b) => { const a = b.dataset.mode === mode; b.classList.toggle("active", a); b.setAttribute("aria-selected", String(a)); });
    $$(".theme-btn").forEach((b) => b.classList.toggle("active", b.dataset.theme === theme));
    $$(".font-btn").forEach((b) => b.classList.toggle("active", b.dataset.font === font));
    el.fontSizeSlider.value = String(fontSize); el.fontSizeVal.textContent = `${fontSize}px`;
    el.lhSlider.value = String(lineHeight); el.lhVal.textContent = Number(lineHeight).toFixed(2);
    el.tapActions.classList.toggle("hidden", mode !== "tap-to-reveal");
  }

  function saveProgress(chId, paraId) {
    const p = readStore(KEYS.PROG, {});
    p.lastChapterId = chId;
    if (paraId) { p.paragraphs = p.paragraphs || {}; p.paragraphs[chId] = paraId; }
    writeStore(KEYS.PROG, p);
  }

  /* ---------- Data & TOC ---------- */
  async function loadChapterJson(chId) {
    if (state.chapterCache.has(chId)) return state.chapterCache.get(chId);
    let data = await fetchJson(`../data/bilingual/${chId}.json`);
    let translated = true;
    if (!data) { translated = false; data = await fetchJson(`../data/en/${chId}.json`); }
    if (!data) return null;
    const entry = { data, translated };
    if (state.chapterCache.size >= 15) state.chapterCache.delete(state.chapterCache.keys().next().value);
    state.chapterCache.set(chId, entry);
    return entry;
  }

  async function initData() {
    const [biToc, enToc] = await Promise.all([fetchJson("../data/bilingual/toc.json"), fetchJson("../data/en/toc.json")]);
    const biMap = new Map((biToc?.chapters || []).map((c) => [c.chapter_id, c]));
    state.chapters = (enToc?.chapters || biToc?.chapters || []).map((c) => {
      const bi = biMap.get(c.chapter_id);
      return { ...c, title_vi: bi ? bi.title_vi : null, translated: Boolean(bi) };
    });

    const done = state.chapters.filter((c) => c.translated).length;
    el.tocProgress.textContent = `Đã dịch: ${done} / ${state.chapters.length} mục`;
    renderToc();

    const saved = readStore(KEYS.PROG, {});
    let startId = saved.lastChapterId;
    if (!startId || !state.chapters.some((c) => c.chapter_id === startId)) {
      const list = state.chapters.filter((c) => c.translated);
      startId = list.length ? list[list.length - 1].chapter_id : state.chapters[0]?.chapter_id;
    }
    if (startId) await openChapter(startId, saved.paragraphs?.[startId] || null);
  }

  function renderToc() {
    const q = state.tocText.trim().toLowerCase();
    const groups = {
      front_matter: ["Phần mở đầu (Front Matter)", []],
      chapter: ["Các chương truyện chính", []],
      appendix: ["Phụ lục & Gia phả (Appendix)", []],
    };
    for (const c of state.chapters) {
      if (state.tocOnlyDone && !c.translated) continue;
      if (q && !`${c.chapter_id} ${c.title_en} ${c.title_vi || ""}`.toLowerCase().includes(q)) continue;
      (groups[c.section_type] || groups.chapter)[1].push(c);
    }

    const html = [];
    for (const [label, items] of Object.values(groups)) {
      if (!items.length) continue;
      html.push(`<div class="toc-group-label">${label}</div>`);
      for (const c of items) {
        const num = c.chapter_id.slice(8);
        const title = c.title_vi ? `${num}. ${c.title_vi}` : `${num}. ${c.title_en}`;
        const sub = c.title_vi ? `${c.title_en} · ${c.paragraph_count} đoạn` : `${c.paragraph_count} đoạn (EN)`;
        html.push(
          `<button class="toc-item${c.chapter_id === state.chId ? " active" : ""}" data-ch="${c.chapter_id}">` +
          `<div class="toc-item-main"><span class="toc-item-title">${esc(title)}</span>` +
          `<span class="toc-item-sub">${esc(sub)}</span></div>` +
          `<span class="toc-badge ${c.translated ? "done" : "pending"}">${c.translated ? "Đã dịch" : "Chưa dịch"}</span></button>`
        );
      }
    }
    el.tocList.innerHTML = html.length ? html.join("") : '<div class="loading-state">Không tìm thấy chương phù hợp.</div>';
  }

  /* ---------- Chapter Rendering ---------- */
  async function openChapter(chId, scrollParaId = null) {
    cancelPreload();
    stopTts();
    state.chId = chId;
    clearSearch();
    el.content.innerHTML = '<div class="loading-state">Đang tải chương...</div>';

    const loaded = await loadChapterJson(chId);
    if (!loaded) { el.content.innerHTML = `<div class="loading-state">Không tải được ${esc(chId)}.</div>`; return; }

    const { data, translated } = loaded;
    state.chData = data;
    saveProgress(chId, scrollParaId);

    const num = chId.slice(8);
    const secMap = { front_matter: "Front Matter", chapter: "Chương truyện", appendix: "Phụ lục" };
    el.metaBadge.textContent = `${secMap[data.section_type] || "Mục"} · #${num}`;
    el.titleEn.textContent = data.title_en;
    el.titleVi.textContent = translated ? (data.title_vi || "") : "(Chưa có bản dịch)";
    el.toolbarChapter.textContent = translated && data.title_vi ? `#${num} ${data.title_vi} (${data.title_en})` : `#${num} ${data.title_en}`;
    document.title = `${data.title_vi || data.title_en} — A Game of Thrones`;

    const paras = data.paragraphs || [];
    const parts = [];
    if (!translated) {
      parts.push('<div class="untranslated-banner"><strong>Chương chưa dịch.</strong> Đang hiển thị bản gốc tiếng Anh.</div>');
    }
    if (!paras.length) {
      parts.push('<div class="loading-state">Trang phân cách (không có đoạn văn).</div>');
    } else {
      for (let i = 0; i < paras.length; i++) {
        const p = paras[i];
        const hasVi = translated && Boolean(p.vi);
        parts.push(
          `<div class="para-pair${hasVi ? " has-vi" : ""}" id="${p.id}" data-pid="${p.id}" data-idx="${i}">` +
          `<div class="para-tts-actions"><button type="button" class="para-tts-btn" data-lang="en">🔊 EN</button>` +
          (hasVi ? `<button type="button" class="para-tts-btn" data-lang="vi">🔊 VI</button>` : "") +
          `</div><p class="para-en">${md(p.en)}</p>` +
          (hasVi ? `<p class="para-vi">${md(p.vi)}</p>` : "") + `</div>`
        );
      }
    }
    el.content.innerHTML = parts.join("");

    const idx = state.chapters.findIndex((c) => c.chapter_id === chId);
    const prev = idx > 0 ? state.chapters[idx - 1] : null;
    const next = idx >= 0 && idx + 1 < state.chapters.length ? state.chapters[idx + 1] : null;
    el.btnPrevCh.disabled = !prev;
    el.btnPrevCh.textContent = prev ? `← ${prev.title_vi || prev.title_en}` : "← Chương trước";
    el.btnPrevCh.onclick = prev ? () => openChapter(prev.chapter_id) : null;
    el.btnNextCh.disabled = !next;
    el.btnNextCh.textContent = next ? `${next.title_vi || next.title_en} →` : "Chương tiếp theo →";
    el.btnNextCh.onclick = next ? () => openChapter(next.chapter_id) : null;

    // Prefetch next chapter JSON silently for 0ms chapter transitions
    if (next) loadChapterJson(next.chapter_id);

    renderToc();
    setupObserver();
    updateTtsIdle();

    if (scrollParaId) {
      const target = $(scrollParaId);
      if (target) requestAnimationFrame(() => { target.scrollIntoView({ block: "start" }); toast(`Mở lại vị trí cũ (${scrollParaId})`); });
    } else {
      window.scrollTo(0, 0);
    }
    scheduleProgressBar();

    if (state.tts.ok && paras.length) {
      prefetchUpcoming({ idx: 0, lang: state.tts.set.mode === "vi" ? "vi" : "en" });
    }
  }

  function setupObserver() {
    if (state.observer) state.observer.disconnect();
    const pairs = el.content.querySelectorAll(".para-pair");
    if (!pairs.length) return;
    state.observer = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (vis.length && state.chId) {
        const pid = vis[0].target.dataset.pid;
        clearTimeout(state.saveTimer);
        state.saveTimer = setTimeout(() => saveProgress(state.chId, pid), 400);
      }
    }, { rootMargin: "-70px 0px -65% 0px" });
    pairs.forEach((p) => state.observer.observe(p));
  }

  function scheduleProgressBar() {
    if (state.scrollRaf) return;
    state.scrollRaf = requestAnimationFrame(() => {
      state.scrollRaf = 0;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      el.progressBar.style.width = `${h > 0 ? Math.min(100, Math.max(0, (window.scrollY / h) * 100)) : 0}%`;
    });
  }

  /* ---------- Search ---------- */
  function clearHighlights() {
    el.content.querySelectorAll("mark.search-hl").forEach((m) => {
      const p = m.parentNode;
      p.replaceChild(document.createTextNode(m.textContent), m);
      p.normalize();
    });
    state.matches = []; state.matchIdx = -1;
  }
  function clearSearch() { clearHighlights(); el.searchInput.value = ""; el.searchInfo.textContent = "0 kết quả"; }
  function runSearch(q) {
    clearHighlights();
    const s = q.trim();
    if (!s) { el.searchInfo.textContent = "0 kết quả"; return; }
    const rx = new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const w = document.createTreeWalker(el.content, NodeFilter.SHOW_TEXT);
    const nodes = [];
    for (let n; (n = w.nextNode());) { if (n.nodeValue && rx.test(n.nodeValue)) nodes.push(n); rx.lastIndex = 0; }
    for (const n of nodes) {
      const txt = n.nodeValue, frag = document.createDocumentFragment();
      let last = 0, m; rx.lastIndex = 0;
      while ((m = rx.exec(txt))) {
        if (m.index > last) frag.appendChild(document.createTextNode(txt.slice(last, m.index)));
        const mk = document.createElement("mark"); mk.className = "search-hl"; mk.textContent = m[0];
        frag.appendChild(mk); state.matches.push(mk); last = rx.lastIndex;
      }
      if (last < txt.length) frag.appendChild(document.createTextNode(txt.slice(last)));
      n.parentNode.replaceChild(frag, n);
    }
    state.matches.length ? jumpMatch(0) : (el.searchInfo.textContent = "0 kết quả");
  }
  function jumpMatch(i) {
    if (!state.matches.length) return;
    state.matches[state.matchIdx]?.classList.remove("active");
    state.matchIdx = (i + state.matches.length) % state.matches.length;
    const cur = state.matches[state.matchIdx];
    cur.classList.add("active");
    cur.closest(".para-pair")?.classList.add("revealed");
    cur.scrollIntoView({ behavior: "smooth", block: "center" });
    el.searchInfo.textContent = `${state.matchIdx + 1} / ${state.matches.length}`;
  }

  /* ---------- Gallery ---------- */
  function initGallery() {
    el.galleryMain.innerHTML = GALLERY_MAIN.map(([s, t]) =>
      `<div class="gallery-card" data-src="${s}" data-cap="${esc(t)}"><img src="${s}" alt="${esc(t)}" loading="lazy" decoding="async" /><div class="gallery-card-caption">${esc(t)}</div></div>`
    ).join("");
    el.galleryCrests.innerHTML = GALLERY_CRESTS.map(([f, t]) =>
      `<div class="crest-card" data-src="assets/images/${f}" data-cap="${esc(t)}"><img src="assets/images/${f}" alt="${esc(t)}" loading="lazy" decoding="async" /><span>${esc(t)}</span></div>`
    ).join("");
  }

  /* ---------- Audio Engine (Static MP3 DB + Local Edge TTS Fallback) ---------- */
  const voiceId = (lang) => (lang === "vi" ? state.tts.set.voiceVi : state.tts.set.voiceEn);

  function applyTtsUI() {
    const { mode, rate } = state.tts.set;
    $$(".tts-mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.ttsMode === mode));
    $$(".tts-speed-btn").forEach((b) => b.classList.toggle("active", Number(b.dataset.rate) === Number(rate)));
    state.tts.audio.playbackRate = Number(rate) || 1;
  }

  function fillSelect(sel, list, key) {
    const saved = state.tts.set[key];
    sel.innerHTML = list.map((v) => `<option value="${esc(v.id)}"${v.id === saved ? " selected" : ""}>${esc(v.label)}</option>`).join("");
    if (list.length && !list.some((v) => v.id === saved)) {
      sel.selectedIndex = 0; state.tts.set[key] = list[0].id; writeStore(KEYS.TTS, state.tts.set);
    }
  }

  async function initTts() {
    state.tts.set = readStore(KEYS.TTS, DEF_TTS);
    applyTtsUI();
    const [bookMan, man, health] = await Promise.all([
      fetchJson("../data/audiobook/manifest.json"),
      fetchJson("../data/audio/manifest.json"),
      fetchJson("/api/tts/health"),
    ]);

    let hasStatic = false;
    for (const [src, target] of [[bookMan, state.tts.bookManifest], [man, state.tts.manifest]]) {
      if (!src) continue;
      for (const l of ["vi", "en"]) {
        if (src[l]?.chapters?.length) {
          target[l] = { voice: src[l].voice || "", chapters: new Set(src[l].chapters) };
          hasStatic = true;
        }
      }
    }
    state.tts.api = health?.status === "ok";
    state.tts.ok = hasStatic || state.tts.api;
    if (!state.tts.ok) return;

    el.ttsPlayer.classList.remove("hidden");
    document.body.classList.add("tts-ready");

    if (state.tts.api) {
      const v = await fetchJson("/api/tts/voices");
      if (v) { fillSelect(el.voiceEn, v.en || [], "voiceEn"); fillSelect(el.voiceVi, v.vi || [], "voiceVi"); }
    } else {
      el.btnPreload.classList.add("hidden");
      const viInfo = state.tts.bookManifest.vi || state.tts.manifest.vi;
      const enInfo = state.tts.bookManifest.en || state.tts.manifest.en;
      fillSelect(el.voiceVi, viInfo ? [{ id: viInfo.voice, label: "Piper Offline — Audiobook MP3" }] : [], "voiceVi");
      fillSelect(el.voiceEn, enInfo ? [{ id: enInfo.voice, label: "English — Audiobook MP3" }] : [], "voiceEn");
      if (viInfo && !enInfo) { state.tts.set.mode = "vi"; applyTtsUI(); }
    }
    updateTtsIdle();
  }

  const hasBookFor = (chId, lang, voice) => {
    if (state.tts.set.mode === "bilingual") return false;
    const info = state.tts.bookManifest[lang];
    return Boolean(info?.chapters.has(chId) && (!state.tts.api || !info.voice || info.voice === voice));
  };

  const hasStaticFor = (chId, lang, voice) => {
    const info = state.tts.manifest[lang];
    return Boolean(info?.chapters.has(chId) && (!state.tts.api || !info.voice || info.voice === voice));
  };

  const nextStep = (idx, lang) => {
    const paras = state.chData?.paragraphs || [];
    const m = state.tts.set.mode;
    if (m === "bilingual") {
      if (lang === "en" && paras[idx]?.vi) return { idx, lang: "vi" };
      return idx + 1 < paras.length ? { idx: idx + 1, lang: "en" } : null;
    }
    return idx + 1 < paras.length ? { idx: idx + 1, lang: m === "vi" ? "vi" : "en" } : null;
  };

  function abortFetches() {
    state.tts.activeAbort?.abort(); state.tts.activeAbort = null;
    state.tts.prefetchAbort?.abort(); state.tts.prefetchAbort = null;
  }

  function updateSeekUI() {
    const a = state.tts.audio, d = Number.isFinite(a.duration) ? a.duration : 0, c = Number.isFinite(a.currentTime) ? a.currentTime : 0;
    el.timeCur.textContent = fmtTime(c); el.timeTot.textContent = fmtTime(d);
    el.seekBar.max = d > 0 ? String(d) : "100"; el.seekBar.value = d > 0 ? String(Math.min(c, d)) : "0";
  }

  function resetAudio() {
    const a = state.tts.audio;
    a.onended = a.onerror = a.ontimeupdate = a.onloadedmetadata = null;
    a.pause(); a.currentTime = 0;
    el.seekBar.value = "0"; el.timeCur.textContent = el.timeTot.textContent = "0:00";
  }

  function clearTtsHl() {
    el.content.querySelectorAll(".tts-active").forEach((n) => n.classList.remove("tts-active", "tts-speaking-en", "tts-speaking-vi"));
    el.content.querySelectorAll(".para-tts-btn.speaking").forEach((b) => b.classList.remove("speaking"));
  }

  function updateTtsIdle() {
    if (state.tts.playing) return;
    const n = state.chData?.paragraphs?.length || 0;
    el.ttsStatus.textContent = n ? `Sẵn sàng · ${n} đoạn` : "Không có đoạn văn";
    el.playIcon.textContent = "▶";
  }

  function stopTts() {
    state.tts.tok++; abortFetches();
    state.tts.playing = state.tts.paused = state.tts.bookActive = false;
    state.tts.idx = -1;
    resetAudio(); clearTtsHl(); updateTtsIdle();
  }

  function highlightPara(idx, lang, scroll = true) {
    clearTtsHl();
    const pair = el.content.querySelector(`.para-pair[data-idx="${idx}"]`);
    if (!pair) return;
    pair.classList.add("tts-active", lang === "vi" ? "tts-speaking-vi" : "tts-speaking-en");
    if (lang === "vi" && state.set.mode === "tap-to-reveal") pair.classList.add("revealed");
    pair.querySelector(`.para-tts-btn[data-lang="${lang}"]`)?.classList.add("speaking");
    if (scroll) pair.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function findParaIdxByTime(tsList, t) {
    let lo = 0, hi = tsList.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (tsList[mid].start <= t + 0.08) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return ans;
  }

  async function playBookChapter(idx, lang) {
    const chId = state.chId;
    const paras = state.chData?.paragraphs || [];
    if (!paras.length) return;

    // Fast path: already loaded this chapter's audiobook MP3 -> instant seek!
    if (state.tts.bookActive && state.tts.bookChId === chId && state.tts.bookLang === lang && state.tts.bookTs) {
      const targetPara = paras[idx];
      const tsItem = state.tts.bookTs.find((x) => x.id === targetPara?.id) || state.tts.bookTs[idx];
      const a = state.tts.audio;
      if (tsItem) a.currentTime = tsItem.start;
      state.tts.idx = idx; state.tts.paused = false;
      highlightPara(idx, lang, true);
      el.playIcon.textContent = "⏸";
      el.ttsStatus.textContent = `Audiobook: đoạn ${idx + 1}/${paras.length} (${lang.toUpperCase()})`;
      a.play().catch(() => {});
      updateSeekUI();
      return;
    }

    const tok = ++state.tts.tok;
    abortFetches(); resetAudio();
    state.tts.playing = true; state.tts.paused = false; state.tts.idx = idx; state.tts.lang = lang;
    el.playIcon.textContent = "⏳";
    el.ttsStatus.textContent = `Đang mở Audiobook (${lang.toUpperCase()})...`;

    const tsJson = await fetchJson(`../data/audiobook/${lang}/${chId}.json`);
    if (state.tts.tok !== tok || !tsJson?.paragraphs?.length) {
      // Fallback to per-paragraph if timestamp missing
      state.tts.bookActive = false;
      return false;
    }

    const tsList = tsJson.paragraphs;
    state.tts.bookActive = true; state.tts.bookChId = chId; state.tts.bookLang = lang; state.tts.bookTs = tsList;
    const pidToIdx = new Map(paras.map((p, i) => [p.id, i]));
    const startItem = tsList.find((x) => x.id === paras[idx]?.id) || tsList[0];

    const a = state.tts.audio;
    a.src = `../data/audiobook/${lang}/${chId}.mp3`;
    a.playbackRate = Number(state.tts.set.rate) || 1;
    a.onloadedmetadata = () => {
      if (state.tts.tok !== tok) return;
      if (startItem && startItem.start > 0) a.currentTime = startItem.start;
      updateSeekUI();
    };
    a.ontimeupdate = () => {
      if (state.tts.tok !== tok) return;
      updateSeekUI();
      const tsPos = findParaIdxByTime(tsList, a.currentTime);
      const pIdx = pidToIdx.get(tsList[tsPos]?.id);
      if (pIdx !== undefined && pIdx !== state.tts.idx) {
        state.tts.idx = pIdx;
        highlightPara(pIdx, lang, true);
        el.ttsStatus.textContent = `Audiobook: đoạn ${pIdx + 1}/${paras.length} (${lang.toUpperCase()})`;
        if (state.chId && paras[pIdx]?.id) saveProgress(state.chId, paras[pIdx].id);
      }
    };
    a.onended = () => {
      if (state.tts.tok !== tok || !state.tts.playing) return;
      advanceNextChapter();
    };
    a.onerror = () => {
      if (state.tts.tok !== tok) return;
      toast("Lỗi mở file Audiobook.");
      stopTts();
    };

    highlightPara(idx, lang, true);
    try {
      await a.play();
      if (state.tts.tok !== tok) return;
      el.playIcon.textContent = "⏸";
      el.ttsStatus.textContent = `Audiobook: đoạn ${idx + 1}/${paras.length} (${lang.toUpperCase()})`;
      return true;
    } catch {
      return true;
    }
  }

  async function fetchAudioUrl(text, voice, signal, meta) {
    const key = `${voice}|${text}`;
    if (state.tts.blobs.has(key)) return state.tts.blobs.get(key);

    let res = null;
    if (meta && hasStaticFor(meta.chId, meta.lang, voice)) {
      try {
        const r = await fetch(`../data/audio/${meta.lang}/${meta.chId}/${meta.pid}.mp3`, { signal });
        if (r.ok) res = r;
      } catch (e) { if (e?.name === "AbortError") throw e; }
    }
    if (!res) {
      if (!state.tts.api) throw new Error("NO_STATIC_MP3");
      res = await fetch("/api/tts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice }), signal,
      });
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const url = URL.createObjectURL(await res.blob());
    if (state.tts.blobs.size >= 300) {
      const old = state.tts.blobs.keys().next().value;
      URL.revokeObjectURL(state.tts.blobs.get(old));
      state.tts.blobs.delete(old);
    }
    state.tts.blobs.set(key, url);
    return url;
  }

  function prefetchUpcoming(step) {
    if (!step) return;
    state.tts.prefetchAbort?.abort();
    const ctrl = (state.tts.prefetchAbort = new AbortController());
    const paras = state.chData?.paragraphs || [], chId = state.chId;
    const q = [];
    for (let i = 0, cur = step; i < 4 && cur; i++, cur = nextStep(cur.idx, cur.lang)) q.push(cur);

    Promise.all(Array.from({ length: Math.min(2, q.length) }, async () => {
      while (q.length && !ctrl.signal.aborted) {
        const s = q.shift(), p = paras[s.idx], txt = p?.[s.lang], v = voiceId(s.lang);
        if (!txt || state.tts.blobs.has(`${v}|${txt}`)) continue;
        try { await fetchAudioUrl(txt, v, ctrl.signal, { chId, pid: p.id, lang: s.lang }); } catch { return; }
      }
    })).catch(() => {});
  }

  function cancelPreload() {
    state.tts.preloadAbort?.abort(); state.tts.preloadAbort = null; state.tts.preloading = false;
    el.btnPreload.classList.remove("loading", "done"); el.btnPreload.textContent = "⬇ Tải cả chương";
  }

  async function togglePreload() {
    if (!state.tts.api) return;
    if (state.tts.preloading) { cancelPreload(); toast("Đã dừng tải trước."); return; }
    const paras = state.chData?.paragraphs || [], chId = state.chId, m = state.tts.set.mode;
    const tasks = [];
    for (const p of paras) {
      if ((m === "en" || m === "bilingual") && p.en) tasks.push({ t: p.en, v: voiceId("en"), pid: p.id, lang: "en" });
      if ((m === "vi" || m === "bilingual") && p.vi) tasks.push({ t: p.vi, v: voiceId("vi"), pid: p.id, lang: "vi" });
    }
    if (!tasks.length) return;

    const ctrl = (state.tts.preloadAbort = new AbortController());
    state.tts.preloading = true;
    el.btnPreload.classList.remove("done"); el.btnPreload.classList.add("loading");
    let done = 0, cursor = 0;
    el.btnPreload.textContent = `⏳ 0/${tasks.length}`;

    await Promise.all(Array.from({ length: Math.min(4, tasks.length) }, async () => {
      while (!ctrl.signal.aborted) {
        const item = tasks[cursor++]; if (!item) break;
        try { await fetchAudioUrl(item.t, item.v, ctrl.signal, { chId, pid: item.pid, lang: item.lang }); }
        catch (e) { if (e?.name === "AbortError") return; }
        if (!ctrl.signal.aborted) el.btnPreload.textContent = `⏳ ${++done}/${tasks.length}`;
      }
    }));

    if (!ctrl.signal.aborted) {
      state.tts.preloading = false; state.tts.preloadAbort = null;
      el.btnPreload.classList.remove("loading"); el.btnPreload.classList.add("done");
      el.btnPreload.textContent = `✓ Đã tải (${tasks.length})`;
      toast("Đã tải xong giọng đọc cả chương!");
    }
  }

  async function advanceNextChapter() {
    const curIdx = state.chapters.findIndex((c) => c.chapter_id === state.chId);
    const needVi = state.tts.set.mode === "vi";
    const nextCh = state.chapters.slice(curIdx + 1).find((c) => (c.paragraph_count || 0) > 0 && (!needVi || c.translated));
    if (!nextCh) { stopTts(); toast("Đã đọc hết toàn bộ cuốn sách!"); return; }
    const lang = state.tts.set.mode === "vi" ? "vi" : "en";
    toast(`Chuyển sang: ${nextCh.title_vi || nextCh.title_en}`);
    await openChapter(nextCh.chapter_id);
    playStep(0, lang);
  }

  function startFromPara(idx, explicitLang = null) {
    if (!state.tts.ok) { toast("Chưa có dữ liệu giọng đọc."); return; }
    if (explicitLang === "en" && state.tts.set.mode === "vi") { state.tts.set.mode = "en"; applyTtsUI(); writeStore(KEYS.TTS, state.tts.set); }
    else if (explicitLang === "vi" && state.tts.set.mode === "en") { state.tts.set.mode = "vi"; applyTtsUI(); writeStore(KEYS.TTS, state.tts.set); }
    playStep(idx, explicitLang || (state.tts.set.mode === "vi" ? "vi" : "en"));
  }

  async function playStep(idx, lang) {
    const paras = state.chData?.paragraphs || [];
    if (idx < 0) { stopTts(); return; }
    if (idx >= paras.length) { advanceNextChapter(); return; }

    // Priority 0: 1-MP3-per-chapter Audiobook (0ms gap, full-chapter seek!)
    if (hasBookFor(state.chId, lang, voiceId(lang))) {
      const ok = await playBookChapter(idx, lang);
      if (ok !== false) return;
    }
    state.tts.bookActive = false;

    const p = paras[idx], txt = p[lang];
    if (!txt) { const n = nextStep(idx, lang); n ? playStep(n.idx, n.lang) : advanceNextChapter(); return; }

    const tok = ++state.tts.tok;
    abortFetches(); resetAudio();
    state.tts.playing = true; state.tts.paused = false; state.tts.idx = idx; state.tts.lang = lang;

    highlightPara(idx, lang, true);

    const v = voiceId(lang);
    el.playIcon.textContent = "⏸";
    el.ttsStatus.textContent = `Đang đọc: đoạn ${idx + 1}/${paras.length} (${lang.toUpperCase()})`;
    const loadTimer = state.tts.blobs.has(`${v}|${txt}`) ? 0 : setTimeout(() => {
      if (state.tts.tok === tok && state.tts.playing) {
        el.playIcon.textContent = "⏳";
        el.ttsStatus.textContent = `Đang tải: đoạn ${idx + 1}/${paras.length} (${lang.toUpperCase()})...`;
      }
    }, 180);

    if (state.chId && p.id) saveProgress(state.chId, p.id);
    const ctrl = (state.tts.activeAbort = new AbortController());

    try {
      const url = await fetchAudioUrl(txt, v, ctrl.signal, { chId: state.chId, pid: p.id, lang });
      clearTimeout(loadTimer);
      if (state.tts.tok !== tok || !state.tts.playing) return;

      const a = state.tts.audio;
      a.src = url;
      a.playbackRate = Number(state.tts.set.rate) || 1;
      a.onloadedmetadata = a.ontimeupdate = updateSeekUI;
      a.onended = () => {
        if (state.tts.tok !== tok || !state.tts.playing) return;
        const n = nextStep(idx, lang); n ? playStep(n.idx, n.lang) : advanceNextChapter();
      };
      a.onerror = () => {
        if (state.tts.tok !== tok || !state.tts.playing) return;
        const n = nextStep(idx, lang); n ? playStep(n.idx, n.lang) : advanceNextChapter();
      };
      await a.play();
      if (state.tts.tok !== tok) return;

      el.playIcon.textContent = "⏸";
      el.ttsStatus.textContent = `Đang đọc: đoạn ${idx + 1}/${paras.length} (${lang.toUpperCase()})`;
      prefetchUpcoming(nextStep(idx, lang));
    } catch (e) {
      clearTimeout(loadTimer);
      if (e?.name === "AbortError" || state.tts.tok !== tok) return;
      toast(e?.message === "NO_STATIC_MP3" ? "Chương/giọng này chưa có file MP3 sẵn." : "Lỗi tải giọng đọc.");
      stopTts();
    }
  }

  function togglePlayPause() {
    if (!state.tts.ok) return;
    const total = state.chData?.paragraphs?.length || 0;
    if (state.tts.playing && !state.tts.paused) {
      state.tts.audio.pause(); state.tts.paused = true; el.playIcon.textContent = "▶";
      el.ttsStatus.textContent = `Tạm dừng: đoạn ${state.tts.idx + 1}/${total}`; return;
    }
    if (state.tts.playing && state.tts.paused) {
      state.tts.audio.play().catch(() => {}); state.tts.paused = false; el.playIcon.textContent = "⏸";
      el.ttsStatus.textContent = `Đang đọc: đoạn ${state.tts.idx + 1}/${total} (${state.tts.lang.toUpperCase()})`; return;
    }
    if (!total) return;
    const savedId = readStore(KEYS.PROG, {}).paragraphs?.[state.chId];
    const startIdx = Math.max(0, state.chData.paragraphs.findIndex((p) => p.id === savedId));
    startFromPara(startIdx, state.set.mode === "vi-only" ? "vi" : null);
  }

  function seekBy(sec) {
    if (!state.tts.playing) return;
    const a = state.tts.audio, d = Number.isFinite(a.duration) ? a.duration : 0;
    if (d <= 0) return;
    const t = a.currentTime + sec;
    if (state.tts.bookActive) {
      a.currentTime = Math.max(0, Math.min(d - 0.1, t));
      updateSeekUI();
      return;
    }
    if (t < 0) { a.currentTime <= 1.2 && state.tts.idx > 0 ? playStep(state.tts.idx - 1, state.tts.lang) : (a.currentTime = 0, updateSeekUI()); return; }
    if (t >= d) { const n = nextStep(state.tts.idx, state.tts.lang); n ? playStep(n.idx, n.lang) : advanceNextChapter(); return; }
    a.currentTime = t; updateSeekUI();
  }

  /* ---------- Event Wiring (Delegated) ---------- */
  function bindEvents() {
    const toggleDrawer = (open) => { el.tocDrawer.classList.toggle("open", open); el.drawerBackdrop.classList.toggle("hidden", !open); };
    const toggleGallery = (open) => { toggleDrawer(false); el.galleryModal.classList.toggle("hidden", !open); };
    const closeLightbox = () => el.lightbox.classList.add("hidden");

    $("btnOpenDrawer").onclick = () => toggleDrawer(true);
    $("btnCloseDrawer").onclick = el.drawerBackdrop.onclick = () => toggleDrawer(false);
    $("btnOpenGallery").onclick = $("btnDrawerGallery").onclick = () => toggleGallery(true);
    $("btnCloseGallery").onclick = $("galleryBackdrop").onclick = () => toggleGallery(false);
    $("btnCloseLightbox").onclick = closeLightbox;
    el.lightbox.onclick = (e) => { if (e.target === el.lightbox) closeLightbox(); };

    // Delegated gallery clicks
    const onGalleryClick = (e) => {
      const card = e.target.closest("[data-src]");
      if (!card) return;
      el.lightboxImg.src = card.dataset.src; el.lightboxCap.textContent = card.dataset.cap;
      el.lightbox.classList.remove("hidden");
    };
    el.galleryMain.onclick = el.galleryCrests.onclick = onGalleryClick;

    // Delegated TOC clicks
    el.tocList.onclick = (e) => {
      const item = e.target.closest(".toc-item");
      if (item) { toggleDrawer(false); openChapter(item.dataset.ch); }
    };
    el.tocFilter.oninput = (e) => { state.tocText = e.target.value; renderToc(); };
    $$(".filter-tab").forEach((t) => (t.onclick = () => {
      $$(".filter-tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active"); state.tocOnlyDone = t.dataset.filter === "translated"; renderToc();
    }));

    // Delegated paragraph clicks (TTS buttons + click-to-read + tap-to-reveal)
    el.content.onclick = (e) => {
      const btn = e.target.closest(".para-tts-btn");
      const pair = e.target.closest(".para-pair");
      if (!pair) return;
      const idx = Number(pair.dataset.idx);
      if (btn) { startFromPara(idx, btn.dataset.lang); return; }
      if (window.getSelection?.().toString().trim()) return;
      if (e.target.closest(".para-en") && state.tts.ok) { startFromPara(idx, "en"); return; }
      if (e.target.closest(".para-vi")) {
        if (state.set.mode === "tap-to-reveal") { pair.classList.toggle("revealed"); return; }
        if (state.tts.ok) startFromPara(idx, "vi");
      }
    };

    // Modes, Themes, Typography
    $$(".mode-btn").forEach((b) => (b.onclick = () => { state.set.mode = b.dataset.mode; applySettings(); writeStore(KEYS.SET, state.set); }));
    $$(".theme-btn").forEach((b) => (b.onclick = () => { state.set.theme = b.dataset.theme; applySettings(); writeStore(KEYS.SET, state.set); }));
    $$(".font-btn").forEach((b) => (b.onclick = () => { state.set.font = b.dataset.font; applySettings(); writeStore(KEYS.SET, state.set); }));
    el.fontSizeSlider.oninput = (e) => { state.set.fontSize = Number(e.target.value); applySettings(); writeStore(KEYS.SET, state.set); };
    el.lhSlider.oninput = (e) => { state.set.lineHeight = Number(e.target.value); applySettings(); writeStore(KEYS.SET, state.set); };
    $("btnRevealAll").onclick = () => el.content.querySelectorAll(".para-pair").forEach((p) => p.classList.add("revealed"));
    $("btnHideAll").onclick = () => el.content.querySelectorAll(".para-pair").forEach((p) => p.classList.remove("revealed"));
    $("btnToggleSettings").onclick = (e) => { e.stopPropagation(); el.settingsPanel.classList.toggle("hidden"); };
    document.addEventListener("click", (e) => { if (!el.settingsPanel.contains(e.target) && e.target !== $("btnToggleSettings")) el.settingsPanel.classList.add("hidden"); });

    // Search
    $("btnToggleSearch").onclick = () => { el.searchBar.classList.toggle("hidden"); el.searchBar.classList.contains("hidden") ? clearSearch() : el.searchInput.focus(); };
    $("btnSearchClose").onclick = () => { el.searchBar.classList.add("hidden"); clearSearch(); };
    el.searchInput.oninput = (e) => runSearch(e.target.value);
    el.searchInput.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); jumpMatch(state.matchIdx + (e.shiftKey ? -1 : 1)); } else if (e.key === "Escape") { el.searchBar.classList.add("hidden"); clearSearch(); } };
    $("btnSearchNext").onclick = () => jumpMatch(state.matchIdx + 1);
    $("btnSearchPrev").onclick = () => jumpMatch(state.matchIdx - 1);
    $("btnScrollTop").onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });

    // Audio Controls
    $("btnTtsPlayPause").onclick = togglePlayPause;
    $("btnTtsStop").onclick = stopTts;
    $("btnTtsPrev").onclick = () => playStep(Math.max(0, (state.tts.idx >= 0 ? state.tts.idx : 0) - 1), state.tts.set.mode === "vi" ? "vi" : "en");
    $("btnTtsNext").onclick = () => playStep(Math.min((state.chData?.paragraphs?.length || 1) - 1, (state.tts.idx >= 0 ? state.tts.idx : -1) + 1), state.tts.set.mode === "vi" ? "vi" : "en");
    $("btnTtsRewind").onclick = () => seekBy(-5);
    $("btnTtsForward").onclick = () => seekBy(5);
    el.seekBar.oninput = (e) => { if (state.tts.playing && Number.isFinite(state.tts.audio.duration)) { state.tts.audio.currentTime = Number(e.target.value); updateSeekUI(); } };
    el.btnPreload.onclick = togglePreload;
    el.btnVoices.onclick = () => { const h = el.voicesDrawer.classList.toggle("hidden"); el.btnVoices.classList.toggle("active", !h); };
    $$(".tts-mode-btn").forEach((b) => (b.onclick = () => {
      state.tts.set.mode = b.dataset.ttsMode; applyTtsUI(); writeStore(KEYS.TTS, state.tts.set);
      if (state.tts.playing && state.tts.idx >= 0) playStep(state.tts.idx, state.tts.set.mode === "vi" ? "vi" : "en");
    }));
    $$(".tts-speed-btn").forEach((b) => (b.onclick = () => { state.tts.set.rate = Number(b.dataset.rate); applyTtsUI(); writeStore(KEYS.TTS, state.tts.set); }));
    el.voiceEn.onchange = (e) => { state.tts.set.voiceEn = e.target.value; writeStore(KEYS.TTS, state.tts.set); if (state.tts.playing && state.tts.idx >= 0) playStep(state.tts.idx, "en"); };
    el.voiceVi.onchange = (e) => { state.tts.set.voiceVi = e.target.value; writeStore(KEYS.TTS, state.tts.set); if (state.tts.playing && state.tts.idx >= 0) playStep(state.tts.idx, "vi"); };

    window.addEventListener("scroll", scheduleProgressBar, { passive: true });
    window.addEventListener("beforeunload", stopTts);
    window.addEventListener("pagehide", stopTts);
    document.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      if (e.key === "/") { e.preventDefault(); el.searchBar.classList.remove("hidden"); el.searchInput.focus(); }
      else if (e.key === "Escape") { closeLightbox(); toggleGallery(false); toggleDrawer(false); el.settingsPanel.classList.add("hidden"); }
      else if (e.key.toLowerCase() === "m") toggleDrawer(!el.tocDrawer.classList.contains("open"));
    });
  }

  state.set = readStore(KEYS.SET, DEF_SET);
  applySettings();
  initGallery();
  bindEvents();
  initTts();
  initData();
})();
