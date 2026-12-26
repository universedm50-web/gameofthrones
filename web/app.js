(() => {
  "use strict";

  const KEYS = { SET: "got_reader_settings_v1", PROG: "got_reader_progress_v1" };
  const DEF_SET = { mode: "interleaved", theme: "sepia", font: "Lora", fontSize: 18, lineHeight: 1.75, audioRate: 1.0, audioFollow: true, audioAutoNext: true, tocPinned: false };
  const SERIES_META = {
    got: { id: "got", icon: "⚔️", badge: "⚔️ GoT", name: "Game of Thrones", author: "G. R. R. Martin" },
    dune: { id: "dune", icon: "🏜️", badge: "🏜️ Dune", name: "Dune — Xứ Cát", author: "Frank Herbert" },
  };
  const AUDIO_SPEEDS = [0.85, 1.0, 1.15, 1.25, 1.5, 1.75, 2.0];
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
    progressBar: $("readingProgressBar"), toolbarSeriesBadge: $("toolbarSeriesBadge"),
    toolbarBookTitle: $("toolbarBookTitle"), toolbarChapter: $("toolbarChapterLabel"),
    tocDrawer: $("tocDrawer"), drawerBackdrop: $("drawerBackdrop"), drawerBookTitle: $("drawerBookTitle"),
    libraryModal: $("libraryModal"), btnPinDrawer: $("btnPinDrawer"), seriesSwitcher: $("seriesSwitcher"), bookSwitcher: $("bookSwitcher"),
    tocProgress: $("tocProgressText"), tocFilter: $("tocFilterInput"), btnJumpActiveToc: $("btnJumpActiveToc"),
    tocSectionTabs: $("tocSectionTabs"), tocList: $("tocList"),
    searchBar: $("searchBar"), searchInput: $("chapterSearchInput"), searchInfo: $("searchMatchInfo"),
    settingsPanel: $("settingsPanel"), fontSizeSlider: $("fontSizeSlider"), fontSizeVal: $("fontSizeValue"),
    lhSlider: $("lineHeightSlider"), lhVal: $("lineHeightValue"),
    metaBadge: $("chapterMetaBadge"), titleEn: $("chapterTitleEn"), titleVi: $("chapterTitleVi"),
    staticViLink: $("btnStaticViLink"),
    tapActions: $("tapRevealActions"), content: $("chapterContent"),
    btnPrevCh: $("btnPrevChapter"), btnNextCh: $("btnNextChapter"),
    galleryModal: $("galleryModal"), galleryTitle: $("galleryTitle"), galleryMain: $("galleryMainGrid"),
    galleryCrestTitle: $("galleryCrestTitle"), galleryCrests: $("galleryCrestGrid"),
    lightbox: $("lightbox"), lightboxImg: $("lightboxImg"), lightboxCap: $("lightboxCaption"),
    btnToggleAudio: $("btnToggleAudio"), audioBar: $("audioBar"), audio: $("chapterAudio"),
    audioSeek: $("audioSeek"), btnAudioPlay: $("btnAudioPlay"), btnAudioPrev: $("btnAudioPrev"),
    btnAudioNext: $("btnAudioNext"), audioParaLabel: $("audioParaLabel"), audioTimeLabel: $("audioTimeLabel"),
    btnAudioSpeed: $("btnAudioSpeed"), btnAudioFollow: $("btnAudioFollow"),
    btnAudioAutoNext: $("btnAudioAutoNext"), btnAudioClose: $("btnAudioClose"),
    toast: $("toast"),
  };

  const state = {
    set: { ...DEF_SET },
    books: [],
    series: "got",
    book: null,
    chapters: [],
    cache: new Map(),
    chId: null,
    tocText: "",
    tocSection: "chapter",
    matches: [],
    matchIdx: -1,
    observer: null,
    saveTimer: 0,
    scrollRaf: 0,
    audioChapters: new Set(),
    audioMeta: null,
    segById: new Map(),
    activeSegIdx: -1,
    autoPlayNext: false,
    pendingSeek: null,
    toastTimer: 0,
    seeking: false,
    bookLoadSeq: 0,
    chLoadSeq: 0,
  };

  const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const md = (s) => esc(s).replace(/\*([^*]+)\*/g, "<em>$1</em>");
  const readStore = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || "{}") }; } catch { return { ...d }; } };
  const writeStore = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const fetchJson = async (url) => { try { const r = await fetch(url, { cache: "no-cache" }); return r.ok ? await r.json() : null; } catch { return null; } };
  const getBookSeries = (b) => {
    if (b?.series) return b.series;
    const id = String(b?.id || "").toLowerCase();
    const title = String(b?.title || "").toLowerCase();
    return id.startsWith("dune") || title.includes("dune") ? "dune" : "got";
  };
  const fmtTime = (sec) => {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  };
  function showToast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2800);
  }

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
    if (el.btnAudioSpeed) el.btnAudioSpeed.textContent = `${state.set.audioRate}x`;
    if (el.btnAudioFollow) el.btnAudioFollow.classList.toggle("active", !!state.set.audioFollow);
    if (el.btnAudioAutoNext) el.btnAudioAutoNext.classList.toggle("active", !!state.set.audioAutoNext);
    if (el.audio) el.audio.playbackRate = state.set.audioRate || 1.0;
    const pinned = !!state.set.tocPinned;
    document.body.classList.toggle("toc-pinned", pinned);
    if (el.btnPinDrawer) el.btnPinDrawer.classList.toggle("active", pinned);
  }

  function saveProgress(chId, pid) {
    const p = readStore(KEYS.PROG, {});
    const bid = state.book?.id || "book1";
    p.lastBookId = bid;
    p.books = p.books || {};
    p.books[bid] = p.books[bid] || {};
    p.books[bid].lastChapterId = chId;
    if (pid) {
      p.books[bid].paragraphs = p.books[bid].paragraphs || {};
      p.books[bid].paragraphs[chId] = pid;
    }
    if (bid === "book1") {
      p.lastChapterId = chId;
      if (pid) { p.paragraphs = p.paragraphs || {}; p.paragraphs[chId] = pid; }
    }
    writeStore(KEYS.PROG, p);
  }

  async function loadChapter(chId) {
    const bid = state.book?.id || "book1";
    const key = `${bid}:${chId}`;
    if (state.cache.has(key)) return state.cache.get(key);
    const dataDir = state.book?.dataDir || "../data/bilingual";
    const data = await fetchJson(`${dataDir}/${chId}.json`);
    if (!data) return null;
    if (state.cache.size >= 15) state.cache.delete(state.cache.keys().next().value);
    state.cache.set(key, data);
    return data;
  }

  function renderSeriesSwitcher() {
    if (!el.seriesSwitcher) return;
    const counts = { got: 0, dune: 0 };
    for (const b of state.books) {
      const s = getBookSeries(b);
      counts[s] = (counts[s] || 0) + 1;
    }
    el.seriesSwitcher.innerHTML = Object.values(SERIES_META).map((s) => {
      const active = s.id === state.series;
      return (
        `<button class="series-card-btn${active ? " active" : ""}" data-series="${s.id}" role="tab" aria-selected="${active}">` +
        `<span class="series-card-title">${s.icon} ${esc(s.name)}</span>` +
        `<span class="series-card-sub">${counts[s.id] || 0} tập · ${esc(s.author)}</span></button>`
      );
    }).join("");
  }

  function renderBookSwitcher() {
    if (!el.bookSwitcher) return;
    const saved = readStore(KEYS.PROG, {});
    const list = state.books.filter((b) => getBookSeries(b) === state.series);
    el.bookSwitcher.innerHTML = list.map((b) => {
      const active = b.id === state.book?.id;
      const label = b.titleVi || b.title;
      const hasProg = !!(saved.books?.[b.id]?.lastChapterId || (b.id === "book1" && saved.lastChapterId));
      return (
        `<button class="book-tab-btn${active ? " active" : ""}" data-book="${b.id}" role="tab" aria-selected="${active}" title="${esc(b.title)}">` +
        `<img class="book-tab-cover" src="${esc(b.cover)}" alt="${esc(b.title)}" loading="lazy" decoding="async" />` +
        `<div class="book-tab-info">` +
        `<span class="book-tab-top"><span class="book-tab-num">${esc(b.shortLabel)}</span>${hasProg ? '<span class="book-tab-dot" title="Đã có tiến độ đọc"></span>' : ""}</span>` +
        `<span class="book-tab-name">${esc(label)}</span>` +
        `<span class="book-tab-en">${esc(b.title)}</span></div></button>`
      );
    }).join("");
  }

  function selectSeries(seriesId) {
    if (!SERIES_META[seriesId]) return;
    state.series = seriesId;
    renderSeriesSwitcher();
    renderBookSwitcher();
    if (getBookSeries(state.book) !== seriesId) {
      const saved = readStore(KEYS.PROG, {});
      const seriesBooks = state.books.filter((b) => getBookSeries(b) === seriesId);
      const lastInSeries = saved.lastBookBySeries?.[seriesId];
      const target = seriesBooks.find((b) => b.id === lastInSeries) || seriesBooks[0];
      if (target) selectBook(target.id, true);
    }
  }

  async function selectBook(bookId, openSaved = true) {
    const bk = state.books.find((b) => b.id === bookId) || state.books[0];
    if (!bk) return;
    const mySeq = ++state.bookLoadSeq;
    state.book = bk;
    state.series = getBookSeries(bk);
    state.chId = null;
    state.tocText = "";
    if (el.tocFilter) el.tocFilter.value = "";
    resetAudio();
    setAudioBarVisible(false);

    const sMeta = SERIES_META[state.series] || SERIES_META.got;
    el.html.dataset.series = state.series;
    if (el.toolbarSeriesBadge) el.toolbarSeriesBadge.textContent = sMeta.badge;
    if (el.toolbarBookTitle) el.toolbarBookTitle.textContent = `${bk.shortLabel} · ${bk.title}`;
    if (el.drawerBookTitle) el.drawerBookTitle.textContent = bk.title;
    if (el.drawerBookSubtitle) el.drawerBookSubtitle.textContent = `${bk.shortLabel}: ${bk.titleVi || bk.title}`;
    if (el.drawerAuthor) el.drawerAuthor.textContent = bk.author || sMeta.author;
    if (el.drawerCoverImg && bk.cover) el.drawerCoverImg.src = bk.cover;
    if (el.staticViLink) el.staticViLink.classList.toggle("hidden", !bk.hasStaticVi);
    renderSeriesSwitcher();
    renderBookSwitcher();
    renderGallery();

    const p = readStore(KEYS.PROG, {});
    p.lastBookBySeries = p.lastBookBySeries || {};
    p.lastBookBySeries[state.series] = bk.id;
    writeStore(KEYS.PROG, p);

    const [toc, audioIdx] = await Promise.all([
      fetchJson(`${bk.dataDir}/toc.json`),
      fetchJson(`${bk.audioDir}/index.json`),
    ]);
    if (mySeq !== state.bookLoadSeq) return;
    state.audioChapters = new Set(audioIdx?.chapters || []);
    state.chapters = toc?.chapters || [];
    const mainCount = state.chapters.filter((c) => c.section_type === "chapter" && (c.paragraph_count || 0) > 0).length;
    el.tocProgress.textContent = state.chapters.length
      ? `${mainCount} chương chính · ${state.chapters.length} mục`
      : `Chưa dịch`;
    state.tocSection = mainCount > 0 ? "chapter" : "all";
    updateTocSectionTabs();
    renderToc();

    if (!state.chapters.length) {
      el.content.innerHTML = `<div class="loading-state">${esc(bk.title)} đang chờ dịch — vui lòng chọn tập khác hoặc quay lại sau.</div>`;
      return;
    }

    const saved = readStore(KEYS.PROG, {});
    const bSaved = saved.books?.[bk.id] || (bk.id === "book1" ? saved : {});
    const startId = openSaved && bSaved.lastChapterId && state.chapters.some((c) => c.chapter_id === bSaved.lastChapterId)
      ? bSaved.lastChapterId
      : (state.chapters.find((c) => c.chapter_id === bk.defaultChapter)?.chapter_id || state.chapters[0]?.chapter_id);
    if (startId) await openChapter(startId, openSaved ? (bSaved.paragraphs?.[startId] || null) : null);
  }

  async function initData() {
    const books = await fetchJson("books.json?v=24");
    state.books = Array.isArray(books) && books.length ? books : [{
      id: "book1", shortLabel: "Tập 1", title: "A Game of Thrones",
      dataDir: "../data/bilingual", audioDir: "audio/vi",
      cover: "assets/images/cover.jpeg", defaultChapter: "chapter_004", hasStaticVi: true,
    }];
    const saved = readStore(KEYS.PROG, {});
    const startBook = saved.lastBookId && state.books.some((b) => b.id === saved.lastBookId) ? saved.lastBookId : state.books[0].id;
    await selectBook(startBook, true);
  }

  function updateTocSectionTabs() {
    if (!el.tocSectionTabs) return;
    const chCount = state.chapters.filter((c) => c.section_type === "chapter" && (c.paragraph_count || 0) > 0).length;
    const exCount = state.chapters.filter((c) => c.section_type !== "chapter").length;
    el.tocSectionTabs.querySelectorAll(".toc-sec-btn").forEach((btn) => {
      const sec = btn.dataset.sec;
      const active = sec === state.tocSection;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
      if (sec === "chapter") btn.textContent = `Chương chính (${chCount})`;
      else if (sec === "extras") btn.textContent = `Mở đầu & Phụ lục (${exCount})`;
      else btn.textContent = `Tất cả (${state.chapters.length})`;
    });
  }

  function scrollActiveTocIntoView(smooth = false) {
    if (!el.tocList) return;
    const activeItem = el.tocList.querySelector(".toc-item.active");
    if (activeItem) {
      activeItem.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "center" });
    }
  }

  function renderToc() {
    const q = state.tocText.trim().toLowerCase();
    const sec = q ? "all" : state.tocSection;
    const html = [];
    let chapterSeq = 0;

    const renderRow = (c, badgeText) => {
      const hasAudio = state.audioChapters.has(c.chapter_id);
      const isActive = c.chapter_id === state.chId;
      const viTitle = c.title_vi || c.title_en;
      const showEn = c.title_en && c.title_en.toLowerCase() !== viTitle.toLowerCase();
      const subParts = [];
      if (showEn) subParts.push(c.title_en);
      subParts.push(`${c.paragraph_count || 0} đoạn`);
      return (
        `<button class="toc-item${isActive ? " active" : ""}" data-ch="${c.chapter_id}">` +
        `<span class="toc-num-pill">${esc(badgeText)}</span>` +
        `<div class="toc-item-main"><span class="toc-item-title">${esc(viTitle)}</span>` +
        `<span class="toc-item-sub">${esc(subParts.join(" · "))}</span></div>` +
        `<span class="toc-badge${hasAudio ? " has-audio" : ""}">${hasAudio ? "🔊 Audio" : "Song ngữ"}</span></button>`
      );
    };

    const matchQuery = (c) => !q || `${c.chapter_id} ${c.title_en} ${c.title_vi || ""}`.toLowerCase().includes(q);

    if (sec === "chapter") {
      for (const c of state.chapters) {
        if (c.section_type !== "chapter") continue;
        if ((c.paragraph_count || 0) === 0) {
          html.push(`<div class="toc-part-divider">${esc(c.title_vi || c.title_en)}</div>`);
          continue;
        }
        chapterSeq += 1;
        if (!matchQuery(c)) continue;
        html.push(renderRow(c, String(chapterSeq).padStart(2, "0")));
      }
    } else if (sec === "extras") {
      const fm = state.chapters.filter((c) => c.section_type === "front_matter" && matchQuery(c));
      const ap = state.chapters.filter((c) => c.section_type === "appendix" && matchQuery(c));
      if (fm.length) {
        html.push('<div class="toc-group-label">Phần mở đầu</div>');
        fm.forEach((c, idx) => html.push(renderRow(c, `M${idx + 1}`)));
      }
      if (ap.length) {
        html.push('<div class="toc-group-label">Phụ lục &amp; Tra cứu</div>');
        ap.forEach((c, idx) => html.push(renderRow(c, `P${idx + 1}`)));
      }
    } else {
      const groups = {
        chapter: ["Các chương truyện chính", []],
        front_matter: ["Phần mở đầu", []],
        appendix: ["Phụ lục & Gia phả", []],
      };
      for (const c of state.chapters) {
        if (c.section_type === "chapter" && (c.paragraph_count || 0) === 0) {
          if (!q) groups.chapter[1].push({ _divider: true, ...c });
          continue;
        }
        if (!matchQuery(c)) continue;
        (groups[c.section_type] || groups.chapter)[1].push(c);
      }
      for (const [key, [label, items]] of Object.entries(groups)) {
        if (!items.length) continue;
        html.push(`<div class="toc-group-label">${label}</div>`);
        let seq = 0;
        for (const c of items) {
          if (c._divider) {
            html.push(`<div class="toc-part-divider">${esc(c.title_vi || c.title_en)}</div>`);
            continue;
          }
          seq += 1;
          const num = key === "chapter" ? String(seq).padStart(2, "0") : c.chapter_id.slice(8);
          html.push(renderRow(c, num));
        }
      }
    }

    el.tocList.innerHTML = html.length ? html.join("") : '<div class="loading-state">Không tìm thấy chương phù hợp.</div>';
  }

  async function openChapter(chId, scrollPid = null) {
    const mySeq = ++state.chLoadSeq;
    state.chId = chId;
    clearSearch();
    el.content.innerHTML = '<div class="loading-state">Đang tải chương...</div>';

    const data = await loadChapter(chId);
    if (mySeq !== state.chLoadSeq) return;
    if (!data) { el.content.innerHTML = `<div class="loading-state">Không tải được ${esc(chId)}.</div>`; return; }

    saveProgress(chId, scrollPid);
    const num = chId.slice(8);
    const secMap = { front_matter: "Mở đầu", chapter: "Chương truyện", appendix: "Phụ lục" };
    const idxAll = state.chapters.findIndex((c) => c.chapter_id === chId);
    const pct = state.chapters.length > 1 && idxAll >= 0 ? Math.round(((idxAll + 1) / state.chapters.length) * 100) : 0;
    el.metaBadge.textContent = `${state.book?.shortLabel || ""} · ${secMap[data.section_type] || "Mục"} #${num}${pct ? ` · ${pct}%` : ""}`;
    el.titleEn.textContent = data.title_en;
    el.titleVi.textContent = data.title_vi || "";
    el.toolbarChapter.textContent = `#${num} ${data.title_vi || data.title_en} (${data.title_en})`;
    if (el.staticViLink && state.book?.hasStaticVi) el.staticViLink.href = `${state.book.staticViDir || "vi"}/${chId}.html`;
    document.title = `${data.title_vi || data.title_en} — ${state.book?.title || "A Game of Thrones"}`;

    const paras = data.paragraphs || [];
    el.content.classList.remove("audio-ready");
    el.content.innerHTML = paras.length
      ? paras.map((p) =>
          `<div class="para-pair${p.vi ? " has-vi" : ""}" id="${p.id}" data-pid="${p.id}">` +
          `${p.vi ? `<button class="para-play-btn" type="button" title="Nghe đoạn này" aria-label="Nghe đoạn này">▶</button>` : ""}` +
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
    if (document.body.classList.contains("toc-pinned")) requestAnimationFrame(() => scrollActiveTocIntoView(true));
    setupObserver();

    if (scrollPid) {
      const target = $(scrollPid);
      if (target) requestAnimationFrame(() => target.scrollIntoView({ block: "start" }));
    } else {
      window.scrollTo(0, 0);
    }
    scheduleProgressBar();
    loadChapterAudio(chId);
  }

  function setAudioBarVisible(show) {
    el.audioBar.classList.toggle("hidden", !show);
    document.body.classList.toggle("has-audio-bar", show);
  }

  function clearSpeakingHighlight() {
    el.content.querySelectorAll(".para-pair.speaking").forEach((n) => {
      n.classList.remove("speaking");
      const btn = n.querySelector(".para-play-btn");
      if (btn) btn.textContent = "▶";
    });
  }

  function updatePlayButtonUI() {
    const playing = !el.audio.paused && !el.audio.ended;
    el.btnAudioPlay.textContent = playing ? "⏸" : "▶";
    if (state.audioMeta && state.activeSegIdx >= 0) {
      const seg = state.audioMeta.segments[state.activeSegIdx];
      const pair = seg && seg.id !== "title" ? $(seg.id) : null;
      const btn = pair?.querySelector(".para-play-btn");
      if (btn) btn.textContent = playing ? "❚❚" : "▶";
    }
  }

  function resetAudio() {
    el.audio.pause();
    el.audio.muted = false;
    el.audio.removeAttribute("src");
    el.audio.load();
    state.audioMeta = null;
    state.segById.clear();
    state.activeSegIdx = -1;
    state.pendingSeek = null;
    clearSpeakingHighlight();
    el.content.classList.remove("audio-ready");
    el.btnToggleAudio.classList.remove("audio-available");
    el.audioSeek.value = "0";
    el.audioParaLabel.textContent = "Sẵn sàng nghe";
    el.audioTimeLabel.textContent = "00:00 / 00:00";
    updatePlayButtonUI();
  }

  async function loadChapterAudio(chId) {
    const shouldAutoPlay = state.autoPlayNext;
    state.autoPlayNext = false;
    resetAudio();

    const audioDir = state.book?.audioDir || "audio/vi";
    const meta = await fetchJson(`${audioDir}/${chId}.json`);
    if (state.chId !== chId) return;
    if (!meta || !meta.segments?.length) {
      setAudioBarVisible(false);
      return;
    }

    state.audioMeta = meta;
    meta.segments.forEach((s, i) => state.segById.set(s.id, i));
    state.audioChapters.add(chId);
    el.content.classList.add("audio-ready");
    el.btnToggleAudio.classList.add("audio-available");
    el.audio.src = `${audioDir}/${chId}.mp3?v=${meta.duration}`;
    el.audio.playbackRate = state.set.audioRate || 1.0;
    el.audioTimeLabel.textContent = `00:00 / ${fmtTime(meta.duration)}`;
    el.audioParaLabel.textContent = `Nhấn vào đoạn bất kỳ để nghe`;

    if (shouldAutoPlay) {
      playSegment(0);
    }
  }

  function findSegmentAtTime(t) {
    const segs = state.audioMeta?.segments;
    if (!segs || !segs.length) return -1;
    let lo = 0, hi = segs.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (segs[mid].start <= t + 0.05) { ans = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    return ans;
  }

  function syncActiveSegment(t, allowScroll) {
    const meta = state.audioMeta;
    if (!meta) return;
    const dur = el.audio.duration || meta.duration || 1;
    if (!state.seeking) {
      el.audioSeek.value = String(Math.min(1000, Math.max(0, Math.round((t / dur) * 1000))));
    }
    el.audioTimeLabel.textContent = `${fmtTime(t)} / ${fmtTime(dur)}`;

    const idx = findSegmentAtTime(t);
    if (idx < 0 || idx === state.activeSegIdx) return;

    clearSpeakingHighlight();
    state.activeSegIdx = idx;
    const seg = meta.segments[idx];
    const totalParas = meta.segments.filter((s) => s.id !== "title").length;
    if (seg.id === "title") {
      el.audioParaLabel.textContent = `Tiêu đề chương`;
    } else {
      const pNum = meta.segments[0]?.id === "title" ? idx : idx + 1;
      el.audioParaLabel.textContent = `Đoạn ${pNum} / ${totalParas}`;
      const pair = $(seg.id);
      if (pair) {
        pair.classList.add("speaking");
        const btn = pair.querySelector(".para-play-btn");
        if (btn) btn.textContent = !el.audio.paused ? "❚❚" : "▶";
        if (allowScroll && state.set.audioFollow) {
          pair.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
    }
  }

  function playSegment(idx) {
    const meta = state.audioMeta;
    if (!meta || !meta.segments.length) return;
    const clamped = Math.max(0, Math.min(meta.segments.length - 1, idx));
    const seg = meta.segments[clamped];
    setAudioBarVisible(true);
    const startAt = Math.max(0, seg.start);
    el.audio.playbackRate = state.set.audioRate || 1.0;

    if (el.audio.readyState >= 1) {
      state.pendingSeek = null;
      el.audio.muted = false;
      el.audio.currentTime = startAt;
      el.audio.play().catch(() => {});
      syncActiveSegment(startAt, true);
    } else {
      // Call play() synchronously inside user gesture so iOS Safari allows immediate playback
      state.pendingSeek = startAt;
      el.audio.muted = startAt > 0.05;
      syncActiveSegment(startAt, true);
      const p = el.audio.play();
      if (p && typeof p.catch === "function") p.catch(() => { el.audio.muted = false; });
    }
  }

  function playParagraph(pid) {
    if (!state.audioMeta) {
      showToast("Chương này chưa có file giọng đọc. Chạy run_tts.bat để tạo.");
      return;
    }
    const idx = state.segById.get(pid);
    if (idx === undefined) return;
    if (idx === state.activeSegIdx && !el.audio.paused) {
      el.audio.pause();
      return;
    }
    playSegment(idx);
  }

  function findFirstVisibleSegment() {
    if (!state.audioMeta) return 0;
    if (window.scrollY < 120) return 0;
    const pairs = el.content.querySelectorAll(".para-pair[data-pid]");
    for (const p of pairs) {
      const r = p.getBoundingClientRect();
      if (r.bottom > 80) {
        const idx = state.segById.get(p.dataset.pid);
        if (idx !== undefined) return idx;
      }
    }
    return 0;
  }

  function toggleAudioPlayPause() {
    if (!state.audioMeta) {
      showToast("Chương này chưa có file giọng đọc. Chạy run_tts.bat để tạo.");
      return;
    }
    setAudioBarVisible(true);
    if (el.audio.paused) {
      if (state.activeSegIdx < 0 && el.audio.currentTime < 0.05) {
        playSegment(findFirstVisibleSegment());
      } else {
        el.audio.playbackRate = state.set.audioRate || 1.0;
        el.audio.play().catch(() => {});
      }
    } else {
      el.audio.pause();
    }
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

  function renderGallery() {
    const bk = state.book;
    const mainItems = Array.isArray(bk?.galleryMain) ? bk.galleryMain : GALLERY_MAIN;
    const crestItems = Array.isArray(bk?.galleryCrests) ? bk.galleryCrests : GALLERY_CRESTS;
    if (el.galleryTitle) {
      el.galleryTitle.textContent = crestItems.length
        ? "Bìa sách, Bản đồ & Gia huy"
        : `Bìa sách & Bản đồ — ${bk?.title || ""}`;
    }
    el.galleryMain.innerHTML = mainItems.map(([s, t]) =>
      `<div class="gallery-card" data-src="${s}" data-cap="${esc(t)}"><img src="${s}" alt="${esc(t)}" loading="lazy" decoding="async" /><div class="gallery-card-caption">${esc(t)}</div></div>`
    ).join("");
    if (el.galleryCrestTitle) el.galleryCrestTitle.classList.toggle("hidden", !crestItems.length);
    el.galleryCrests.classList.toggle("hidden", !crestItems.length);
    el.galleryCrests.innerHTML = crestItems.map(([f, t]) =>
      `<div class="crest-card" data-src="assets/images/${f}" data-cap="${esc(t)}"><img src="assets/images/${f}" alt="${esc(t)}" loading="lazy" decoding="async" /><span>${esc(t)}</span></div>`
    ).join("");
  }

  function bindEvents() {
    const toggleDrawer = (o) => {
      if (document.body.classList.contains("toc-pinned") && !o) return;
      el.tocDrawer.classList.toggle("open", o);
      el.drawerBackdrop.classList.toggle("hidden", !o);
      if (o) requestAnimationFrame(() => scrollActiveTocIntoView(false));
    };
    const toggleLibrary = (o) => {
      if (o) {
        renderSeriesSwitcher();
        renderBookSwitcher();
      }
      if (el.libraryModal) el.libraryModal.classList.toggle("hidden", !o);
    };
    const toggleGallery = (o) => { toggleLibrary(false); toggleDrawer(false); el.galleryModal.classList.toggle("hidden", !o); };
    const closeLightbox = () => el.lightbox.classList.add("hidden");

    $("btnOpenDrawer").onclick = () => toggleDrawer(true);
    if (el.toolbarSeriesBadge) el.toolbarSeriesBadge.onclick = () => toggleLibrary(true);
    const btnLibFromDrawer = $("btnOpenLibraryFromDrawer");
    if (btnLibFromDrawer) btnLibFromDrawer.onclick = () => { toggleDrawer(false); toggleLibrary(true); };
    const btnCloseLib = $("btnCloseLibrary");
    const libBackdrop = $("libraryBackdrop");
    if (btnCloseLib) btnCloseLib.onclick = () => toggleLibrary(false);
    if (libBackdrop) libBackdrop.onclick = () => toggleLibrary(false);
    if (el.btnPinDrawer) {
      el.btnPinDrawer.onclick = () => {
        state.set.tocPinned = !state.set.tocPinned;
        applySettings();
        writeStore(KEYS.SET, state.set);
        if (state.set.tocPinned) {
          el.tocDrawer.classList.remove("open");
          el.drawerBackdrop.classList.add("hidden");
          requestAnimationFrame(() => scrollActiveTocIntoView(false));
        }
      };
    }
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

    if (el.seriesSwitcher) {
      el.seriesSwitcher.onclick = (e) => {
        const btn = e.target.closest(".series-card-btn");
        if (btn) selectSeries(btn.dataset.series);
      };
    }
    if (el.bookSwitcher) {
      el.bookSwitcher.onclick = (e) => {
        const b = e.target.closest(".book-tab-btn");
        if (!b) return;
        toggleLibrary(false);
        if (b.dataset.book !== state.book?.id) selectBook(b.dataset.book, true);
      };
    }
    if (el.tocSectionTabs) {
      el.tocSectionTabs.onclick = (e) => {
        const btn = e.target.closest(".toc-sec-btn");
        if (!btn) return;
        state.tocSection = btn.dataset.sec;
        updateTocSectionTabs();
        renderToc();
        requestAnimationFrame(() => scrollActiveTocIntoView(false));
      };
    }
    if (el.btnJumpActiveToc) {
      el.btnJumpActiveToc.onclick = () => {
        const cur = state.chapters.find((c) => c.chapter_id === state.chId);
        if (cur && state.tocSection !== "all") {
          const targetSec = cur.section_type === "chapter" ? "chapter" : "extras";
          if (state.tocSection !== targetSec) {
            state.tocSection = targetSec;
            updateTocSectionTabs();
            renderToc();
          }
        }
        scrollActiveTocIntoView(true);
      };
    }
    el.tocList.onclick = (e) => { const item = e.target.closest(".toc-item"); if (item) { toggleDrawer(false); openChapter(item.dataset.ch); } };
    el.tocFilter.oninput = (e) => { state.tocText = e.target.value; renderToc(); };

    el.content.onclick = (e) => {
      const playBtn = e.target.closest(".para-play-btn");
      const pair = e.target.closest(".para-pair");
      if (!pair) return;
      if (playBtn) {
        e.stopPropagation();
        playParagraph(pair.dataset.pid);
        return;
      }
      if (state.set.mode === "tap-to-reveal") {
        pair.classList.toggle("revealed");
        return;
      }
      if (state.set.mode !== "en-only" && state.audioMeta && !window.getSelection()?.toString().trim()) {
        playParagraph(pair.dataset.pid);
      }
    };

    el.btnToggleAudio.onclick = () => {
      if (!state.audioMeta) {
        showToast("Chương này chưa có file giọng đọc. Chạy run_tts.bat để tạo thêm.");
        return;
      }
      if (el.audioBar.classList.contains("hidden")) {
        playSegment(findFirstVisibleSegment());
      } else {
        toggleAudioPlayPause();
      }
    };
    el.btnAudioPlay.onclick = toggleAudioPlayPause;
    el.btnAudioPrev.onclick = () => playSegment((state.activeSegIdx > 0 ? state.activeSegIdx : 1) - 1);
    el.btnAudioNext.onclick = () => playSegment(state.activeSegIdx + 1);
    el.btnAudioClose.onclick = () => { el.audio.pause(); setAudioBarVisible(false); };
    el.btnAudioSpeed.onclick = () => {
      const i = AUDIO_SPEEDS.indexOf(state.set.audioRate);
      state.set.audioRate = AUDIO_SPEEDS[(i + 1) % AUDIO_SPEEDS.length];
      applySettings(); writeStore(KEYS.SET, state.set);
      showToast(`Tốc độ đọc: ${state.set.audioRate}x`);
    };
    el.btnAudioFollow.onclick = () => {
      state.set.audioFollow = !state.set.audioFollow;
      applySettings(); writeStore(KEYS.SET, state.set);
    };
    el.btnAudioAutoNext.onclick = () => {
      state.set.audioAutoNext = !state.set.audioAutoNext;
      applySettings(); writeStore(KEYS.SET, state.set);
    };
    el.audioSeek.oninput = () => {
      state.seeking = true;
      const dur = el.audio.duration || state.audioMeta?.duration || 0;
      const t = (Number(el.audioSeek.value) / 1000) * dur;
      el.audioTimeLabel.textContent = `${fmtTime(t)} / ${fmtTime(dur)}`;
    };
    el.audioSeek.onchange = () => {
      const dur = el.audio.duration || state.audioMeta?.duration || 0;
      const t = (Number(el.audioSeek.value) / 1000) * dur;
      el.audio.currentTime = t;
      state.seeking = false;
      syncActiveSegment(t, true);
    };
    const applyPendingSeek = () => {
      if (state.pendingSeek === null) return;
      const target = state.pendingSeek;
      state.pendingSeek = null;
      try { el.audio.currentTime = target; } catch {}
      el.audio.muted = false;
      el.audio.playbackRate = state.set.audioRate || 1.0;
      syncActiveSegment(target, true);
    };
    el.audio.addEventListener("loadedmetadata", applyPendingSeek);
    el.audio.addEventListener("canplay", applyPendingSeek);
    el.audio.addEventListener("timeupdate", () => {
      if (state.pendingSeek !== null) return;
      syncActiveSegment(el.audio.currentTime, true);
    });
    el.audio.addEventListener("play", updatePlayButtonUI);
    el.audio.addEventListener("pause", updatePlayButtonUI);
    el.audio.addEventListener("ended", () => {
      updatePlayButtonUI();
      if (state.set.audioAutoNext && state.chId) {
        const idx = state.chapters.findIndex((c) => c.chapter_id === state.chId);
        const next = idx >= 0 && idx + 1 < state.chapters.length ? state.chapters[idx + 1] : null;
        if (next) {
          state.autoPlayNext = true;
          openChapter(next.chapter_id);
        }
      }
    });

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

    window.addEventListener("scroll", scheduleProgressBar, { passive: true });
    document.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === " " && !el.audioBar.classList.contains("hidden")) { e.preventDefault(); toggleAudioPlayPause(); }
      else if (e.key === "/") { e.preventDefault(); el.searchBar.classList.remove("hidden"); el.searchInput.focus(); }
      else if (e.key === "Escape") { closeLightbox(); toggleGallery(false); toggleLibrary(false); toggleDrawer(false); el.settingsPanel.classList.add("hidden"); }
      else if (e.key.toLowerCase() === "m") toggleDrawer(!el.tocDrawer.classList.contains("open"));
      else if (e.key.toLowerCase() === "l") toggleLibrary(el.libraryModal?.classList.contains("hidden"));
      else if (e.key === "ArrowLeft" && !e.altKey && !e.ctrlKey && !el.btnPrevCh.disabled) el.btnPrevCh.click();
      else if (e.key === "ArrowRight" && !e.altKey && !e.ctrlKey && !el.btnNextCh.disabled) el.btnNextCh.click();
    });
  }

  state.set = readStore(KEYS.SET, DEF_SET);
  applySettings();
  renderGallery();
  bindEvents();
  initData();
})();
