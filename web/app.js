(() => {
  "use strict";

  const KEYS = { SET: "got_reader_settings_v1", PROG: "got_reader_progress_v1" };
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
    staticViLink: $("btnStaticViLink"),
    tapActions: $("tapRevealActions"), content: $("chapterContent"),
    btnPrevCh: $("btnPrevChapter"), btnNextCh: $("btnNextChapter"),
    galleryModal: $("galleryModal"), galleryMain: $("galleryMainGrid"), galleryCrests: $("galleryCrestGrid"),
    lightbox: $("lightbox"), lightboxImg: $("lightboxImg"), lightboxCap: $("lightboxCaption"),
  };

  const state = {
    set: { ...DEF_SET },
    chapters: [],
    cache: new Map(),
    chId: null,
    tocText: "",
    matches: [],
    matchIdx: -1,
    observer: null,
    saveTimer: 0,
    scrollRaf: 0,
  };

  const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const md = (s) => esc(s).replace(/\*([^*]+)\*/g, "<em>$1</em>");
  const readStore = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || "{}") }; } catch { return { ...d }; } };
  const writeStore = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const fetchJson = async (url) => { try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch { return null; } };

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

  async function loadChapter(chId) {
    if (state.cache.has(chId)) return state.cache.get(chId);
    const data = await fetchJson(`../data/bilingual/${chId}.json`);
    if (!data) return null;
    if (state.cache.size >= 15) state.cache.delete(state.cache.keys().next().value);
    state.cache.set(chId, data);
    return data;
  }

  async function initData() {
    const toc = await fetchJson("../data/bilingual/toc.json");
    state.chapters = toc?.chapters || [];
    el.tocProgress.textContent = `Trọn bộ ${state.chapters.length} mục song ngữ`;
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
      if (q && !`${c.chapter_id} ${c.title_en} ${c.title_vi || ""}`.toLowerCase().includes(q)) continue;
      (groups[c.section_type] || groups.chapter)[1].push(c);
    }

    const html = [];
    for (const [label, items] of Object.values(groups)) {
      if (!items.length) continue;
      html.push(`<div class="toc-group-label">${label}</div>`);
      for (const c of items) {
        const num = c.chapter_id.slice(8);
        html.push(
          `<button class="toc-item${c.chapter_id === state.chId ? " active" : ""}" data-ch="${c.chapter_id}">` +
          `<div class="toc-item-main"><span class="toc-item-title">${esc(`${num}. ${c.title_vi || c.title_en}`)}</span>` +
          `<span class="toc-item-sub">${esc(`${c.title_en} · ${c.paragraph_count} đoạn`)}</span></div>` +
          `<span class="toc-badge">Song ngữ</span></button>`
        );
      }
    }
    el.tocList.innerHTML = html.length ? html.join("") : '<div class="loading-state">Không tìm thấy chương phù hợp.</div>';
  }

  async function openChapter(chId, scrollPid = null) {
    state.chId = chId;
    clearSearch();
    el.content.innerHTML = '<div class="loading-state">Đang tải chương...</div>';

    const data = await loadChapter(chId);
    if (!data) { el.content.innerHTML = `<div class="loading-state">Không tải được ${esc(chId)}.</div>`; return; }

    saveProgress(chId, scrollPid);
    const num = chId.slice(8);
    const secMap = { front_matter: "Front Matter", chapter: "Chương truyện", appendix: "Phụ lục" };
    el.metaBadge.textContent = `${secMap[data.section_type] || "Mục"} · #${num}`;
    el.titleEn.textContent = data.title_en;
    el.titleVi.textContent = data.title_vi || "";
    el.toolbarChapter.textContent = `#${num} ${data.title_vi || data.title_en} (${data.title_en})`;
    if (el.staticViLink) el.staticViLink.href = `vi/${chId}.html`;
    document.title = `${data.title_vi || data.title_en} — A Game of Thrones`;

    const paras = data.paragraphs || [];
    el.content.innerHTML = paras.length
      ? paras.map((p) =>
          `<div class="para-pair${p.vi ? " has-vi" : ""}" id="${p.id}" data-pid="${p.id}">` +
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

  function initGallery() {
    el.galleryMain.innerHTML = GALLERY_MAIN.map(([s, t]) =>
      `<div class="gallery-card" data-src="${s}" data-cap="${esc(t)}"><img src="${s}" alt="${esc(t)}" loading="lazy" decoding="async" /><div class="gallery-card-caption">${esc(t)}</div></div>`
    ).join("");
    el.galleryCrests.innerHTML = GALLERY_CRESTS.map(([f, t]) =>
      `<div class="crest-card" data-src="assets/images/${f}" data-cap="${esc(t)}"><img src="assets/images/${f}" alt="${esc(t)}" loading="lazy" decoding="async" /><span>${esc(t)}</span></div>`
    ).join("");
  }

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

    el.content.onclick = (e) => {
      if (state.set.mode !== "tap-to-reveal") return;
      const pair = e.target.closest(".para-pair");
      if (pair) pair.classList.toggle("revealed");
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

    window.addEventListener("scroll", scheduleProgressBar, { passive: true });
    document.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT") return;
      if (e.key === "/") { e.preventDefault(); el.searchBar.classList.remove("hidden"); el.searchInput.focus(); }
      else if (e.key === "Escape") { closeLightbox(); toggleGallery(false); toggleDrawer(false); el.settingsPanel.classList.add("hidden"); }
      else if (e.key.toLowerCase() === "m") toggleDrawer(!el.tocDrawer.classList.contains("open"));
    });
  }

  state.set = readStore(KEYS.SET, DEF_SET);
  applySettings();
  initGallery();
  bindEvents();
  initData();
})();
