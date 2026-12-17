(() => {
  "use strict";

  const KEYS = { SET: "got_reader_settings_v1", PROG: "got_reader_progress_v1", RATE: "got_reader_audio_rate_v1" };
  const DEF_SET = { mode: "interleaved", theme: "sepia", font: "Lora", fontSize: 18, lineHeight: 1.75 };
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
    player: $("ttsPlayer"), seekBar: $("ttsSeekBar"), timeCur: $("ttsTimeCurrent"), timeTot: $("ttsTimeTotal"),
    playIcon: $("ttsPlayIcon"), status: $("ttsStatusText"), toast: $("toast"),
  };

  const state = {
    set: { ...DEF_SET },
    chapters: [],
    cache: new Map(),
    chId: null,
    chData: null,
    tocText: "",
    tocOnlyDone: false,
    matches: [],
    matchIdx: -1,
    observer: null,
    saveTimer: 0,
    scrollRaf: 0,
    audio: {
      el: new Audio(),
      readyChapters: new Set(),
      rate: 1,
      playing: false,
      paused: false,
      loadedCh: null,
      ts: null,
      idx: -1,
      tok: 0,
    },
  };

  /* ---------- Helpers ---------- */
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
    el.toast.textContent = msg; el.toast.classList.remove("hidden");
    clearTimeout(toast._t); toast._t = setTimeout(() => el.toast.classList.add("hidden"), 2400);
  };
  const fetchJson = async (url) => { try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch { return null; } };

  /* ---------- Settings & Progress ---------- */
  function applySettings() {
    const { mode, theme, font, fontSize, lineHeight } = state.set;
    el.html.dataset.mode = mode; el.html.dataset.theme = theme;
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

  function saveProgress(chId, pid) {
    const p = readStore(KEYS.PROG, {});
    p.lastChapterId = chId;
    if (pid) { p.paragraphs = p.paragraphs || {}; p.paragraphs[chId] = pid; }
    writeStore(KEYS.PROG, p);
  }

  /* ---------- Data & TOC ---------- */
  async function loadChapter(chId) {
    if (state.cache.has(chId)) return state.cache.get(chId);
    const data = await fetchJson(`../data/bilingual/${chId}.json`);
    if (!data) return null;
    if (state.cache.size >= 15) state.cache.delete(state.cache.keys().next().value);
    state.cache.set(chId, data);
    return data;
  }

  async function initData() {
    const [toc, man] = await Promise.all([
      fetchJson("../data/bilingual/toc.json"),
      fetchJson("../data/audiobook/manifest.json"),
    ]);

    if (man?.vi?.chapters?.length) {
      state.audio.readyChapters = new Set(man.vi.chapters);
      el.player.classList.remove("hidden");
      document.body.classList.add("tts-ready");
    }

    state.chapters = (toc?.chapters || []).map((c) => ({ ...c, translated: true }));
    el.tocProgress.textContent = `${state.chapters.length} chương · ${state.audio.readyChapters.size} Audiobook`;
    renderToc();

    const saved = readStore(KEYS.PROG, {});
    const startId = saved.lastChapterId && state.chapters.some((c) => c.chapter_id === saved.lastChapterId)
      ? saved.lastChapterId
      : (state.chapters.find((c) => c.chapter_id === "chapter_004")?.chapter_id || state.chapters[0]?.chapter_id);
    if (startId) await openChapter(startId, saved.paragraphs?.[startId] || null);
  }

  function renderToc() {
    const q = state.tocText.trim().toLowerCase();
    const groups = {
      front_matter: ["Phần mở đầu", []],
      chapter: ["Các chương truyện chính", []],
      appendix: ["Phụ lục & Gia phả", []],
    };
    for (const c of state.chapters) {
      if (state.tocOnlyDone && !state.audio.readyChapters.has(c.chapter_id)) continue;
      if (q && !`${c.chapter_id} ${c.title_en} ${c.title_vi || ""}`.toLowerCase().includes(q)) continue;
      (groups[c.section_type] || groups.chapter)[1].push(c);
    }

    const html = [];
    for (const [label, items] of Object.values(groups)) {
      if (!items.length) continue;
      html.push(`<div class="toc-group-label">${label}</div>`);
      for (const c of items) {
        const num = c.chapter_id.slice(8);
        const hasAudio = state.audio.readyChapters.has(c.chapter_id);
        html.push(
          `<button class="toc-item${c.chapter_id === state.chId ? " active" : ""}" data-ch="${c.chapter_id}">` +
          `<div class="toc-item-main"><span class="toc-item-title">${esc(`${num}. ${c.title_vi || c.title_en}`)}</span>` +
          `<span class="toc-item-sub">${esc(`${c.title_en} · ${c.paragraph_count} đoạn`)}</span></div>` +
          `<span class="toc-badge ${hasAudio ? "done" : "pending"}">${hasAudio ? "🎧 Audio" : "Đọc chữ"}</span></button>`
        );
      }
    }
    el.tocList.innerHTML = html.length ? html.join("") : '<div class="loading-state">Không tìm thấy chương phù hợp.</div>';
  }

  /* ---------- Chapter Rendering ---------- */
  async function openChapter(chId, scrollPid = null) {
    stopAudio();
    state.chId = chId;
    clearSearch();
    el.content.innerHTML = '<div class="loading-state">Đang tải chương...</div>';

    const data = await loadChapter(chId);
    if (!data) { el.content.innerHTML = `<div class="loading-state">Không tải được ${esc(chId)}.</div>`; return; }

    state.chData = data;
    saveProgress(chId, scrollPid);

    const num = chId.slice(8);
    const secMap = { front_matter: "Front Matter", chapter: "Chương truyện", appendix: "Phụ lục" };
    el.metaBadge.textContent = `${secMap[data.section_type] || "Mục"} · #${num}`;
    el.titleEn.textContent = data.title_en;
    el.titleVi.textContent = data.title_vi || "";
    el.toolbarChapter.textContent = `#${num} ${data.title_vi || data.title_en} (${data.title_en})`;
    document.title = `${data.title_vi || data.title_en} — A Game of Thrones`;

    const paras = data.paragraphs || [];
    el.content.innerHTML = paras.length
      ? paras.map((p, i) =>
          `<div class="para-pair${p.vi ? " has-vi" : ""}" id="${p.id}" data-pid="${p.id}" data-idx="${i}">` +
          `<p class="para-en">${md(p.en)}</p>${p.vi ? `<p class="para-vi">${md(p.vi)}</p>` : ""}</div>`
        ).join("")
      : '<div class="loading-state">Trang phân cách (không có đoạn văn).</div>';

    const idx = state.chapters.findIndex((c) => c.chapter_id === chId);
    const prev = idx > 0 ? state.chapters[idx - 1] : null;
    const next = idx >= 0 && idx + 1 < state.chapters.length ? state.chapters[idx + 1] : null;
    el.btnPrevCh.disabled = !prev;
    el.btnPrevCh.textContent = prev ? `← ${prev.title_vi || prev.title_en}` : "← Chương trước";
    el.btnPrevCh.onclick = prev ? () => openChapter(prev.chapter_id) : null;
    el.btnNextCh.disabled = !next;
    el.btnNextCh.textContent = next ? `${next.title_vi || next.title_en} →` : "Chương tiếp theo →";
    el.btnNextCh.onclick = next ? () => openChapter(next.chapter_id) : null;

    if (next) loadChapter(next.chapter_id);
    renderToc();
    setupObserver();
    updateIdleStatus();

    if (scrollPid) {
      const target = $(scrollPid);
      if (target) requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
    } else {
      window.scrollTo(0, 0);
    }
    scheduleProgressBar();
  }

  function setupObserver() {
    state.observer?.disconnect();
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
      const p = m.parentNode; p.replaceChild(document.createTextNode(m.textContent), m); p.normalize();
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

  /* ---------- Offline Piper Audiobook Engine (1 MP3 / Chapter) ---------- */
  function applyRate(rate) {
    state.audio.rate = rate;
    state.audio.el.playbackRate = rate;
    $$(".tts-speed-btn").forEach((b) => b.classList.toggle("active", Number(b.dataset.rate) === rate));
    localStorage.setItem(KEYS.RATE, String(rate));
  }

  function updateSeekUI() {
    const a = state.audio.el, d = Number.isFinite(a.duration) ? a.duration : 0, c = Number.isFinite(a.currentTime) ? a.currentTime : 0;
    el.timeCur.textContent = fmtTime(c); el.timeTot.textContent = fmtTime(d);
    el.seekBar.max = d > 0 ? String(d) : "100"; el.seekBar.value = d > 0 ? String(Math.min(c, d)) : "0";
  }

  function clearAudioHl() { el.content.querySelectorAll(".tts-active").forEach((n) => n.classList.remove("tts-active")); }

  function highlightPara(idx) {
    clearAudioHl();
    const pair = el.content.querySelector(`.para-pair[data-idx="${idx}"]`);
    if (!pair) return;
    pair.classList.add("tts-active");
    if (state.set.mode === "tap-to-reveal") pair.classList.add("revealed");
    pair.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function updateIdleStatus() {
    if (state.audio.playing) return;
    const has = state.audio.readyChapters.has(state.chId);
    const n = state.chData?.paragraphs?.length || 0;
    el.status.textContent = has ? `Audiobook · ${n} đoạn` : "Chương này đang xuất Audiobook...";
    el.playIcon.textContent = "▶";
  }

  function stopAudio() {
    state.audio.tok++;
    const a = state.audio.el;
    a.onended = a.onerror = a.ontimeupdate = a.onloadedmetadata = null;
    a.pause(); a.currentTime = 0;
    state.audio.playing = state.audio.paused = false;
    state.audio.loadedCh = null; state.audio.ts = null; state.audio.idx = -1;
    el.seekBar.value = "0"; el.timeCur.textContent = el.timeTot.textContent = "0:00";
    clearAudioHl(); updateIdleStatus();
  }

  function findParaByTime(ts, t) {
    let lo = 0, hi = ts.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ts[mid].start <= t + 0.08) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return ans;
  }

  async function playFromPara(idx) {
    const chId = state.chId, paras = state.chData?.paragraphs || [];
    if (!paras.length) return;
    if (!state.audio.readyChapters.has(chId)) {
      toast("Chương này đang được xuất file Audiobook MP3.");
      return;
    }

    const clamped = Math.max(0, Math.min(paras.length - 1, idx));

    // Fast seek if chapter MP3 is already loaded
    if (state.audio.loadedCh === chId && state.audio.ts) {
      const item = state.audio.ts.find((x) => x.id === paras[clamped].id) || state.audio.ts[clamped];
      if (item) state.audio.el.currentTime = item.start;
      state.audio.idx = clamped; state.audio.playing = true; state.audio.paused = false;
      highlightPara(clamped);
      el.playIcon.textContent = "⏸";
      el.status.textContent = `Audiobook · đoạn ${clamped + 1}/${paras.length}`;
      state.audio.el.play().catch(() => {});
      updateSeekUI();
      return;
    }

    const tok = ++state.audio.tok;
    const tsJson = await fetchJson(`../data/audiobook/vi/${chId}.json`);
    if (state.audio.tok !== tok || !tsJson?.paragraphs?.length) {
      toast("Không tìm thấy dữ liệu Audiobook cho chương này.");
      return;
    }

    const ts = tsJson.paragraphs;
    const pidToIdx = new Map(paras.map((p, i) => [p.id, i]));
    const startItem = ts.find((x) => x.id === paras[clamped].id) || ts[0];

    state.audio.loadedCh = chId; state.audio.ts = ts;
    state.audio.playing = true; state.audio.paused = false; state.audio.idx = clamped;

    const a = state.audio.el;
    a.src = `../data/audiobook/vi/${chId}.mp3`;
    a.playbackRate = state.audio.rate;
    a.onloadedmetadata = () => {
      if (state.audio.tok !== tok) return;
      if (startItem?.start > 0) a.currentTime = startItem.start;
      updateSeekUI();
    };
    a.ontimeupdate = () => {
      if (state.audio.tok !== tok) return;
      updateSeekUI();
      const pIdx = pidToIdx.get(ts[findParaByTime(ts, a.currentTime)]?.id);
      if (pIdx !== undefined && pIdx !== state.audio.idx) {
        state.audio.idx = pIdx;
        highlightPara(pIdx);
        el.status.textContent = `Audiobook · đoạn ${pIdx + 1}/${paras.length}`;
        saveProgress(chId, paras[pIdx].id);
      }
    };
    a.onended = () => { if (state.audio.tok === tok) advanceNextChapter(); };
    a.onerror = () => { if (state.audio.tok === tok) { toast("Lỗi phát Audiobook."); stopAudio(); } };

    highlightPara(clamped);
    el.playIcon.textContent = "⏸";
    el.status.textContent = `Audiobook · đoạn ${clamped + 1}/${paras.length}`;
    a.play().catch(() => {});
  }

  async function advanceNextChapter() {
    const cur = state.chapters.findIndex((c) => c.chapter_id === state.chId);
    const next = state.chapters.slice(cur + 1).find((c) => (c.paragraph_count || 0) > 0 && state.audio.readyChapters.has(c.chapter_id));
    if (!next) { stopAudio(); toast("Đã nghe hết các chương Audiobook hiện có!"); return; }
    toast(`Chuyển sang: ${next.title_vi || next.title_en}`);
    await openChapter(next.chapter_id);
    playFromPara(0);
  }

  function togglePlayPause() {
    const total = state.chData?.paragraphs?.length || 0;
    if (state.audio.playing && !state.audio.paused) {
      state.audio.el.pause(); state.audio.paused = true; el.playIcon.textContent = "▶";
      el.status.textContent = `Tạm dừng · đoạn ${state.audio.idx + 1}/${total}`; return;
    }
    if (state.audio.playing && state.audio.paused) {
      state.audio.el.play().catch(() => {}); state.audio.paused = false; el.playIcon.textContent = "⏸";
      el.status.textContent = `Audiobook · đoạn ${state.audio.idx + 1}/${total}`; return;
    }
    if (!total) return;
    const savedId = readStore(KEYS.PROG, {}).paragraphs?.[state.chId];
    playFromPara(Math.max(0, state.chData.paragraphs.findIndex((p) => p.id === savedId)));
  }

  function seekBy(sec) {
    const a = state.audio.el, d = Number.isFinite(a.duration) ? a.duration : 0;
    if (!state.audio.playing || d <= 0) return;
    a.currentTime = Math.max(0, Math.min(d - 0.1, a.currentTime + sec));
    updateSeekUI();
  }

  /* ---------- Event Wiring ---------- */
  function bindEvents() {
    const toggleDrawer = (o) => { el.tocDrawer.classList.toggle("open", o); el.drawerBackdrop.classList.toggle("hidden", !o); };
    const toggleGallery = (o) => { toggleDrawer(false); el.galleryModal.classList.toggle("hidden", !o); };
    const closeLightbox = () => el.lightbox.classList.add("hidden");

    $("btnOpenDrawer").onclick = () => toggleDrawer(true);
    $("btnCloseDrawer").onclick = el.drawerBackdrop.onclick = () => toggleDrawer(false);
    $("btnOpenGallery").onclick = $("btnDrawerGallery").onclick = () => toggleGallery(true);
    $("btnCloseGallery").onclick = $("galleryBackdrop").onclick = () => toggleGallery(false);
    $("btnCloseLightbox").onclick = closeLightbox;
    el.lightbox.onclick = (e) => { if (e.target === el.lightbox) closeLightbox(); };

    const onGalleryClick = (e) => {
      const c = e.target.closest("[data-src]"); if (!c) return;
      el.lightboxImg.src = c.dataset.src; el.lightboxCap.textContent = c.dataset.cap;
      el.lightbox.classList.remove("hidden");
    };
    el.galleryMain.onclick = el.galleryCrests.onclick = onGalleryClick;

    el.tocList.onclick = (e) => { const item = e.target.closest(".toc-item"); if (item) { toggleDrawer(false); openChapter(item.dataset.ch); } };
    el.tocFilter.oninput = (e) => { state.tocText = e.target.value; renderToc(); };
    $$(".filter-tab").forEach((t) => (t.onclick = () => {
      $$(".filter-tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active"); state.tocOnlyDone = t.dataset.filter === "translated"; renderToc();
    }));

    // Click any paragraph to jump audiobook directly to that paragraph (or reveal in tap-to-reveal mode)
    el.content.onclick = (e) => {
      const pair = e.target.closest(".para-pair");
      if (!pair || window.getSelection?.().toString().trim()) return;
      if (state.set.mode === "tap-to-reveal" && e.target.closest(".para-vi")) { pair.classList.toggle("revealed"); return; }
      if (state.audio.readyChapters.has(state.chId)) playFromPara(Number(pair.dataset.idx));
    };

    $$(".mode-btn").forEach((b) => (b.onclick = () => { state.set.mode = b.dataset.mode; applySettings(); writeStore(KEYS.SET, state.set); }));
    $$(".theme-btn").forEach((b) => (b.onclick = () => { state.set.theme = b.dataset.theme; applySettings(); writeStore(KEYS.SET, state.set); }));
    $$(".font-btn").forEach((b) => (b.onclick = () => { state.set.font = b.dataset.font; applySettings(); writeStore(KEYS.SET, state.set); }));
    el.fontSizeSlider.oninput = (e) => { state.set.fontSize = Number(e.target.value); applySettings(); writeStore(KEYS.SET, state.set); };
    el.lhSlider.oninput = (e) => { state.set.lineHeight = Number(e.target.value); applySettings(); writeStore(KEYS.SET, state.set); };
    $("btnRevealAll").onclick = () => el.content.querySelectorAll(".para-pair").forEach((p) => p.classList.add("revealed"));
    $("btnHideAll").onclick = () => el.content.querySelectorAll(".para-pair").forEach((p) => p.classList.remove("revealed"));
    $("btnToggleSettings").onclick = (e) => { e.stopPropagation(); el.settingsPanel.classList.toggle("hidden"); };
    document.addEventListener("click", (e) => { if (!el.settingsPanel.contains(e.target) && e.target !== $("btnToggleSettings")) el.settingsPanel.classList.add("hidden"); });

    $("btnToggleSearch").onclick = () => { el.searchBar.classList.toggle("hidden"); el.searchBar.classList.contains("hidden") ? clearSearch() : el.searchInput.focus(); };
    $("btnSearchClose").onclick = () => { el.searchBar.classList.add("hidden"); clearSearch(); };
    el.searchInput.oninput = (e) => runSearch(e.target.value);
    el.searchInput.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); jumpMatch(state.matchIdx + (e.shiftKey ? -1 : 1)); } else if (e.key === "Escape") { el.searchBar.classList.add("hidden"); clearSearch(); } };
    $("btnSearchNext").onclick = () => jumpMatch(state.matchIdx + 1);
    $("btnSearchPrev").onclick = () => jumpMatch(state.matchIdx - 1);
    $("btnScrollTop").onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });

    // Audiobook Controls
    $("btnTtsPlayPause").onclick = togglePlayPause;
    $("btnTtsStop").onclick = stopAudio;
    $("btnTtsPrev").onclick = () => playFromPara((state.audio.idx >= 0 ? state.audio.idx : 0) - 1);
    $("btnTtsNext").onclick = () => playFromPara((state.audio.idx >= 0 ? state.audio.idx : -1) + 1);
    $("btnTtsRewind").onclick = () => seekBy(-5);
    $("btnTtsForward").onclick = () => seekBy(5);
    el.seekBar.oninput = (e) => { if (state.audio.playing && Number.isFinite(state.audio.el.duration)) { state.audio.el.currentTime = Number(e.target.value); updateSeekUI(); } };
    $$(".tts-speed-btn").forEach((b) => (b.onclick = () => applyRate(Number(b.dataset.rate))));

    window.addEventListener("scroll", scheduleProgressBar, { passive: true });
    window.addEventListener("beforeunload", stopAudio);
    window.addEventListener("pagehide", stopAudio);
    document.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT") return;
      if (e.key === "/") { e.preventDefault(); el.searchBar.classList.remove("hidden"); el.searchInput.focus(); }
      else if (e.key === "Escape") { closeLightbox(); toggleGallery(false); toggleDrawer(false); el.settingsPanel.classList.add("hidden"); }
      else if (e.key.toLowerCase() === "m") toggleDrawer(!el.tocDrawer.classList.contains("open"));
    });
  }

  state.set = readStore(KEYS.SET, DEF_SET);
  applySettings();
  applyRate(Number(localStorage.getItem(KEYS.RATE) || "1") || 1);
  initGallery();
  bindEvents();
  initData();
})();
