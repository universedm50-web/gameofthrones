(() => {
  "use strict";

  const STORAGE_KEYS = {
    SETTINGS: "got_reader_settings_v1",
    PROGRESS: "got_reader_progress_v1",
  };

  const DEFAULT_SETTINGS = {
    mode: "interleaved", // interleaved | side-by-side | tap-to-reveal | vi-only
    theme: "sepia",      // light | sepia | dark
    font: "Lora",        // Lora | Merriweather | Georgia
    fontSize: 18,
    lineHeight: 1.75,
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
      for (const p of paragraphs) {
        const pair = document.createElement("div");
        pair.className = "para-pair";
        pair.id = p.id;
        pair.dataset.paraId = p.id;

        const pEn = document.createElement("p");
        pEn.className = "para-en";
        pEn.innerHTML = renderMarkdownItalics(p.en);
        pair.appendChild(pEn);

        if (isTranslated && p.vi) {
          pair.classList.add("has-vi");
          const pVi = document.createElement("p");
          pVi.className = "para-vi";
          pVi.innerHTML = renderMarkdownItalics(p.vi);
          pair.appendChild(pVi);

          pair.addEventListener("click", () => {
            if (state.settings.mode === "tap-to-reveal") {
              pair.classList.toggle("revealed");
            }
          });
        }

        frag.appendChild(pair);
      }
    }

    el.chapterContent.innerHTML = "";
    el.chapterContent.appendChild(frag);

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
  initGallery();
  bindEvents();
  initData();
})();
