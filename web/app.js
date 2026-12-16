(() => {
  "use strict";

  const STORAGE_KEYS = {
    SETTINGS: "got_reader_settings_v1",
    PROGRESS: "got_reader_progress_v1",
    TTS: "got_reader_edge_tts_v1",
  };

  const DEFAULT_SETTINGS = {
    mode: "interleaved", // interleaved | side-by-side | tap-to-reveal | vi-only
    theme: "sepia",      // light | sepia | dark
    font: "Lora",        // Lora | Merriweather | Georgia
    fontSize: 18,
    lineHeight: 1.75,
  };

  const DEFAULT_TTS_SETTINGS = {
    mode: "vi",                      // en | vi | bilingual
    rate: 1,                         // 0.75 | 1 | 1.25 | 1.5
    voiceEn: "en-GB-RyanNeural",
    voiceVi: "vi-VN-NamMinhNeural",
  };

  const GALLERY_MAIN = [
    { src: "assets/images/cover.jpeg", title: "Bìa sách — A Game of Thrones" },
    { src: "assets/images/00005.jpg", title: "Trang nhan đề gốc" },
    { src: "assets/images/00006.jpg", title: "Bản đồ Phương Bắc (The North)" },
    { src: "assets/images/00007.jpg", title: "Bản đồ Phương Nam (The South)" },
  ];

  const GALLERY_CRESTS = [
    { src: "assets/images/00009.jpg", title: "House Baratheon" },
    { src: "assets/images/00010.jpg", title: "House Stark" },
    { src: "assets/images/00011.jpg", title: "House Lannister" },
    { src: "assets/images/00012.jpg", title: "House Arryn" },
    { src: "assets/images/00013.jpg", title: "House Tully" },
    { src: "assets/images/00014.jpg", title: "House Tyrell" },
    { src: "assets/images/00015.jpg", title: "House Greyjoy" },
    { src: "assets/images/00016.jpg", title: "House Martell" },
    { src: "assets/images/00017.jpg", title: "House Targaryen" },
  ];

  const state = {
    settings: { ...DEFAULT_SETTINGS },
    allChapters: [],
    bilingualMap: new Map(),
    currentChapterId: null,
    currentChapterData: null,
    tocFilterText: "",
    tocFilterMode: "all", // all | translated
    searchMatches: [],
    searchIndex: -1,
    paragraphObserver: null,
    saveTimer: null,
    tts: {
      available: false,
      apiAvailable: false,
      staticManifest: {},   // { vi: { voice, chapters: Set }, en: { voice, chapters: Set } }
      settings: { ...DEFAULT_TTS_SETTINGS },
      voices: { en: [], vi: [] },
      audio: new Audio(),
      isPlaying: false,
      isPaused: false,
      currentIndex: -1,
      currentLang: "en",
      token: 0,
      blobCache: new Map(), // key -> objectURL
      activeAbort: null,
      prefetchAbort: null,
      preloadAbort: null,
      isPreloading: false,
    },
  };

  // DOM References
  const el = {
    html: document.documentElement,
    progressBar: document.getElementById("readingProgressBar"),
    toolbarChapterLabel: document.getElementById("toolbarChapterLabel"),
    btnOpenDrawer: document.getElementById("btnOpenDrawer"),
    btnCloseDrawer: document.getElementById("btnCloseDrawer"),
    drawerBackdrop: document.getElementById("drawerBackdrop"),
    tocDrawer: document.getElementById("tocDrawer"),
    tocProgressText: document.getElementById("tocProgressText"),
    tocFilterInput: document.getElementById("tocFilterInput"),
    tocList: document.getElementById("tocList"),
    btnDrawerGallery: document.getElementById("btnDrawerGallery"),

    modeBtns: document.querySelectorAll(".mode-btn"),
    btnToggleSearch: document.getElementById("btnToggleSearch"),
    searchBar: document.getElementById("searchBar"),
    chapterSearchInput: document.getElementById("chapterSearchInput"),
    searchMatchInfo: document.getElementById("searchMatchInfo"),
    btnSearchPrev: document.getElementById("btnSearchPrev"),
    btnSearchNext: document.getElementById("btnSearchNext"),
    btnSearchClose: document.getElementById("btnSearchClose"),

    btnToggleSettings: document.getElementById("btnToggleSettings"),
    settingsPanel: document.getElementById("settingsPanel"),
    themeBtns: document.querySelectorAll(".theme-btn"),
    fontBtns: document.querySelectorAll(".font-btn"),
    fontSizeSlider: document.getElementById("fontSizeSlider"),
    fontSizeValue: document.getElementById("fontSizeValue"),
    lineHeightSlider: document.getElementById("lineHeightSlider"),
    lineHeightValue: document.getElementById("lineHeightValue"),

    chapterMetaBadge: document.getElementById("chapterMetaBadge"),
    chapterTitleEn: document.getElementById("chapterTitleEn"),
    chapterTitleVi: document.getElementById("chapterTitleVi"),
    tapRevealActions: document.getElementById("tapRevealActions"),
    btnRevealAll: document.getElementById("btnRevealAll"),
    btnHideAll: document.getElementById("btnHideAll"),
    chapterContent: document.getElementById("chapterContent"),
    btnPrevChapter: document.getElementById("btnPrevChapter"),
    btnNextChapter: document.getElementById("btnNextChapter"),
    btnScrollTop: document.getElementById("btnScrollTop"),

    btnOpenGallery: document.getElementById("btnOpenGallery"),
    galleryModal: document.getElementById("galleryModal"),
    galleryBackdrop: document.getElementById("galleryBackdrop"),
    btnCloseGallery: document.getElementById("btnCloseGallery"),
    galleryMainGrid: document.getElementById("galleryMainGrid"),
    galleryCrestGrid: document.getElementById("galleryCrestGrid"),

    lightbox: document.getElementById("lightbox"),
    lightboxImg: document.getElementById("lightboxImg"),
    lightboxCaption: document.getElementById("lightboxCaption"),
    btnCloseLightbox: document.getElementById("btnCloseLightbox"),

    ttsPlayer: document.getElementById("ttsPlayer"),
    ttsSeekBar: document.getElementById("ttsSeekBar"),
    ttsTimeCurrent: document.getElementById("ttsTimeCurrent"),
    ttsTimeTotal: document.getElementById("ttsTimeTotal"),
    btnTtsPrev: document.getElementById("btnTtsPrev"),
    btnTtsRewind: document.getElementById("btnTtsRewind"),
    btnTtsPlayPause: document.getElementById("btnTtsPlayPause"),
    btnTtsForward: document.getElementById("btnTtsForward"),
    ttsPlayIcon: document.getElementById("ttsPlayIcon"),
    btnTtsStop: document.getElementById("btnTtsStop"),
    btnTtsNext: document.getElementById("btnTtsNext"),
    ttsStatusText: document.getElementById("ttsStatusText"),
    ttsModeBtns: document.querySelectorAll(".tts-mode-btn"),
    ttsSpeedBtns: document.querySelectorAll(".tts-speed-btn"),
    btnPreloadChapter: document.getElementById("btnPreloadChapter"),
    btnToggleVoices: document.getElementById("btnToggleVoices"),
    ttsVoicesDrawer: document.getElementById("ttsVoicesDrawer"),
    voiceSelectEn: document.getElementById("voiceSelectEn"),
    voiceSelectVi: document.getElementById("voiceSelectVi"),

    toast: document.getElementById("toast"),
  };

  /* ========================================================================
     Utilities
     ======================================================================== */
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderMarkdownItalics(text) {
    const escaped = escapeHtml(text || "");
    return escaped.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.toast.classList.add("hidden");
    }, 2600);
  }

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || "{}");
      state.settings = { ...DEFAULT_SETTINGS, ...saved };
    } catch {
      state.settings = { ...DEFAULT_SETTINGS };
    }
    applySettings();
  }

  function saveSettings() {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
  }

  function applySettings() {
    const { mode, theme, font, fontSize, lineHeight } = state.settings;
    el.html.setAttribute("data-mode", mode);
    el.html.setAttribute("data-theme", theme);

    const fontMap = {
      Lora: '"Lora", Georgia, serif',
      Merriweather: '"Merriweather", Georgia, serif',
      Georgia: 'Georgia, "Times New Roman", serif',
    };
    el.html.style.setProperty("--reader-font", fontMap[font] || fontMap.Lora);
    el.html.style.setProperty("--reader-size", `${fontSize}px`);
    el.html.style.setProperty("--reader-line-height", String(lineHeight));

    el.modeBtns.forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });

    el.themeBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.theme === theme);
    });

    el.fontBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.font === font);
    });

    el.fontSizeSlider.value = String(fontSize);
    el.fontSizeValue.textContent = `${fontSize}px`;
    el.lineHeightSlider.value = String(lineHeight);
    el.lineHeightValue.textContent = Number(lineHeight).toFixed(2);

    el.tapRevealActions.classList.toggle("hidden", mode !== "tap-to-reveal");
  }

  function loadProgress() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEYS.PROGRESS) || "{}");
    } catch {
      return {};
    }
  }

  function saveProgress(chapterId, paragraphId) {
    const progress = loadProgress();
    progress.lastChapterId = chapterId;
    if (paragraphId) {
      progress.paragraphs = progress.paragraphs || {};
      progress.paragraphs[chapterId] = paragraphId;
    }
    localStorage.setItem(STORAGE_KEYS.PROGRESS, JSON.stringify(progress));
  }

  /* ========================================================================
     Data Loading (TOC & Chapters)
     ======================================================================== */
  async function fetchJsonSafe(url) {
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function initData() {
    const [bilingualToc, enToc] = await Promise.all([
      fetchJsonSafe("../data/bilingual/toc.json"),
      fetchJsonSafe("../data/en/toc.json"),
    ]);

    if (bilingualToc && Array.isArray(bilingualToc.chapters)) {
      bilingualToc.chapters.forEach((ch) => {
        state.bilingualMap.set(ch.chapter_id, ch);
      });
    }

    if (enToc && Array.isArray(enToc.chapters)) {
      state.allChapters = enToc.chapters.map((ch) => {
        const bi = state.bilingualMap.get(ch.chapter_id);
        return {
          ...ch,
          title_vi: bi ? bi.title_vi : null,
          translated: Boolean(bi),
        };
      });
    } else if (bilingualToc && Array.isArray(bilingualToc.chapters)) {
      state.allChapters = bilingualToc.chapters.map((ch) => ({
        ...ch,
        translated: true,
      }));
    }

    const translatedCount = state.allChapters.filter((c) => c.translated).length;
    el.tocProgressText.textContent = `Đã dịch: ${translatedCount} / ${state.allChapters.length} mục`;

    renderTocList();

    // Determine initial chapter: saved progress -> latest translated chapter -> first chapter
    const saved = loadProgress();
    let initialChapterId = saved.lastChapterId;

    if (!initialChapterId || !state.allChapters.some((c) => c.chapter_id === initialChapterId)) {
      const translatedList = state.allChapters.filter((c) => c.translated);
      if (translatedList.length > 0) {
        initialChapterId = translatedList[translatedList.length - 1].chapter_id;
      } else if (state.allChapters.length > 0) {
        initialChapterId = state.allChapters[0].chapter_id;
      }
    }

    if (initialChapterId) {
      const savedParaId = saved.paragraphs ? saved.paragraphs[initialChapterId] : null;
      await openChapter(initialChapterId, savedParaId);
    } else {
      el.chapterContent.innerHTML =
        '<div class="loading-state">Chưa tìm thấy dữ liệu chương nào trong data/bilingual/ hoặc data/en/.</div>';
    }
  }

  /* ========================================================================
     TOC Rendering
     ======================================================================== */
  function renderTocList() {
    const filter = state.tocFilterText.trim().toLowerCase();
    const onlyTranslated = state.tocFilterMode === "translated";

    const groups = {
      front_matter: { label: "Phần mở đầu (Front Matter)", items: [] },
      chapter: { label: "Các chương truyện chính", items: [] },
      appendix: { label: "Phụ lục & Gia phả (Appendix)", items: [] },
    };

    for (const ch of state.allChapters) {
      if (onlyTranslated && !ch.translated) continue;
      if (filter) {
        const hay = `${ch.chapter_id} ${ch.title_en} ${ch.title_vi || ""}`.toLowerCase();
        if (!hay.includes(filter)) continue;
      }
      const key = groups[ch.section_type] ? ch.section_type : "chapter";
      groups[key].items.push(ch);
    }

    const frag = document.createDocumentFragment();
    let totalShown = 0;

    for (const group of Object.values(groups)) {
      if (group.items.length === 0) continue;
      const heading = document.createElement("div");
      heading.className = "toc-group-label";
      heading.textContent = group.label;
      frag.appendChild(heading);

      for (const ch of group.items) {
        totalShown++;
        const btn = document.createElement("button");
        btn.className = "toc-item";
        if (ch.chapter_id === state.currentChapterId) {
          btn.classList.add("active");
        }
        btn.dataset.chapterId = ch.chapter_id;

        const num = ch.chapter_id.replace("chapter_", "");
        const displayTitle = ch.title_vi ? `${num}. ${ch.title_vi}` : `${num}. ${ch.title_en}`;
        const subTitle = ch.title_vi
          ? `${ch.title_en} · ${ch.paragraph_count} đoạn`
          : `${ch.paragraph_count} đoạn (bản gốc tiếng Anh)`;

        btn.innerHTML = `
          <div class="toc-item-main">
            <span class="toc-item-title">${escapeHtml(displayTitle)}</span>
            <span class="toc-item-sub">${escapeHtml(subTitle)}</span>
          </div>
          <span class="toc-badge ${ch.translated ? "done" : "pending"}">
            ${ch.translated ? "Đã dịch" : "Chưa dịch"}
          </span>
        `;
        btn.addEventListener("click", () => {
          closeDrawer();
          openChapter(ch.chapter_id, null);
        });
        frag.appendChild(btn);
      }
    }

    el.tocList.innerHTML = "";
    if (totalShown === 0) {
      el.tocList.innerHTML = '<div class="loading-state">Không tìm thấy chương phù hợp.</div>';
    } else {
      el.tocList.appendChild(frag);
    }
  }

  /* ========================================================================
     Chapter Rendering & Scroll Tracking
     ======================================================================== */
  async function openChapter(chapterId, scrollToParaId = null) {
    cancelChapterPreload();
    stopTts();
    state.currentChapterId = chapterId;
    clearSearch();

    el.chapterContent.innerHTML = '<div class="loading-state">Đang tải chương...</div>';

    const entry = state.allChapters.find((c) => c.chapter_id === chapterId);
    let data = await fetchJsonSafe(`../data/bilingual/${chapterId}.json`);
    let isTranslated = true;

    if (!data) {
      isTranslated = false;
      data = await fetchJsonSafe(`../data/en/${chapterId}.json`);
    }

    if (!data) {
      el.chapterContent.innerHTML =
        `<div class="loading-state">Không thể tải dữ liệu cho ${escapeHtml(chapterId)}.</div>`;
      return;
    }

    state.currentChapterData = data;
    saveProgress(chapterId, scrollToParaId);

    // Update Header & Toolbar
    const sectionLabels = {
      front_matter: "Front Matter",
      chapter: "Chương truyện",
      appendix: "Phụ lục",
    };
    const num = chapterId.replace("chapter_", "");
    el.chapterMetaBadge.textContent = `${sectionLabels[data.section_type] || "Mục"} · #${num}`;
    el.chapterTitleEn.textContent = data.title_en;
    el.chapterTitleVi.textContent = isTranslated ? (data.title_vi || "") : "(Chưa có bản dịch tiếng Việt)";
    el.toolbarChapterLabel.textContent = isTranslated && data.title_vi
      ? `#${num} ${data.title_vi} (${data.title_en})`
      : `#${num} ${data.title_en}`;
    document.title = `${data.title_vi || data.title_en} — A Game of Thrones Song Ngữ`;

    // Render Paragraphs
    const frag = document.createDocumentFragment();

    if (!isTranslated) {
      const banner = document.createElement("div");
      banner.className = "untranslated-banner";
      banner.innerHTML =
        "<strong>Chương này chưa được dịch sang tiếng Việt.</strong> " +
        "Bạn đang xem tạm bản gốc tiếng Anh từ <code>data/en/</code>. " +
        "Chạy <code>run_translate.bat</code> để dịch tự động các chương còn lại.";
      frag.appendChild(banner);
    }

    const paragraphs = data.paragraphs || [];
    if (paragraphs.length === 0) {
      const empty = document.createElement("div");
      empty.className = "loading-state";
      empty.textContent = "Mục này chỉ là trang tiêu đề phân cách (không có đoạn văn).";
      frag.appendChild(empty);
    } else {
      paragraphs.forEach((p, idx) => {
        const pair = document.createElement("div");
        pair.className = "para-pair";
        pair.id = p.id;
        pair.dataset.paraId = p.id;
        pair.dataset.paraIndex = String(idx);

        // Quick-read Edge TTS buttons
        const actions = document.createElement("div");
        actions.className = "para-tts-actions";

        const btnEn = document.createElement("button");
        btnEn.type = "button";
        btnEn.className = "para-tts-btn";
        btnEn.dataset.lang = "en";
        btnEn.title = "Đọc tiếng Anh (Edge Neural TTS) từ đoạn này";
        btnEn.textContent = "🔊 EN";
        btnEn.addEventListener("click", (e) => {
          e.stopPropagation();
          startTtsFromParagraph(idx, "en");
        });
        actions.appendChild(btnEn);

        if (isTranslated && p.vi) {
          const btnVi = document.createElement("button");
          btnVi.type = "button";
          btnVi.className = "para-tts-btn";
          btnVi.dataset.lang = "vi";
          btnVi.title = "Đọc tiếng Việt (Edge Neural TTS) từ đoạn này";
          btnVi.textContent = "🔊 VI";
          btnVi.addEventListener("click", (e) => {
            e.stopPropagation();
            startTtsFromParagraph(idx, "vi");
          });
          actions.appendChild(btnVi);
        }

        pair.appendChild(actions);

        const pEn = document.createElement("p");
        pEn.className = "para-en";
        pEn.innerHTML = renderMarkdownItalics(p.en);
        pEn.addEventListener("click", (e) => {
          if (!state.tts.available) return;
          if (window.getSelection && window.getSelection().toString().trim()) return;
          e.stopPropagation();
          startTtsFromParagraph(idx, "en");
        });
        pair.appendChild(pEn);

        if (isTranslated && p.vi) {
          pair.classList.add("has-vi");
          const pVi = document.createElement("p");
          pVi.className = "para-vi";
          pVi.innerHTML = renderMarkdownItalics(p.vi);
          pVi.addEventListener("click", (e) => {
            if (window.getSelection && window.getSelection().toString().trim()) return;
            if (state.settings.mode === "tap-to-reveal") {
              pair.classList.toggle("revealed");
              return;
            }
            if (!state.tts.available) return;
            e.stopPropagation();
            startTtsFromParagraph(idx, "vi");
          });
          pair.appendChild(pVi);
        }

        frag.appendChild(pair);
      });
    }

    el.chapterContent.innerHTML = "";
    el.chapterContent.appendChild(frag);
    updateTtsIdleStatus();
    if (state.tts.available && paragraphs.length > 0) {
      const warmLang = state.tts.settings.mode === "en" ? "en" : (state.tts.settings.mode === "vi" ? "vi" : "en");
      prefetchUpcoming({ index: 0, lang: warmLang });
    }

    updateChapterNavButtons(entry ? state.allChapters.indexOf(entry) : -1);
    renderTocList();
    setupParagraphObserver();

    if (scrollToParaId) {
      const target = document.getElementById(scrollToParaId);
      if (target) {
        requestAnimationFrame(() => {
          target.scrollIntoView({ behavior: "auto", block: "start" });
          showToast(`Đã mở lại đúng vị trí đang đọc (${scrollToParaId})`);
        });
      }
    } else {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    updateReadingProgressBar();
  }

  function updateChapterNavButtons(currentIdx) {
    const prev = currentIdx > 0 ? state.allChapters[currentIdx - 1] : null;
    const next =
      currentIdx >= 0 && currentIdx + 1 < state.allChapters.length
        ? state.allChapters[currentIdx + 1]
        : null;

    el.btnPrevChapter.disabled = !prev;
    el.btnPrevChapter.onclick = prev ? () => openChapter(prev.chapter_id, null) : null;
    el.btnPrevChapter.textContent = prev
      ? `← ${prev.title_vi || prev.title_en}`
      : "← Chương trước";

    el.btnNextChapter.disabled = !next;
    el.btnNextChapter.onclick = next ? () => openChapter(next.chapter_id, null) : null;
    el.btnNextChapter.textContent = next
      ? `${next.title_vi || next.title_en} →`
      : "Chương tiếp theo →";
  }

  function setupParagraphObserver() {
    if (state.paragraphObserver) {
      state.paragraphObserver.disconnect();
    }

    const pairs = el.chapterContent.querySelectorAll(".para-pair");
    if (pairs.length === 0) return;

    state.paragraphObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);

        if (visible.length > 0 && state.currentChapterId) {
          const topParaId = visible[0].target.dataset.paraId;
          clearTimeout(state.saveTimer);
          state.saveTimer = setTimeout(() => {
            saveProgress(state.currentChapterId, topParaId);
          }, 350);
        }
      },
      {
        rootMargin: "-70px 0px -65% 0px",
        threshold: 0,
      }
    );

    pairs.forEach((pair) => state.paragraphObserver.observe(pair));
  }

  function updateReadingProgressBar() {
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docHeight > 0 ? Math.min(100, Math.max(0, (window.scrollY / docHeight) * 100)) : 0;
    el.progressBar.style.width = `${pct}%`;
  }

  /* ========================================================================
     In-Chapter Search
     ======================================================================== */
  function clearSearchHighlights() {
    const marks = el.chapterContent.querySelectorAll("mark.search-hl");
    marks.forEach((mark) => {
      const parent = mark.parentNode;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    });
    state.searchMatches = [];
    state.searchIndex = -1;
  }

  function clearSearch() {
    clearSearchHighlights();
    el.chapterSearchInput.value = "";
    el.searchMatchInfo.textContent = "0 kết quả";
  }

  function runChapterSearch(query) {
    clearSearchHighlights();
    const q = query.trim();
    if (!q) {
      el.searchMatchInfo.textContent = "0 kết quả";
      return;
    }

    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    const walker = document.createTreeWalker(el.chapterContent, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeValue && regex.test(node.nodeValue)) {
        textNodes.push(node);
      }
      regex.lastIndex = 0;
    }

    for (const textNode of textNodes) {
      const text = textNode.nodeValue;
      const frag = document.createDocumentFragment();
      let lastIdx = 0;
      let match;
      regex.lastIndex = 0;
      while ((match = regex.exec(text)) !== null) {
        if (match.index > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
        }
        const mark = document.createElement("mark");
        mark.className = "search-hl";
        mark.textContent = match[0];
        frag.appendChild(mark);
        state.searchMatches.push(mark);
        lastIdx = regex.lastIndex;
      }
      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
      textNode.parentNode.replaceChild(frag, textNode);
    }

    if (state.searchMatches.length > 0) {
      jumpToSearchMatch(0);
    } else {
      el.searchMatchInfo.textContent = "0 kết quả";
    }
  }

  function jumpToSearchMatch(idx) {
    if (state.searchMatches.length === 0) return;
    if (state.searchIndex >= 0 && state.searchMatches[state.searchIndex]) {
      state.searchMatches[state.searchIndex].classList.remove("active");
    }
    state.searchIndex = (idx + state.searchMatches.length) % state.searchMatches.length;
    const current = state.searchMatches[state.searchIndex];
    current.classList.add("active");
    // Auto-reveal if hidden in tap-to-reveal mode
    const pair = current.closest(".para-pair");
    if (pair) pair.classList.add("revealed");
    current.scrollIntoView({ behavior: "smooth", block: "center" });
    el.searchMatchInfo.textContent = `${state.searchIndex + 1} / ${state.searchMatches.length}`;
  }

  /* ========================================================================
     Drawer, Gallery & Lightbox
     ======================================================================== */
  function openDrawer() {
    el.tocDrawer.classList.add("open");
    el.drawerBackdrop.classList.remove("hidden");
  }

  function closeDrawer() {
    el.tocDrawer.classList.remove("open");
    el.drawerBackdrop.classList.add("hidden");
  }

  function initGallery() {
    el.galleryMainGrid.innerHTML = "";
    for (const item of GALLERY_MAIN) {
      const card = document.createElement("div");
      card.className = "gallery-card";
      card.innerHTML = `
        <img src="${item.src}" alt="${escapeHtml(item.title)}" loading="lazy" />
        <div class="gallery-card-caption">${escapeHtml(item.title)}</div>
      `;
      card.addEventListener("click", () => openLightbox(item.src, item.title));
      el.galleryMainGrid.appendChild(card);
    }

    el.galleryCrestGrid.innerHTML = "";
    for (const crest of GALLERY_CRESTS) {
      const card = document.createElement("div");
      card.className = "crest-card";
      card.innerHTML = `
        <img src="${crest.src}" alt="${escapeHtml(crest.title)}" loading="lazy" />
        <span>${escapeHtml(crest.title)}</span>
      `;
      card.addEventListener("click", () => openLightbox(crest.src, crest.title));
      el.galleryCrestGrid.appendChild(card);
    }
  }

  function openGallery() {
    closeDrawer();
    el.galleryModal.classList.remove("hidden");
  }

  function closeGallery() {
    el.galleryModal.classList.add("hidden");
  }

  function openLightbox(src, caption) {
    el.lightboxImg.src = src;
    el.lightboxImg.alt = caption;
    el.lightboxCaption.textContent = caption;
    el.lightbox.classList.remove("hidden");
  }

  function closeLightbox() {
    el.lightbox.classList.add("hidden");
  }

  /* ========================================================================
     Edge Neural TTS Audio Engine (via Local Python API /api/tts)
     ======================================================================== */
  function loadTtsSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.TTS) || "{}");
      state.tts.settings = { ...DEFAULT_TTS_SETTINGS, ...saved };
    } catch {
      state.tts.settings = { ...DEFAULT_TTS_SETTINGS };
    }
    applyTtsSettingsUI();
  }

  function saveTtsSettings() {
    localStorage.setItem(STORAGE_KEYS.TTS, JSON.stringify(state.tts.settings));
  }

  function applyTtsSettingsUI() {
    const { mode, rate } = state.tts.settings;
    el.ttsModeBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.ttsMode === mode);
    });
    el.ttsSpeedBtns.forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.rate) === Number(rate));
    });
    state.tts.audio.playbackRate = Number(rate) || 1;
  }

  function populateVoiceSelect(selectEl, voices, settingKey) {
    selectEl.innerHTML = "";
    const savedId = state.tts.settings[settingKey];
    let matched = false;
    for (const v of voices) {
      const opt = document.createElement("option");
      opt.value = v.id;
      opt.textContent = v.label;
      if (v.id === savedId) {
        opt.selected = true;
        matched = true;
      }
      selectEl.appendChild(opt);
    }
    if (!matched && voices.length > 0) {
      selectEl.selectedIndex = 0;
      state.tts.settings[settingKey] = voices[0].id;
      saveTtsSettings();
    }
  }

  async function initEdgeTts() {
    loadTtsSettings();

    const [manifest, health] = await Promise.all([
      fetchJsonSafe("../data/audio/manifest.json"),
      fetchJsonSafe("/api/tts/health"),
    ]);

    state.tts.staticManifest = {};
    let hasStaticAudio = false;
    if (manifest && typeof manifest === "object") {
      for (const lang of ["vi", "en"]) {
        if (manifest[lang] && Array.isArray(manifest[lang].chapters) && manifest[lang].chapters.length > 0) {
          state.tts.staticManifest[lang] = {
            voice: manifest[lang].voice || "",
            chapters: new Set(manifest[lang].chapters),
          };
          hasStaticAudio = true;
        }
      }
    }

    state.tts.apiAvailable = Boolean(health && health.status === "ok");
    state.tts.available = hasStaticAudio || state.tts.apiAvailable;

    if (!state.tts.available) {
      el.ttsPlayer.classList.add("hidden");
      document.body.classList.remove("tts-ready");
      return;
    }

    el.ttsPlayer.classList.remove("hidden");
    document.body.classList.add("tts-ready");

    if (state.tts.apiAvailable) {
      const voices = await fetchJsonSafe("/api/tts/voices");
      if (voices) {
        state.tts.voices = voices;
        populateVoiceSelect(el.voiceSelectEn, voices.en || [], "voiceEn");
        populateVoiceSelect(el.voiceSelectVi, voices.vi || [], "voiceVi");
      }
    } else {
      // Static-only mode (e.g. GitHub Pages): hide local preload button and populate available static voices
      if (el.btnPreloadChapter) el.btnPreloadChapter.classList.add("hidden");
      const staticVi = state.tts.staticManifest.vi
        ? [{ id: state.tts.staticManifest.vi.voice, label: "Nam Minh — MP3 có sẵn (Offline/GitHub)" }]
        : [];
      const staticEn = state.tts.staticManifest.en
        ? [{ id: state.tts.staticManifest.en.voice, label: "English — MP3 có sẵn (Offline/GitHub)" }]
        : [];
      populateVoiceSelect(el.voiceSelectVi, staticVi, "voiceVi");
      populateVoiceSelect(el.voiceSelectEn, staticEn, "voiceEn");
      if (staticVi.length > 0 && staticEn.length === 0) {
        state.tts.settings.mode = "vi";
        applyTtsSettingsUI();
      }
    }

    updateTtsIdleStatus();
  }

  function hasStaticAudioFor(chapterId, lang, voice) {
    const info = state.tts.staticManifest[lang];
    if (!info || !info.chapters.has(chapterId)) return false;
    if (!state.tts.apiAvailable) return true;
    return !info.voice || info.voice === voice;
  }

  function getVoiceId(lang) {
    return lang === "vi" ? state.tts.settings.voiceVi : state.tts.settings.voiceEn;
  }

  function getNextStep(index, finishedLang) {
    const paragraphs = state.currentChapterData?.paragraphs || [];
    const mode = state.tts.settings.mode;
    if (mode === "bilingual") {
      if (finishedLang === "en" && paragraphs[index]?.vi) {
        return { index, lang: "vi" };
      }
      if (index + 1 < paragraphs.length) {
        return { index: index + 1, lang: "en" };
      }
      return null;
    }
    if (index + 1 < paragraphs.length) {
      return { index: index + 1, lang: mode === "vi" ? "vi" : "en" };
    }
    return null;
  }

  function abortPendingFetches() {
    if (state.tts.activeAbort) {
      state.tts.activeAbort.abort();
      state.tts.activeAbort = null;
    }
    if (state.tts.prefetchAbort) {
      state.tts.prefetchAbort.abort();
      state.tts.prefetchAbort = null;
    }
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? "0" : ""}${r}`;
  }

  function updateSeekUI() {
    const audio = state.tts.audio;
    const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
    const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    el.ttsTimeCurrent.textContent = formatTime(cur);
    el.ttsTimeTotal.textContent = formatTime(dur);
    el.ttsSeekBar.max = dur > 0 ? String(dur) : "100";
    el.ttsSeekBar.value = dur > 0 ? String(Math.min(cur, dur)) : "0";
  }

  function seekTtsBy(deltaSeconds) {
    if (!state.tts.isPlaying) return;
    const audio = state.tts.audio;
    const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
    if (dur <= 0) return;

    const target = audio.currentTime + deltaSeconds;
    if (target < 0) {
      if (audio.currentTime <= 1.2 && state.tts.currentIndex > 0) {
        stepTtsParagraph(-1);
      } else {
        audio.currentTime = 0;
        updateSeekUI();
      }
      return;
    }

    if (target >= dur) {
      const next = getNextStep(state.tts.currentIndex, state.tts.currentLang);
      if (next) playTtsStep(next.index, next.lang);
      else advanceToNextChapterAndPlay();
      return;
    }

    audio.currentTime = target;
    updateSeekUI();
  }

  function resetAudioElement() {
    const audio = state.tts.audio;
    audio.onended = null;
    audio.onerror = null;
    audio.ontimeupdate = null;
    audio.onloadedmetadata = null;
    audio.pause();
    audio.currentTime = 0;
    if (el.ttsSeekBar) {
      el.ttsSeekBar.value = "0";
      el.ttsTimeCurrent.textContent = "0:00";
      el.ttsTimeTotal.textContent = "0:00";
    }
  }

  async function fetchAudioBlobUrl(text, voice, signal, meta = null) {
    const cacheKey = `${voice}|${text}`;
    if (state.tts.blobCache.has(cacheKey)) {
      return state.tts.blobCache.get(cacheKey);
    }

    let res = null;
    // Priority 1: Static pre-built MP3 file in data/audio/{lang}/{chapterId}/{paraId}.mp3
    if (meta && meta.chapterId && meta.paraId && meta.lang && hasStaticAudioFor(meta.chapterId, meta.lang, voice)) {
      const staticUrl = `../data/audio/${meta.lang}/${meta.chapterId}/${meta.paraId}.mp3`;
      try {
        const staticRes = await fetch(staticUrl, { signal });
        if (staticRes.ok) {
          res = staticRes;
        }
      } catch (err) {
        if (err && err.name === "AbortError") throw err;
      }
    }

    // Priority 2: Local Python Edge TTS API fallback
    if (!res) {
      if (!state.tts.apiAvailable) {
        throw new Error("STATIC_AUDIO_NOT_FOUND");
      }
      res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice }),
        signal,
      });
    }

    if (!res.ok) throw new Error(`TTS HTTP ${res.status}`);

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);

    // Keep in-memory blob cache up to 300 items (fits an entire chapter in RAM)
    if (state.tts.blobCache.size >= 300) {
      const oldestKey = state.tts.blobCache.keys().next().value;
      URL.revokeObjectURL(state.tts.blobCache.get(oldestKey));
      state.tts.blobCache.delete(oldestKey);
    }
    state.tts.blobCache.set(cacheKey, url);
    return url;
  }

  function prefetchUpcoming(step) {
    if (!step) return;
    if (state.tts.prefetchAbort) {
      state.tts.prefetchAbort.abort();
    }
    const controller = new AbortController();
    state.tts.prefetchAbort = controller;

    const paragraphs = state.currentChapterData?.paragraphs || [];
    const chId = state.currentChapterId;
    // Build next 4 upcoming steps and fetch 2 in parallel (gentle on Edge TTS rate limit)
    const queue = [];
    let cursor = step;
    for (let i = 0; i < 4 && cursor; i++) {
      queue.push(cursor);
      cursor = getNextStep(cursor.index, cursor.lang);
    }

    const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
      while (queue.length > 0 && !controller.signal.aborted) {
        const s = queue.shift();
        if (!s) break;
        const para = paragraphs[s.index];
        if (!para) continue;
        const text = s.lang === "vi" ? para.vi : para.en;
        if (!text) continue;
        const voice = getVoiceId(s.lang);
        if (state.tts.blobCache.has(`${voice}|${text}`)) continue;
        try {
          await fetchAudioBlobUrl(text, voice, controller.signal, {
            chapterId: chId,
            paraId: para.id,
            lang: s.lang,
          });
        } catch {
          return;
        }
      }
    });
    Promise.all(workers).catch(() => {});
  }

  function cancelChapterPreload() {
    if (state.tts.preloadAbort) {
      state.tts.preloadAbort.abort();
      state.tts.preloadAbort = null;
    }
    state.tts.isPreloading = false;
    if (el.btnPreloadChapter) {
      el.btnPreloadChapter.classList.remove("loading", "done");
      el.btnPreloadChapter.textContent = "⬇ Tải cả chương";
    }
  }

  async function togglePreloadChapter() {
    if (!state.tts.available) return;
    if (state.tts.isPreloading) {
      cancelChapterPreload();
      showToast("Đã dừng tải trước giọng đọc.");
      return;
    }

    const paragraphs = state.currentChapterData?.paragraphs || [];
    if (paragraphs.length === 0) return;

    const mode = state.tts.settings.mode;
    const tasks = [];
    for (const p of paragraphs) {
      if ((mode === "en" || mode === "bilingual") && p.en) {
        tasks.push({ text: p.en, voice: getVoiceId("en") });
      }
      if ((mode === "vi" || mode === "bilingual") && p.vi) {
        tasks.push({ text: p.vi, voice: getVoiceId("vi") });
      }
    }
    if (tasks.length === 0) return;

    const controller = new AbortController();
    state.tts.preloadAbort = controller;
    state.tts.isPreloading = true;
    el.btnPreloadChapter.classList.remove("done");
    el.btnPreloadChapter.classList.add("loading");

    let completed = 0;
    const total = tasks.length;
    el.btnPreloadChapter.textContent = `⏳ 0/${total}`;

    let idx = 0;
    const concurrency = 4;
    const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
      while (!controller.signal.aborted) {
        const myIdx = idx++;
        if (myIdx >= total) break;
        const item = tasks[myIdx];
        try {
          await fetchAudioBlobUrl(item.text, item.voice, controller.signal);
        } catch (err) {
          if (err && err.name === "AbortError") return;
        }
        completed++;
        if (!controller.signal.aborted) {
          el.btnPreloadChapter.textContent = `⏳ ${completed}/${total}`;
        }
      }
    });

    await Promise.all(workers);

    if (!controller.signal.aborted) {
      state.tts.isPreloading = false;
      state.tts.preloadAbort = null;
      el.btnPreloadChapter.classList.remove("loading");
      el.btnPreloadChapter.classList.add("done");
      el.btnPreloadChapter.textContent = `✓ Đã tải (${total})`;
      showToast("Đã tải xong toàn bộ giọng đọc của chương này!");
    }
  }

  function clearTtsHighlights() {
    el.chapterContent
      .querySelectorAll(".para-pair.tts-active")
      .forEach((node) => {
        node.classList.remove("tts-active", "tts-speaking-en", "tts-speaking-vi");
      });
    el.chapterContent
      .querySelectorAll(".para-tts-btn.speaking")
      .forEach((btn) => btn.classList.remove("speaking"));
  }

  function highlightTtsParagraph(index, lang) {
    clearTtsHighlights();
    const pair = el.chapterContent.querySelector(`.para-pair[data-para-index="${index}"]`);
    if (!pair) return;

    pair.classList.add("tts-active", lang === "vi" ? "tts-speaking-vi" : "tts-speaking-en");
    if (lang === "vi" && state.settings.mode === "tap-to-reveal") {
      pair.classList.add("revealed");
    }

    const activeBtn = pair.querySelector(`.para-tts-btn[data-lang="${lang}"]`);
    if (activeBtn) activeBtn.classList.add("speaking");

    pair.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function updateTtsIdleStatus() {
    if (state.tts.isPlaying) return;
    const total = state.currentChapterData?.paragraphs?.length || 0;
    el.ttsStatusText.textContent = total > 0
      ? `Edge Neural TTS · ${total} đoạn`
      : "Không có đoạn văn";
    el.ttsPlayIcon.textContent = "▶";
  }

  function stopTts() {
    state.tts.token++;
    abortPendingFetches();
    state.tts.isPlaying = false;
    state.tts.isPaused = false;
    state.tts.currentIndex = -1;
    resetAudioElement();
    clearTtsHighlights();
    updateTtsIdleStatus();
  }

  function startTtsFromParagraph(index, explicitLang = null) {
    if (!state.tts.available) {
      showToast("Hãy mở web bằng start_web.bat để dùng giọng đọc Edge Neural TTS.");
      return;
    }
    const paragraphs = state.currentChapterData?.paragraphs || [];
    if (index < 0 || index >= paragraphs.length) {
      stopTts();
      return;
    }

    if (explicitLang === "en" && state.tts.settings.mode === "vi") {
      state.tts.settings.mode = "en";
      applyTtsSettingsUI();
      saveTtsSettings();
    } else if (explicitLang === "vi" && state.tts.settings.mode === "en") {
      state.tts.settings.mode = "vi";
      applyTtsSettingsUI();
      saveTtsSettings();
    }

    const lang = explicitLang || (state.tts.settings.mode === "vi" ? "vi" : "en");
    playTtsStep(index, lang);
  }

  async function advanceToNextChapterAndPlay() {
    const currentIdx = state.allChapters.findIndex((c) => c.chapter_id === state.currentChapterId);
    if (currentIdx < 0) {
      stopTts();
      return;
    }

    const needVi = state.tts.settings.mode === "vi";
    let nextChapter = null;
    for (let i = currentIdx + 1; i < state.allChapters.length; i++) {
      const candidate = state.allChapters[i];
      if ((candidate.paragraph_count || 0) <= 0) continue;
      if (needVi && !candidate.translated) continue;
      nextChapter = candidate;
      break;
    }

    if (!nextChapter) {
      stopTts();
      showToast("Đã đọc hết toàn bộ cuốn sách!");
      return;
    }

    const nextLang = state.tts.settings.mode === "vi" ? "vi" : "en";
    showToast(`Chuyển sang: ${nextChapter.title_vi || nextChapter.title_en}`);
    await openChapter(nextChapter.chapter_id, null);
    playTtsStep(0, nextLang);
  }

  async function playTtsStep(index, lang) {
    const paragraphs = state.currentChapterData?.paragraphs || [];
    if (index < 0) {
      stopTts();
      return;
    }
    if (index >= paragraphs.length) {
      advanceToNextChapterAndPlay();
      return;
    }

    const para = paragraphs[index];
    const text = lang === "vi" ? para.vi : para.en;
    if (!text) {
      const next = getNextStep(index, lang);
      if (next) playTtsStep(next.index, next.lang);
      else stopTts();
      return;
    }

    // Cancel any previous playback or in-flight fetch IMMEDIATELY
    const myToken = ++state.tts.token;
    abortPendingFetches();
    resetAudioElement();

    state.tts.isPlaying = true;
    state.tts.isPaused = false;
    state.tts.currentIndex = index;
    state.tts.currentLang = lang;

    highlightTtsParagraph(index, lang);
    const voiceId = getVoiceId(lang);
    const isCached = state.tts.blobCache.has(`${voiceId}|${text}`);
    el.ttsPlayIcon.textContent = "⏸";
    el.ttsStatusText.textContent =
      `Đang đọc: đoạn ${index + 1}/${paragraphs.length} (${lang.toUpperCase()})`;

    // Only show loading indicator if fetch takes >180ms (avoids flicker on local SSD cache!)
    let loadingIndicatorTimer = null;
    if (!isCached) {
      loadingIndicatorTimer = setTimeout(() => {
        if (state.tts.token === myToken && state.tts.isPlaying) {
          el.ttsPlayIcon.textContent = "⏳";
          el.ttsStatusText.textContent =
            `Đang tải giọng: đoạn ${index + 1}/${paragraphs.length} (${lang.toUpperCase()})...`;
        }
      }, 180);
    }

    if (state.currentChapterId && para.id) {
      saveProgress(state.currentChapterId, para.id);
    }

    const controller = new AbortController();
    state.tts.activeAbort = controller;

    try {
      const blobUrl = await fetchAudioBlobUrl(text, voiceId, controller.signal, {
        chapterId: state.currentChapterId,
        paraId: para.id,
        lang,
      });
      if (loadingIndicatorTimer) clearTimeout(loadingIndicatorTimer);
      if (state.tts.token !== myToken || !state.tts.isPlaying) return;

      const audio = state.tts.audio;
      audio.src = blobUrl;
      audio.playbackRate = Number(state.tts.settings.rate) || 1;
      audio.onloadedmetadata = updateSeekUI;
      audio.ontimeupdate = updateSeekUI;

      audio.onended = () => {
        if (state.tts.token !== myToken || !state.tts.isPlaying) return;
        const next = getNextStep(index, lang);
        if (next) playTtsStep(next.index, next.lang);
        else advanceToNextChapterAndPlay();
      };

      audio.onerror = () => {
        if (state.tts.token !== myToken || !state.tts.isPlaying) return;
        showToast("Lỗi phát âm thanh, chuyển sang đoạn tiếp theo.");
        const next = getNextStep(index, lang);
        if (next) playTtsStep(next.index, next.lang);
        else advanceToNextChapterAndPlay();
      };

      await audio.play();
      if (state.tts.token !== myToken) return;

      el.ttsPlayIcon.textContent = "⏸";
      el.ttsStatusText.textContent =
        `Đang đọc: đoạn ${index + 1}/${paragraphs.length} (${lang.toUpperCase()})`;

      // Prefetch next 2 steps in background for instant transitions
      prefetchUpcoming(getNextStep(index, lang));
    } catch (err) {
      if (loadingIndicatorTimer) clearTimeout(loadingIndicatorTimer);
      if (err && err.name === "AbortError") return;
      if (state.tts.token !== myToken) return;
      console.error("[Edge TTS Error]", err);
      if (err && err.message === "STATIC_AUDIO_NOT_FOUND") {
        showToast("Chương/giọng này chưa có file MP3 sẵn.");
      } else {
        showToast("Không thể tạo giọng đọc (kiểm tra kết nối mạng).");
      }
      stopTts();
    }
  }

  function toggleTtsPlayPause() {
    if (!state.tts.available) return;

    if (state.tts.isPlaying && !state.tts.isPaused) {
      state.tts.audio.pause();
      state.tts.isPaused = true;
      el.ttsPlayIcon.textContent = "▶";
      const total = state.currentChapterData?.paragraphs?.length || 0;
      el.ttsStatusText.textContent =
        `Tạm dừng: đoạn ${state.tts.currentIndex + 1}/${total} (${state.tts.currentLang.toUpperCase()})`;
      return;
    }

    if (state.tts.isPlaying && state.tts.isPaused) {
      state.tts.audio.play().catch(() => {});
      state.tts.isPaused = false;
      el.ttsPlayIcon.textContent = "⏸";
      const total = state.currentChapterData?.paragraphs?.length || 0;
      el.ttsStatusText.textContent =
        `Đang đọc: đoạn ${state.tts.currentIndex + 1}/${total} (${state.tts.currentLang.toUpperCase()})`;
      return;
    }

    const paragraphs = state.currentChapterData?.paragraphs || [];
    if (paragraphs.length === 0) return;

    let startIdx = 0;
    const saved = loadProgress();
    const savedParaId = saved.paragraphs && state.currentChapterId
      ? saved.paragraphs[state.currentChapterId]
      : null;
    if (savedParaId) {
      const found = paragraphs.findIndex((p) => p.id === savedParaId);
      if (found >= 0) startIdx = found;
    }

    // If reading in Vietnamese-only mode, default playback to VI cleanly
    const defaultLang = state.settings.mode === "vi-only"
      ? "vi"
      : (state.tts.settings.mode === "vi" ? "vi" : "en");
    startTtsFromParagraph(startIdx, state.settings.mode === "vi-only" ? "vi" : null);
  }

  function stepTtsParagraph(delta) {
    const paragraphs = state.currentChapterData?.paragraphs || [];
    if (paragraphs.length === 0) return;
    const baseIdx = state.tts.currentIndex >= 0 ? state.tts.currentIndex : 0;
    const nextIdx = Math.min(paragraphs.length - 1, Math.max(0, baseIdx + delta));
    const lang = state.tts.settings.mode === "vi" ? "vi" : "en";
    playTtsStep(nextIdx, lang);
  }

  /* ========================================================================
     Event Wiring
     ======================================================================== */
  function bindEvents() {
    el.btnOpenDrawer.addEventListener("click", openDrawer);
    el.btnCloseDrawer.addEventListener("click", closeDrawer);
    el.drawerBackdrop.addEventListener("click", closeDrawer);
    el.btnDrawerGallery.addEventListener("click", openGallery);

    el.tocFilterInput.addEventListener("input", (e) => {
      state.tocFilterText = e.target.value;
      renderTocList();
    });

    document.querySelectorAll(".filter-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".filter-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        state.tocFilterMode = tab.dataset.filter;
        renderTocList();
      });
    });

    // Mode Switcher
    el.modeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.settings.mode = btn.dataset.mode;
        applySettings();
        saveSettings();
      });
    });

    // Tap-to-reveal bulk buttons
    el.btnRevealAll.addEventListener("click", () => {
      el.chapterContent.querySelectorAll(".para-pair").forEach((p) => p.classList.add("revealed"));
    });
    el.btnHideAll.addEventListener("click", () => {
      el.chapterContent.querySelectorAll(".para-pair").forEach((p) => p.classList.remove("revealed"));
    });

    // Settings Panel
    el.btnToggleSettings.addEventListener("click", (e) => {
      e.stopPropagation();
      el.settingsPanel.classList.toggle("hidden");
    });
    document.addEventListener("click", (e) => {
      if (!el.settingsPanel.contains(e.target) && e.target !== el.btnToggleSettings) {
        el.settingsPanel.classList.add("hidden");
      }
    });

    el.themeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.settings.theme = btn.dataset.theme;
        applySettings();
        saveSettings();
      });
    });

    el.fontBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.settings.font = btn.dataset.font;
        applySettings();
        saveSettings();
      });
    });

    el.fontSizeSlider.addEventListener("input", (e) => {
      state.settings.fontSize = Number(e.target.value);
      applySettings();
      saveSettings();
    });

    el.lineHeightSlider.addEventListener("input", (e) => {
      state.settings.lineHeight = Number(e.target.value);
      applySettings();
      saveSettings();
    });

    // Search Bar
    el.btnToggleSearch.addEventListener("click", () => {
      el.searchBar.classList.toggle("hidden");
      if (!el.searchBar.classList.contains("hidden")) {
        el.chapterSearchInput.focus();
      } else {
        clearSearch();
      }
    });

    el.btnSearchClose.addEventListener("click", () => {
      el.searchBar.classList.add("hidden");
      clearSearch();
    });

    el.chapterSearchInput.addEventListener("input", (e) => {
      runChapterSearch(e.target.value);
    });

    el.chapterSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        jumpToSearchMatch(state.searchIndex + (e.shiftKey ? -1 : 1));
      } else if (e.key === "Escape") {
        el.searchBar.classList.add("hidden");
        clearSearch();
      }
    });

    el.btnSearchNext.addEventListener("click", () => jumpToSearchMatch(state.searchIndex + 1));
    el.btnSearchPrev.addEventListener("click", () => jumpToSearchMatch(state.searchIndex - 1));

    // Gallery & Lightbox
    el.btnOpenGallery.addEventListener("click", openGallery);
    el.btnCloseGallery.addEventListener("click", closeGallery);
    el.galleryBackdrop.addEventListener("click", closeGallery);
    el.btnCloseLightbox.addEventListener("click", closeLightbox);
    el.lightbox.addEventListener("click", (e) => {
      if (e.target === el.lightbox) closeLightbox();
    });

    // Edge TTS Player Controls
    el.btnTtsPlayPause.addEventListener("click", toggleTtsPlayPause);
    el.btnTtsStop.addEventListener("click", stopTts);
    el.btnTtsPrev.addEventListener("click", () => stepTtsParagraph(-1));
    el.btnTtsNext.addEventListener("click", () => stepTtsParagraph(1));
    el.btnTtsRewind.addEventListener("click", () => seekTtsBy(-5));
    el.btnTtsForward.addEventListener("click", () => seekTtsBy(5));
    el.ttsSeekBar.addEventListener("input", (e) => {
      const audio = state.tts.audio;
      if (state.tts.isPlaying && Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = Number(e.target.value);
        updateSeekUI();
      }
    });

    el.ttsModeBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tts.settings.mode = btn.dataset.ttsMode;
        applyTtsSettingsUI();
        saveTtsSettings();
        // Immediately switch playback language at current paragraph (or start if idle? only if active/paused)
        if (state.tts.isPlaying && state.tts.currentIndex >= 0) {
          const lang = state.tts.settings.mode === "vi" ? "vi" : "en";
          playTtsStep(state.tts.currentIndex, lang);
        }
      });
    });

    el.ttsSpeedBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tts.settings.rate = Number(btn.dataset.rate);
        applyTtsSettingsUI();
        saveTtsSettings();
      });
    });

    el.btnPreloadChapter.addEventListener("click", togglePreloadChapter);

    el.btnToggleVoices.addEventListener("click", () => {
      const hidden = el.ttsVoicesDrawer.classList.toggle("hidden");
      el.btnToggleVoices.classList.toggle("active", !hidden);
    });

    el.voiceSelectEn.addEventListener("change", (e) => {
      state.tts.settings.voiceEn = e.target.value;
      saveTtsSettings();
      // Immediately replay current paragraph in EN with the newly chosen voice
      if (state.tts.isPlaying && state.tts.currentIndex >= 0) {
        playTtsStep(state.tts.currentIndex, "en");
      }
    });

    el.voiceSelectVi.addEventListener("change", (e) => {
      state.tts.settings.voiceVi = e.target.value;
      saveTtsSettings();
      // Immediately replay current paragraph in VI with the newly chosen voice
      if (state.tts.isPlaying && state.tts.currentIndex >= 0) {
        playTtsStep(state.tts.currentIndex, "vi");
      }
    });

    window.addEventListener("beforeunload", stopTts);
    window.addEventListener("pagehide", stopTts);

    // Scroll & Keyboard Shortcuts
    el.btnScrollTop.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
    window.addEventListener("scroll", updateReadingProgressBar, { passive: true });

    document.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "/") {
        e.preventDefault();
        el.searchBar.classList.remove("hidden");
        el.chapterSearchInput.focus();
      } else if (e.key === "Escape") {
        closeLightbox();
        closeGallery();
        closeDrawer();
        el.settingsPanel.classList.add("hidden");
      } else if (e.key.toLowerCase() === "m") {
        if (el.tocDrawer.classList.contains("open")) closeDrawer();
        else openDrawer();
      }
    });
  }

  // Boot
  loadSettings();
  initEdgeTts();
  initGallery();
  bindEvents();
  initData();
})();
