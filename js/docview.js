/**
 * DocView — отображение JSON-документа блоками оформления (страницами).
 *
 * Страница — 794×1123 px (A4 при 96 dpi) с полями 48 px. Контентная
 * область — 698×1027 px. Текст и таблицы укладываются в страницы:
 * - текстовые блоки переносятся целиком, длинные — режутся по строкам;
 * - таблица сначала масштабируется по ширине контентной области,
 *   затем режется по строкам, шапка повторяется на каждой странице,
 *   масштаб считается один раз на всю таблицу.
 *
 * Текст блока редактируется по клику: Enter переносит строку,
 * Ctrl+Enter сохраняет (обрабатывается в app.js).
 */
const DocView = (() => {
    const PAGE = MarkdownDoc.PAGE;
    const CONTENT_W = PAGE.width - PAGE.padding * 2;
    const CONTENT_H = PAGE.height - PAGE.padding * 2;

    // Ширина страницы в просмотре подстраивается под doc-container:
    // page = container − левый gutter − правый gutter (46 px из style.css).
    const GUTTER_W = 46;
    let pageW = PAGE.width;
    let pageH = PAGE.height;
    let pagePad = PAGE.padding;
    let contentW = CONTENT_W;
    let contentH = CONTENT_H;
    // Масштаб «вписать лист A4 в контейнер»: лист уменьшается целиком,
    // вёрстка и разбиение на страницы не зависят от размера экрана.
    let fitScale = 1;

    // Вёрстка была рассчитана на A4 при 96 dpi (794×1123).
    // Для холста 300 dpi увеличиваем шрифты/отступы в той же пропорции.
    const DOC_SCALE = PAGE.width / 794;
    const BLOCK_GAP = Math.round(12 * DOC_SCALE);
    // Высота куска при разрезании страницы: зависит от текущей высоты
    // контентной области (она меняется вместе с шириной страницы).
    const splitH = () => contentH - BLOCK_GAP;
    const LIST_INDENT = Math.round(18 * DOC_SCALE);

    // Заголовки этих уровней не оставляем внизу страницы без текста.
    const KEEP_HEADING_MAX = 3;
    // Минимум текста под заголовком — три строки абзаца (без нижнего отступа).
    const KEEP_TEXT_MIN = Math.round(3 * 14 * 1.55 * DOC_SCALE);

    const TABLE_BASE_FONT = Math.round(14 * DOC_SCALE);
    const TABLE_BASE_PAD = Math.round(6 * DOC_SCALE);
    const TABLE_MIN_FONT = Math.round(7 * DOC_SCALE);
    const TABLE_MAX_FONT = Math.round(20 * DOC_SCALE);

    const ZOOM_MIN = 0.2;
    const ZOOM_MAX = 5;

    let containerEl = null;
    let onChange = null;
    let doc = null;
    let baseDir = '';
    let dirty = false;
    let readOnly = false;
    let previewMode = false;
    let savedDoc = null;
    let savedReadOnly = false;
    let pages = [];
    let page = null;
    let measurer = null;
    let dirtyBlocks = new Set();
    const loadedImages = new Set();
    let zoom = 1;
    let pinch = null;
    const expandedCuts = new Set();
    let tocEntries = [];
    const headingIds = new Map();
    // ids заголовков внутри текстовых блоков: block → [id|null, ...]
    let richHeadingIds = new WeakMap();

    function init(container, callback) {
        containerEl = container;
        onChange = callback || null;

        if (!containerEl || containerEl.dataset.docZoomBound) return;
        containerEl.dataset.docZoomBound = '1';

        // Ctrl + колесо над документом — масштаб
        containerEl.addEventListener('wheel', event => {
            if (!event.ctrlKey || !event.deltaY || !doc) return;
            event.preventDefault();

            const rect = containerEl.getBoundingClientRect();
            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            const before = zoom;
            const after = setZoom(before * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
            const ratio = after / before;

            if (ratio !== 1) {
                containerEl.scrollLeft = (containerEl.scrollLeft + x) * ratio - x;
                containerEl.scrollTop = (containerEl.scrollTop + y) * ratio - y;
            }
        }, { passive: false });

        bindPinch(containerEl);

        // Ширина страницы зависит от ширины контейнера — пересобираем при resize
        let resizeTimer = null;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => {
                if (!doc) return;
                if (computeFitScale() !== fitScale) render();
            }, 150);
        });
    }

    function touchDistance(a, b) {
        return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    }

    function bindPinch(el) {
        el.addEventListener('touchstart', event => {
            if (event.touches.length !== 2 || !doc) {
                pinch = null;
                return;
            }
            pinch = {
                distance: touchDistance(event.touches[0], event.touches[1]),
                zoom,
                changed: false
            };
        }, { passive: true });

        el.addEventListener('touchmove', event => {
            if (!pinch || event.touches.length !== 2) return;

            const distance = touchDistance(event.touches[0], event.touches[1]);
            if (!pinch.distance || !distance) return;

            event.preventDefault();
            const before = zoom;
            const applied = setZoom(pinch.zoom * distance / pinch.distance);
            if (applied === before) return;
            pinch.changed = true;

            const rect = el.getBoundingClientRect();
            const midX = (event.touches[0].clientX + event.touches[1].clientX) / 2 - rect.left;
            const midY = (event.touches[0].clientY + event.touches[1].clientY) / 2 - rect.top;
            const ratio = applied / before;
            el.scrollLeft = (el.scrollLeft + midX) * ratio - midX;
            el.scrollTop = (el.scrollTop + midY) * ratio - midY;
        }, { passive: false });

        const finish = () => { pinch = null; };
        el.addEventListener('touchend', finish);
        el.addEventListener('touchcancel', finish);

        el.addEventListener('gesturestart', event => event.preventDefault(), { passive: false });
        el.addEventListener('gesturechange', event => event.preventDefault(), { passive: false });
    }

    function clampZoom(value) {
        return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
    }

    function applyZoom() {
        const z = effectiveZoom();
        for (const item of pages) {
            if (item.el) item.el.style.zoom = z === 1 ? '' : String(z);
        }
        if (containerEl) {
            containerEl.querySelectorAll('.doc-gutter').forEach(el => {
                el.style.zoom = z === 1 ? '' : String(z);
            });
        }
    }

    function effectiveZoom() {
        return zoom * fitScale;
    }

    function getZoom() {
        return zoom;
    }

    function setZoom(value) {
        const next = clampZoom(Number(value) || 1);
        if (next === zoom) return zoom;

        zoom = next;
        applyZoom();
        return zoom;
    }

    /**
     * Стабильные id блоков. Нужны для версий: блоки сопоставляются по id,
     * index остаётся только порядком отображения.
     */
    function ensureBlockIds(blocks) {
        const list = Array.isArray(blocks) ? blocks : [];
        const used = new Set();

        for (const block of list) {
            if (!block || typeof block !== 'object') continue;

            if (!block.id || used.has(String(block.id))) {
                block.id = 'b-' + Date.now().toString(36) + '-' +
                    Math.random().toString(36).slice(2, 7);
            }
            used.add(String(block.id));
        }

        return list;
    }

    function normalize(next) {
        const value = next && typeof next === 'object' ? next : MarkdownDoc.emptyDocument();
        if (!Array.isArray(value.blocks)) value.blocks = [];
        ensureBlockIds(value.blocks);

        // Артефакты из старых .md-файлов не должны попадать в код/модель
        value.blocks.forEach(block => {
            if (!block || typeof block !== 'object') return;
            if (typeof block.text === 'string') {
                block.text = block.type === 'code'
                    ? MarkdownDoc.cleanCode(block.text)
                    : MarkdownDoc.clean(block.text);
            }
            if (typeof block.title === 'string') block.title = MarkdownDoc.clean(block.title);
            if (typeof block.alt === 'string') block.alt = MarkdownDoc.clean(block.alt);
            if (Array.isArray(block.items)) {
                block.items.forEach(item => {
                    if (item && typeof item.text === 'string') {
                        item.text = MarkdownDoc.clean(item.text);
                    }
                });
            }
            if (Array.isArray(block.rows)) {
                block.rows = block.rows.map(row => (Array.isArray(row) ? row.map(cell =>
                    typeof cell === 'string' ? MarkdownDoc.clean(cell) : cell) : row));
            }
        });
        const savedPage = value.page && typeof value.page === 'object' ? value.page : {};
        value.page = Object.assign({}, PAGE, savedPage, {
            width: PAGE.width,
            height: PAGE.height,
            padding: PAGE.padding
        });
        if (MarkdownDoc.DOC_TYPES.indexOf(value.type) === -1) value.type = 'markdown';
        value.doc = true;
        value.version = value.version || 1;

        // Дети cut в JSON хранятся индексами (1-based) — связываем со ссылками
        const blocks = value.blocks;
        for (const block of blocks) {
            if (!block || block.type !== 'cut' || !Array.isArray(block.children)) continue;

            block.children = block.children
                .map(child => {
                    if (child && typeof child === 'object') return child;
                    const index = Number(child);
                    return Number.isInteger(index) && index >= 1 && index <= blocks.length
                        ? blocks[index - 1]
                        : null;
                })
                .filter(Boolean);
        }

        return value;
    }

    /**
     * Документ для JSON-сохранения: дети cut заменяются индексами,
     * иначе JSON.stringify размножит блоки копиями и вложенность потеряется.
     */
    function serializeDocument() {
        if (!doc) return null;
        ensureBlockIds(doc.blocks);

        const blocks = doc.blocks.map(block => {
            if (!block || typeof block !== 'object') return block;

            const copy = Object.assign({}, block);
            if (typeof copy.text === 'string') {
                copy.text = block.type === 'code'
                    ? MarkdownDoc.cleanCode(copy.text)
                    : MarkdownDoc.clean(copy.text);
            }
            if (typeof copy.title === 'string') copy.title = MarkdownDoc.clean(copy.title);
            if (typeof copy.alt === 'string') copy.alt = MarkdownDoc.clean(copy.alt);
            if (Array.isArray(copy.items)) {
                copy.items = copy.items.map(item => {
                    if (!item || typeof item !== 'object') return item;
                    return Object.assign({}, item, {
                        text: typeof item.text === 'string'
                            ? MarkdownDoc.clean(item.text)
                            : item.text
                    });
                });
            }
            if (Array.isArray(copy.rows)) {
                copy.rows = copy.rows.map(row => (Array.isArray(row) ? row.map(cell =>
                    typeof cell === 'string' ? MarkdownDoc.clean(cell) : cell) : row));
            }

            if (block.type === 'cut' && Array.isArray(block.children)) {
                copy.children = block.children
                    .map(child => {
                        const index = doc.blocks.indexOf(child);
                        return index === -1 ? null : index + 1;
                    })
                    .filter(value => value != null);
            }
            return copy;
        });

        return Object.assign({}, doc, { blocks });
    }

    function setDocument(next, options) {
        previewMode = false;
        savedDoc = null;
        readOnly = false;
        zoom = 1;
        pinch = null;
        doc = normalize(next);
        baseDir = (options && options.base) || '';
        dirty = false;
        dirtyBlocks.clear();
        expandedCuts.clear();
        render();
        notify();
    }

    /**
     * Заменить блоки без сброса имени/базы документа (переход к версии).
     * Дети cut приходят индексами — normalize свяжет их обратно.
     */
    function replaceBlocks(nextBlocks) {
        if (!doc) return;
        doc.blocks = Array.isArray(nextBlocks) ? nextBlocks : [];
        normalize(doc);
        dirty = false;
        dirtyBlocks.clear();
        expandedCuts.clear();
        render();
        notify();
    }

    /** Показать документ только для чтения, не меняя текущий. */
    function showPreview(next) {
        if (!previewMode) {
            savedDoc = doc;
            savedReadOnly = readOnly;
        }
        previewMode = true;
        readOnly = true;
        doc = normalize(next);
        render();
    }

    /**
     * Зафиксировать текущий предпросмотр как документ: после hidePreview()
     * откроется именно он, уже редактируемый.
     */
    function commitPreview() {
        if (!previewMode) return false;
        savedDoc = doc;
        savedReadOnly = false;
        return true;
    }

    /** Вернуть документ, который был до предпросмотра. */
    function hidePreview() {
        if (!previewMode) return;
        previewMode = false;
        readOnly = savedReadOnly;
        doc = savedDoc;
        savedDoc = null;
        render();
    }

    function isPreview() {
        return previewMode;
    }

    function getDocument() {
        return doc;
    }

    function hasDocument() {
        return !!doc;
    }

    function getBaseDir() {
        return baseDir;
    }

    function hasChanges() {
        return dirty;
    }

    function markSaved() {
        dirty = false;
        dirtyBlocks.clear();
        notify();
    }

    function setDirty(value) {
        dirty = !!value;
        if (!dirty) dirtyBlocks.clear();
        notify();
    }

    /** Индексы изменённых блоков (0-based). */
    function getDirtyBlocks() {
        return Array.from(dirtyBlocks);
    }

    function clear() {
        doc = null;
        baseDir = '';
        previewMode = false;
        savedDoc = null;
        readOnly = false;
        zoom = 1;
        pinch = null;
        dirty = false;
        dirtyBlocks.clear();
        expandedCuts.clear();
        render();
        notify();
    }

    function notify() {
        if (onChange) onChange(dirty ? 1 : 0);
    }

    function touch(index) {
        dirty = true;
        if (index != null) dirtyBlocks.add(index);
        notify();
    }

    // ---------- страницы ----------

    function newPage() {
        const el = document.createElement('div');
        el.className = 'doc-page';
        // Размеры дублируем инлайном: вёрстка страниц не должна зависеть
        // от внешнего CSS (в тестах таблица стилей может быть не подключена).
        el.style.width = pageW + 'px';
        el.style.height = pageH + 'px';
        el.style.padding = pagePad + 'px';
        el.style.boxSizing = 'border-box';
        if (effectiveZoom() !== 1) el.style.zoom = String(effectiveZoom());

        const content = document.createElement('div');
        content.className = 'doc-page-content';
        content.style.width = contentW + 'px';
        content.style.minHeight = contentH + 'px';
        el.appendChild(content);
        containerEl.appendChild(el);

        const created = { el, content, used: 0 };
        pages.push(created);
        page = created;
        return created;
    }

    function computeFitScale() {
        if (!containerEl) return 1;

        const style = getComputedStyle(containerEl);
        const padding = (parseFloat(style.paddingLeft) || 0) +
            (parseFloat(style.paddingRight) || 0);
        const available = containerEl.clientWidth - padding;

        // Скрытый/отсоединённый контейнер (тесты, режим таблицы) — A4 по умолчанию
        if (available <= 0) return 1;

        // Страница — лист A4 794×1123 плюс два gutter'а по 46 px.
        // Лист не растягиваем: если места больше, масштаб остаётся 1.
        return Math.min(1, available / (PAGE.width + GUTTER_W * 2));
    }

    function getPageWidth() {
        return Math.round(pageW * effectiveZoom());
    }

    function getContentWidth() {
        return Math.round(contentW * effectiveZoom());
    }

    function remaining() {
        return contentH - (page ? page.used : 0);
    }

    function measuredHeight(el) {
        if (!measurer) return 0;
        measurer.appendChild(el);
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const height = Math.ceil(rect.height +
            (parseFloat(style.marginTop) || 0) +
            (parseFloat(style.marginBottom) || 0));
        measurer.removeChild(el);
        return height;
    }

    function place(el, height) {
        if (!page) newPage();
        if (page.used > 0 && height > remaining() + 0.5) newPage();
        page.content.appendChild(el);
        page.used += height;
    }

    function imgSource(src) {
        const value = String(src || '').trim();
        if (!value || /^(https?:)?\/\//i.test(value) || /^(data:|blob:)/i.test(value) ||
            value.charAt(0) === '/' || value.charAt(0) === '#') {
            return value;
        }
        if (!baseDir) return value;
        return baseDir.replace(/\/+$/, '') + '/' + value.replace(/^\.\//, '');
    }

    // ---------- рендер ----------

    function render() {
        if (!containerEl) return;
        const scrollTop = containerEl.scrollTop;
        containerEl.classList.toggle('doc-preview', previewMode);
        containerEl.innerHTML = '';
        pages = [];
        page = null;

        if (!doc) {
            const placeholder = document.createElement('p');
            placeholder.className = 'placeholder';
            placeholder.textContent = 'Выберите markdown-документ или JSON-документ из дерева слева';
            containerEl.appendChild(placeholder);
            return;
        }

        fitScale = computeFitScale();

        measurer = document.createElement('div');
        measurer.className = 'doc-measure';
        measurer.style.width = contentW + 'px';
        containerEl.appendChild(measurer);

        tocEntries = [];
        headingIds.clear();
        richHeadingIds = new WeakMap();
        collectHeadings(doc.blocks);

        newPage();

        // Блоки, вложенные в плоские cut, рисуются только внутри своего cut
        const nested = new Set();
        for (const block of doc.blocks) {
            if (block && block.type === 'cut' && Array.isArray(block.children)) {
                block.children.forEach(child => nested.add(child));
            }
        }

        doc.blocks.forEach((block, index) => {
            if (nested.has(block)) return;
            renderBlock(block, index, doc.blocks, index);
        });

        // Убираем пустую последнюю страницу
        while (pages.length > 1 && pages[pages.length - 1].content.children.length === 0) {
            const last = pages.pop();
            last.el.remove();
            page = pages[pages.length - 1];
        }

        measurer.remove();
        measurer = null;

        decoratePages();
        containerEl.scrollTop = scrollTop;
    }

    /**
     * Обернуть каждую страницу в строку «левый номер — страница — правые
     * номера блоков». Правый header строится по фактическим позициям
     * элементов [data-block] на странице: один блок может занимать
     * несколько страниц, тогда номер повторяется на каждой.
     */
    function decoratePages() {
        for (let i = 0; i < pages.length; i++) {
            const item = pages[i];
            const row = document.createElement('div');
            row.className = 'doc-sheet';

            const left = document.createElement('div');
            left.className = 'doc-gutter doc-gutter-left';
            left.textContent = String(i + 1);

            const right = document.createElement('div');
            right.className = 'doc-gutter doc-gutter-right';

            containerEl.insertBefore(row, item.el);
            row.appendChild(left);
            row.appendChild(item.el);
            row.appendChild(right);

            buildBlockHeaders(item.content, right);

            if (effectiveZoom() !== 1) {
                left.style.zoom = String(effectiveZoom());
                right.style.zoom = String(effectiveZoom());
            }
        }
    }

    function buildBlockHeaders(content, gutter) {
        const groups = new Map();

        content.querySelectorAll('[data-block]').forEach(el => {
            const index = Number(el.dataset.block);
            if (!Number.isInteger(index) || index < 0) return;

            const top = el.offsetTop;
            const bottom = top + el.offsetHeight;
            const group = groups.get(index);

            if (group) {
                group.top = Math.min(group.top, top);
                group.bottom = Math.max(group.bottom, bottom);
            } else {
                groups.set(index, { top, bottom });
            }
        });

        const ordered = Array.from(groups.entries())
            .sort((a, b) => a[1].top - b[1].top);

        for (const [index, group] of ordered) {
            const height = Math.max(0, group.bottom - group.top);
            if (!height) continue;

            const header = document.createElement('div');
            header.className = 'doc-block-header';
            header.textContent = String(index + 1);
            header.style.top = group.top + 'px';
            header.style.height = height + 'px';
            gutter.appendChild(header);
        }
    }

    function collectHeadings(blocks, cuts) {
        const parents = cuts || [];

        for (const block of blocks || []) {
            if (!block || typeof block !== 'object') continue;

            if (block.type === 'heading') {
                const level = Math.min(6, Math.max(1, Number(block.level) || 1));
                if (level <= 4) {
                    const id = 'doc-h-' + tocEntries.length;
                    tocEntries.push({
                        id,
                        level,
                        text: String(block.text == null ? '' : block.text),
                        cuts: parents.slice()
                    });
                    headingIds.set(block, id);
                }
            } else if (block.type === 'paragraph') {
                // В текстовом блоке заголовки — часть markdown-содержимого
                const subs = MarkdownDoc.parseTextContent(
                    String(block.text == null ? '' : block.text));
                const ids = [];

                for (const sub of subs) {
                    if (sub.type !== 'heading') continue;
                    const level = Math.min(6, Math.max(1, Number(sub.level) || 1));
                    let id = null;
                    if (level <= 4) {
                        id = 'doc-h-' + tocEntries.length;
                        tocEntries.push({
                            id,
                            level,
                            text: String(sub.text == null ? '' : sub.text),
                            cuts: parents.slice()
                        });
                    }
                    ids.push(id);
                }

                richHeadingIds.set(block, ids);
            } else if (block.type === 'cut') {
                collectHeadings(block.blocks, parents.concat(block));
            }
        }
    }

    function renderBlock(block, index, siblings, position) {
        if (!block || typeof block !== 'object') return;

        switch (block.type) {
            case 'table':
                return renderTableBlock(block, index);
            case 'list':
                return renderListBlock(block, index);
            case 'hr':
                return renderAtomic(block, index);
            case 'image':
                return renderAtomic(block, index);
            case 'cut':
                return renderCutBlock(block, index, siblings, position);
            case 'toc':
                return renderTocBlock(block, index);
            case 'note':
                return renderNoteBlock(block, index);
            default:
                return renderTextBlock(block, index, siblings, position);
        }
    }

    // Размеры заголовков повторяют css/style.css (.doc-h1 … .doc-h6).
    const HEADING_FONT = [0, 28, 22, 18, 16, 14, 13];
    const HEADING_LINE = [0, 1.25, 1.3, 1.35, 1.4, 1.45, 1.45];

    function headingLevelOf(block) {
        return Math.min(6, Math.max(1, Number(block && block.level) || 1));
    }

    function keepsWithNext(block) {
        return !!block && block.type === 'heading' &&
            headingLevelOf(block) <= KEEP_HEADING_MAX;
    }

    function estimateHeadingHeight(block) {
        const level = headingLevelOf(block);
        return Math.round(HEADING_FONT[level] * HEADING_LINE[level] * DOC_SCALE +
            BLOCK_GAP);
    }

    function estimateBlockMinHeight(block) {
        if (!block || typeof block !== 'object') return 0;
        if (block.type === 'paragraph' && !String(block.text || '').trim()) return 0;

        switch (block.type) {
            case 'heading':
                return estimateHeadingHeight(block);
            case 'table':
                return Math.round(120 * DOC_SCALE);
            case 'image':
                return Math.round(100 * DOC_SCALE);
            case 'note':
                return Math.round(100 * DOC_SCALE);
            case 'toc':
                return Math.round(40 * DOC_SCALE);
            case 'code':
                return Math.round(40 * DOC_SCALE);
            case 'list':
                return Math.round(30 * DOC_SCALE);
            case 'quote':
            case 'paragraph':
                return Math.round(22 * DOC_SCALE);
            case 'hr':
                return Math.round(12 * DOC_SCALE);
            case 'cut': {
                const inner = Array.isArray(block.children) ? block.children : block.blocks;
                return Math.round(32 * DOC_SCALE) +
                    (expandedCuts.has(block) ? firstInnerMin(inner) : 0);
            }
            default:
                return Math.round(22 * DOC_SCALE);
        }
    }

    function firstInnerMin(blocks) {
        for (const block of blocks || []) {
            const height = estimateBlockMinHeight(block);
            if (height > 0) return height;
        }
        return 0;
    }

    /**
     * Высота, которую следующий блок реально займёт после заголовка.
     * Оценка «22 px на абзац» не совпадала с вёрсткой: заголовок оставался
     * один внизу страницы, потому что абзац целиком уезжал на следующую.
     */
    function measureKeepHeight(block, index) {
        if (!block || typeof block !== 'object') return 0;
        if (block.type === 'paragraph' && !String(block.text || '').trim()) return 0;

        if (block.type === 'heading') return estimateHeadingHeight(block);

        if (block.type === 'paragraph' || block.type === 'quote' || block.type === 'code') {
            const height = measuredHeight(buildTextElement(
                block, index, String(block.text == null ? '' : block.text), false));
            // Блок длиннее страницы будет разрезан — под заголовком
            // достаточно оставить несколько строк.
            return height > contentH ? KEEP_TEXT_MIN + BLOCK_GAP : height;
        }

        if (block.type === 'list') {
            const items = Array.isArray(block.items) ? block.items : [];
            if (!items.length) return 0;
            const height = measuredHeight(
                createListElement(block, items, Number(block.start) || 1));
            return height > contentH ? KEEP_TEXT_MIN + BLOCK_GAP : height;
        }

        if (block.type === 'note') {
            return measuredHeight(buildNoteElement(block));
        }

        return estimateBlockMinHeight(block);
    }

    function nextKeepHeight(siblings, position) {
        let total = 0;
        for (let i = position + 1; i < (siblings || []).length; i++) {
            const block = siblings[i];
            const height = measureKeepHeight(block, i);
            if (height === 0) continue;

            total += height;
            if (block.type === 'heading') {
                continue; // держим стопку заголовков вместе
            }
            return total;
        }
        return total;
    }

    function keepAtPageStart(height, nextMin) {
        if (!page || page.used === 0) return;
        if (height > remaining() + 0.5) return; // place() сам перенесёт
        if (remaining() - height < nextMin - 0.5) newPage();
    }

    function renderCutBlock(block, index, siblings, position) {
        // Плоский cut: дети остаются отдельными блоками в doc.blocks,
        // но рисуются только внутри cut и только когда он раскрыт.
        const flat = Array.isArray(block.children);
        const inner = flat
            ? block.children.filter(child => doc.blocks.indexOf(child) !== -1)
            : (Array.isArray(block.blocks) ? block.blocks : []);
        const expanded = expandedCuts.has(block);

        // Для раскрытого cut берём реальную высоту первого внутреннего
        // блока, а не оценку «22 px»: при короткой странице заголовок
        // оставался последним, а содержимое уезжало на следующую страницу.
        const nextMin = expanded
            ? (inner.length ? measureKeepHeight(inner[0], 0) : 0)
            : nextKeepHeight(siblings, position == null ? index : position);

        keepAtPageStart(Math.round(36 * DOC_SCALE), nextMin);

        const title = document.createElement('div');
        title.className = 'doc-block doc-cut-title' + (expanded ? ' expanded' : '');
        title.dataset.block = String(index);

        const arrow = document.createElement('span');
        arrow.className = 'doc-cut-arrow';
        arrow.setAttribute('aria-hidden', 'true');
        arrow.innerHTML = '<svg viewBox="0 0 12 34" width="7" height="20" fill="none" ' +
            'stroke="#4d4d4d" stroke-width="2" stroke-linecap="round" ' +
            'stroke-linejoin="round"><path d="M1 1 L11 17 L1 33"/></svg>';

        const label = document.createElement('span');
        label.className = 'doc-cut-label';
        label.innerHTML = MarkdownDoc.renderInline(
            block.title || (flat ? 'Cut' : ''));

        title.appendChild(arrow);
        title.appendChild(label);
        title.title = expanded ? 'Свернуть' : 'Развернуть';
        title.addEventListener('click', () => {
            if (readOnly) return;
            if (expandedCuts.has(block)) expandedCuts.delete(block);
            else expandedCuts.add(block);
            render();
            requestBlockCode(index);
        });

        place(title, measuredHeight(title));

        if (!expanded) return;

        if (flat) {
            // Дети идут в порядке, указанном в команде (block.children),
            // с настоящими индексами блоков для правого header.
            inner.forEach((child, offset) => {
                const childIndex = doc.blocks.indexOf(child);
                if (childIndex !== -1) {
                    renderBlock(child, childIndex, inner, offset);
                }
            });
        } else {
            inner.forEach((child, offset) => renderBlock(child, index, inner, offset));
        }
    }

    function createToc() {
        const nav = document.createElement('nav');
        nav.className = 'doc-block doc-toc';
        return nav;
    }

    function createTocLink(entry) {
        const link = document.createElement('a');
        link.className = 'doc-toc-item doc-toc-lvl' + entry.level;
        link.href = '#' + entry.id;
        link.textContent = entry.text;

        link.addEventListener('click', event => {
            event.preventDefault();
            let changed = false;
            for (const cut of entry.cuts || []) {
                if (!expandedCuts.has(cut)) {
                    expandedCuts.add(cut);
                    changed = true;
                }
            }
            if (changed) render();

            const target = containerEl.querySelector('#' + entry.id);
            if (target && target.scrollIntoView) {
                target.scrollIntoView({ block: 'start' });
            }
        });

        return link;
    }

    function buildNoteElement(block) {
        const kind = block.kind === 'tip' ? 'tip' : 'info';
        const el = document.createElement('div');
        el.className = 'doc-block doc-note doc-note-' + kind;

        const icon = document.createElement('span');
        icon.className = 'doc-note-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22">' +
            '<circle cx="12" cy="12" r="11" fill="currentColor"></circle>' +
            '<circle cx="12" cy="7.4" r="1.7" fill="#fff"></circle>' +
            '<rect x="10.4" y="10.6" width="3.2" height="8" rx="1.6" fill="#fff"></rect>' +
            '</svg>';

        const content = document.createElement('div');
        content.className = 'doc-note-content';

        const title = document.createElement('div');
        title.className = 'doc-note-title';
        title.innerHTML = MarkdownDoc.renderInline(
            block.title || (kind === 'tip' ? 'Совет' : 'Примечание'));

        const body = document.createElement('div');
        body.className = 'doc-note-body';
        body.innerHTML = MarkdownDoc.renderInline(block.text || '');

        content.appendChild(title);
        content.appendChild(body);
        el.appendChild(icon);
        el.appendChild(content);
        return el;
    }

    function renderNoteBlock(block, index) {
        const el = buildNoteElement(block);
        el.dataset.block = String(index);
        el.addEventListener('click', event => {
            if (readOnly || previewMode) return;
            event.stopPropagation();
            requestBlockCode(index);
        });
        place(el, measuredHeight(el));
    }

    function bindTocCode(nav, index) {
        nav.addEventListener('click', event => {
            if (readOnly || previewMode) return;
            if (event.target.closest && event.target.closest('a.doc-toc-item')) return;
            event.stopPropagation();
            requestBlockCode(index);
        });
    }

    function renderTocBlock(block, index) {
        if (!tocEntries.length) {
            const nav = createToc();
            nav.dataset.block = String(index);
            const empty = document.createElement('div');
            empty.className = 'doc-toc-empty';
            empty.textContent = 'Содержание пусто';
            nav.appendChild(empty);
            bindTocCode(nav, index);
            place(nav, measuredHeight(nav));
            return;
        }

        // Режем содержание по страницам, если заголовков много
        const probe = createToc();
        probe.classList.add('doc-probe');
        measurer.appendChild(probe);

        let nav = createToc();
        nav.dataset.block = String(index);
        bindTocCode(nav, index);

        for (const entry of tocEntries) {
            const link = createTocLink(entry);
            probe.appendChild(link.cloneNode(true));
            const height = probe.getBoundingClientRect().height;

            if (nav.children.length && height > splitH()) {
                place(nav, measuredHeight(nav));
                nav = createToc();
                nav.dataset.block = String(index);
                bindTocCode(nav, index);
                probe.innerHTML = '';
                probe.appendChild(link.cloneNode(true));
            }

            nav.appendChild(link);
        }

        measurer.removeChild(probe);
        if (nav.children.length) place(nav, measuredHeight(nav));
    }

    function tagFor(block) {
        if (block.type === 'heading') return 'h' + Math.min(6, Math.max(1, Number(block.level) || 1));
        if (block.type === 'code') return 'pre';
        if (block.type === 'quote') return 'blockquote';
        return 'div';
    }

    function classFor(block) {
        let cls = 'doc-block doc-' + (block.type || 'paragraph');
        if (block.type === 'heading') cls += ' doc-h' + (Math.min(6, Math.max(1, Number(block.level) || 1)));
        return cls;
    }

    function buildTextElement(block, index, text, plain) {
        const el = document.createElement(tagFor(block));
        el.className = classFor(block) + (plain ? ' doc-plain' : '');
        el.contentEditable = readOnly ? 'false' : 'true';
        el.spellcheck = false;
        if (index != null) el.dataset.block = String(index);

        if (block.type === 'code' || plain) el.textContent = text;
        else el.innerHTML = MarkdownDoc.renderInline(text);
        return el;
    }

    function readEditable(el) {
        const value = el.innerText != null ? el.innerText : el.textContent;
        return String(value == null ? '' : value).replace(/\n+$/, '');
    }

    /**
     * @param {Element} el — редактируемый блок
     * @param {object} block — модель блока
     * @param {number} index — индекс блока
     * @param {object|null} part — текущий кусок разрезанного блока {start,end}
     * @param {Array|null} parts — все куски; их смещения сдвигаются после правки
     */
    function attachTextEditor(el, block, index, part, parts) {
        el.addEventListener('input', () => {
            const value = readEditable(el);
            if (!part) {
                block.text = MarkdownDoc.clean(value);
                touch(index);
                return;
            }

            const current = String(block.text == null ? '' : block.text);
            const oldEnd = part.end;
            const delta = value.length - (oldEnd - part.start);
            block.text = current.slice(0, part.start) + value + current.slice(oldEnd);
            part.end = part.start + value.length;

            // Правка одного куска сдвигает все последующие — иначе они
            // будут писать в старые позиции модели.
            if (delta) {
                for (const next of parts) {
                    if (next !== part && next.start >= oldEnd) {
                        next.start += delta;
                        next.end += delta;
                    }
                }
            }
            touch(index);
        });
    }

    /** Попросить app.js открыть блок N = текст в строке команд. */
    function requestBlockEdit(index, text) {
        if (!doc || !containerEl) return;
        const block = doc.blocks[index];
        if (!block || block.type !== 'paragraph') return;

        const suffix = cutsEndingAt(block).map(() => '\n{% endcut %}').join('');
        containerEl.dispatchEvent(new CustomEvent('doc-block-select', {
            bubbles: true,
            detail: { index, text: String(text == null ? '' : text) + suffix }
        }));
    }

    /** Абзац только читается на странице; правится через строку команд. */
    function attachParagraphSelect(el, block, index) {
        el.contentEditable = 'false';
        el.classList.add('doc-paragraph-readonly');
        el.addEventListener('click', (event) => {
            if (readOnly || previewMode) return;
            event.stopPropagation();
            requestBlockEdit(index, block.text);
        });
    }

    /** Создать DOM-узел одного markdown-подблока. */
    function buildRichNode(sub, ids, headingIndex) {
        let el;
        let nextHeading = headingIndex;

        switch (sub.type) {
            case 'heading': {
                const level = Math.min(6, Math.max(1, Number(sub.level) || 1));
                el = document.createElement('h' + level);
                el.className = 'doc-h' + level;
                const id = ids[headingIndex];
                if (id) el.id = id;
                nextHeading = headingIndex + 1;
                el.innerHTML = MarkdownDoc.renderInline(sub.text);
                break;
            }
            case 'quote':
                el = document.createElement('blockquote');
                el.className = 'doc-quote';
                el.innerHTML = MarkdownDoc.renderInline(String(sub.text || ''));
                break;
            case 'code':
                el = document.createElement('pre');
                el.className = 'doc-code';
                el.textContent = String(sub.text == null ? '' : sub.text);
                break;
            case 'list': {
                el = document.createElement(sub.ordered ? 'ol' : 'ul');
                el.className = 'doc-list';
                if (sub.ordered) el.start = Number(sub.start) || 1;
                (sub.items || []).forEach(item => {
                    const li = document.createElement('li');
                    li.className = 'doc-li';
                    li.style.paddingLeft =
                        Math.max(0, Number(item.level) || 0) * LIST_INDENT + 'px';
                    li.innerHTML = MarkdownDoc.renderInline(item.text);
                    el.appendChild(li);
                });
                break;
            }
            case 'hr':
                el = document.createElement('hr');
                el.className = 'doc-hr';
                break;
            case 'paragraph':
            default:
                el = document.createElement('div');
                el.className = 'doc-rich-paragraph';
                el.innerHTML = MarkdownDoc.renderInline(String(sub.text || ''));
        }

        return { el, headingIndex: nextHeading };
    }

    function splitRichTextSub(sub) {
        const text = String(sub.text == null ? '' : sub.text);
        if (!text) return [sub];

        const tag = sub.type === 'code' ? 'pre'
            : (sub.type === 'quote' ? 'blockquote' : 'div');
        const cls = sub.type === 'code' ? 'doc-code'
            : (sub.type === 'quote' ? 'doc-quote' : 'doc-rich-paragraph');

        const probe = document.createElement(tag);
        probe.className = cls + ' doc-probe';
        measurer.appendChild(probe);

        const maxHeight = contentH - BLOCK_GAP;
        const chunks = [];
        let rest = text;
        let guess = 0;
        let guard = 0;
        let lastSize = -1;
        let lastFits = false;

        const setProbe = value => {
            if (sub.type === 'code') probe.textContent = value;
            else probe.innerHTML = MarkdownDoc.renderInline(value);
        };

        const fits = len => {
            if (len === lastSize) return lastFits;
            setProbe(rest.slice(0, len));
            lastSize = len;
            lastFits = probe.getBoundingClientRect().height <= maxHeight;
            return lastFits;
        };

        while (rest && guard++ < 1000) {
            // Куски одного блока почти одинаковой высоты, поэтому стартуем
            // от размера предыдущего куска. Бинарный поиск по всему остатку
            // давал O(n²) разметки: на больших текстах страница «висла».
            let best = 0;
            let hi = Math.min(rest.length, guess > 0 ? guess : 1024);

            while (hi < rest.length && fits(hi)) {
                best = hi;
                hi = Math.min(rest.length, hi * 2);
            }
            lastSize = -1; // после выхода из цикла размер мог не проверяться

            if (fits(hi)) {
                best = hi;
            } else if (best + 1 < hi) {
                let lo = best + 1;
                let high = hi - 1;
                while (lo <= high) {
                    const mid = (lo + high) >> 1;
                    if (fits(mid)) {
                        best = mid;
                        lo = mid + 1;
                    } else {
                        high = mid - 1;
                    }
                }
            }
            if (!best) best = Math.min(rest.length, 1);

            let cut = best;
            if (cut < rest.length && !/\s/.test(rest.charAt(cut))) {
                while (cut > 0 && !/\s/.test(rest.charAt(cut - 1))) cut--;
                if (!cut) cut = best;
            }
            if (sub.type === 'code' && cut > 0 && cut < rest.length) {
                const newline = rest.lastIndexOf('\n', cut);
                if (newline > 0) cut = newline + 1;
            }
            if (cut <= 0) cut = Math.min(rest.length, 1);

            chunks.push(Object.assign({}, sub, { text: rest.slice(0, cut) }));
            rest = rest.slice(cut);
            guess = cut;
        }

        measurer.removeChild(probe);
        return chunks.length ? chunks : [sub];
    }

    function splitRichListSub(sub) {
        const items = Array.isArray(sub.items) ? sub.items : [];
        if (items.length <= 1) return [sub];

        const probe = document.createElement(sub.ordered ? 'ol' : 'ul');
        probe.className = 'doc-list doc-probe';
        measurer.appendChild(probe);

        const maxHeight = contentH - BLOCK_GAP;
        const chunks = [];
        let current = [];

        const flush = () => {
            if (!current.length) return;
            chunks.push(Object.assign({}, sub, { items: current }));
            current = [];
            probe.innerHTML = '';
        };

        for (const item of items) {
            const li = document.createElement('li');
            li.className = 'doc-li';
            li.style.paddingLeft = Math.max(0, Number(item.level) || 0) * LIST_INDENT + 'px';
            li.innerHTML = MarkdownDoc.renderInline(item.text);
            probe.appendChild(li);

            if (current.length && probe.getBoundingClientRect().height > maxHeight) {
                probe.removeChild(li);
                flush();
                probe.appendChild(li);
            }
            current.push(item);
        }

        flush();
        measurer.removeChild(probe);
        return chunks.length ? chunks : [sub];
    }

    function splitRichSub(sub) {
        if (sub.type === 'paragraph' || sub.type === 'quote' || sub.type === 'code') {
            return splitRichTextSub(sub);
        }
        if (sub.type === 'list') return splitRichListSub(sub);
        return [sub];
    }

    /** Отрисовать rich-текст, перенося части на следующие страницы. */
    function renderRichText(block, index, subBlocks) {
        const ids = richHeadingIds.get(block) || [];
        let headingIndex = 0;

        const newWrapper = () => {
            const wrap = document.createElement('div');
            wrap.className = 'doc-block doc-rich-text';
            wrap.dataset.block = String(index);
            attachParagraphSelect(wrap, block, index);
            return wrap;
        };

        let wrapper = newWrapper();
        const flush = () => {
            if (!wrapper.children.length) return;
            place(wrapper, measuredHeight(wrapper));
            wrapper = newWrapper();
        };

        let queue = subBlocks.slice();

        while (queue.length) {
            const sub = queue.shift();
            const node = buildRichNode(sub, ids, headingIndex);
            wrapper.appendChild(node.el);
            const height = measuredHeight(wrapper);

            if (height <= remaining() + 0.5) {
                headingIndex = node.headingIndex;
                continue;
            }

            wrapper.removeChild(node.el);

            if (wrapper.children.length) {
                flush();
                newPage();
                queue.unshift(sub);
                continue;
            }

            if (height <= contentH + 0.5) {
                newPage();
                queue.unshift(sub);
                continue;
            }

            const chunks = splitRichSub(sub);
            if (chunks.length === 1 && chunks[0] === sub) {
                // Разрезать невозможно (например, один огромный пункт списка)
                wrapper.appendChild(node.el);
                headingIndex = node.headingIndex;
                flush();
                if (remaining() < 1) newPage();
                continue;
            }

            queue = chunks.concat(queue);
        }

        flush();
    }

    function renderTextBlock(block, index, siblings, position) {
        const text = String(block.text == null ? '' : block.text);
        const isParagraph = block.type === 'paragraph';

        // Markdown-содержимое текстового блока (заголовки, списки, цитаты, код)
        if (isParagraph) {
            const subBlocks = MarkdownDoc.parseTextContent(text);
            const richNeeded = subBlocks.length > 1 ||
                (subBlocks.length === 1 && subBlocks[0].type !== 'paragraph');

            if (richNeeded) {
                renderRichText(block, index, subBlocks);
                return;
            }
        }

        const el = buildTextElement(block, index, text, false);
        if (block.type === 'heading' && headingIds.has(block)) {
            el.id = headingIds.get(block);
        }
        const height = measuredHeight(el);

        if (keepsWithNext(block)) {
            keepAtPageStart(height,
                nextKeepHeight(siblings, position == null ? index : position));
        }

        if (height <= contentH) {
            if (isParagraph) attachParagraphSelect(el, block, index);
            else if (!readOnly) attachTextEditor(el, block, index, null, null);
            place(el, height);
            return;
        }

        // Длинный блок: режем по строкам, каждый кусок — обычный текст.
        // Первый кусок занимает остаток страницы, иначе под заголовком
        // не останется ни одной строки.
        const chunks = splitPlainText(block, index, text,
            page ? remaining() : splitH());
        const parts = chunks.map(chunk => ({ start: chunk.start, end: chunk.end }));

        chunks.forEach((chunk, i) => {
            const part = parts[i];
            const el = buildTextElement(block, index, chunk.text, true);
            if (i === 0 && block.type === 'heading' && headingIds.has(block)) {
                el.id = headingIds.get(block);
            }
            if (isParagraph) attachParagraphSelect(el, block, index);
            else if (!readOnly) attachTextEditor(el, block, index, part, parts);
            place(el, measuredHeight(el));
        });
    }

    function fitPrefix(probe, text, maxHeight, guess) {
        // Начинаем от размера предыдущего куска: бинарный поиск по всему
        // остатку на каждом шаге давал O(n²) разметки и вешал страницу.
        const fits = len => {
            probe.textContent = text.slice(0, len);
            return probe.getBoundingClientRect().height <= maxHeight;
        };

        let best = 0;
        let hi = Math.min(text.length, guess > 0 ? guess : 1024);

        while (hi < text.length && fits(hi)) {
            best = hi;
            hi = Math.min(text.length, hi * 2);
        }

        if (fits(hi)) {
            best = hi;
        } else if (best + 1 < hi) {
            let lo = best + 1;
            let high = hi - 1;
            while (lo <= high) {
                const mid = (lo + high) >> 1;
                if (fits(mid)) {
                    best = mid;
                    lo = mid + 1;
                } else {
                    high = mid - 1;
                }
            }
        }

        if (!best) return 0;
        let cut = best;
        if (cut < text.length && !/\s/.test(text.charAt(cut))) {
            while (cut > 0 && !/\s/.test(text.charAt(cut - 1))) cut--;
            if (!cut) cut = best;
        }
        return cut;
    }

    function splitPlainText(block, index, text, available) {
        const chunks = [];
        if (!text) return chunks;

        const probe = buildTextElement(block, index, '', true);
        probe.classList.add('doc-probe');
        measurer.appendChild(probe);

        // Первый кусок может занять остаток текущей страницы
        // (высота пробы не включает нижний отступ блока).
        const room = (available == null ? splitH() : available) - BLOCK_GAP;
        let maxHeight = room >= KEEP_TEXT_MIN ? Math.min(splitH(), room) : splitH();

        let offset = 0;
        let rest = text;
        let guess = 0;
        let guard = 0;

        while (rest && guard++ < 1000) {
            let cut = fitPrefix(probe, rest, maxHeight, guess);
            maxHeight = splitH();

            // Для кода режем по переводу строки, если он есть рядом с границей
            if (block.type === 'code' && cut > 0 && cut < rest.length) {
                const newline = rest.lastIndexOf('\n', cut);
                if (newline > 0) cut = newline + 1;
            }

            if (cut <= 0) cut = Math.min(rest.length, 1);

            const piece = rest.slice(0, cut);
            chunks.push({ text: piece, start: offset, end: offset + piece.length });
            offset += piece.length;
            rest = rest.slice(cut);
            guess = cut;
        }

        measurer.removeChild(probe);
        return chunks;
    }

    function renderAtomic(block, index) {
        if (block.type === 'hr') {
            const el = document.createElement('hr');
            el.className = 'doc-hr doc-block';
            el.dataset.block = String(index);
            place(el, measuredHeight(el));
            return;
        }

        if (block.type === 'image') {
            const wrap = document.createElement('figure');
            wrap.className = 'doc-image doc-block';
            wrap.dataset.block = String(index);
            wrap.addEventListener('click', event => {
                if (readOnly || previewMode) return;
                event.stopPropagation();
                requestBlockCode(index);
            });
            const img = document.createElement('img');
            const src = imgSource(block.src);

            img.addEventListener('load', () => {
                if (loadedImages.has(src)) return;
                loadedImages.add(src);
                // Пересчитать страницы после появления реальных размеров
                setTimeout(() => { if (doc) render(); }, 0);
            });
            img.addEventListener('error', () => loadedImages.add(src));

            img.src = src;
            img.alt = block.alt || '';
            img.loading = 'lazy';
            img.style.maxHeight = splitH() + 'px';
            img.style.height = 'auto';
            img.style.maxWidth = '100%';
            if (img.complete && img.naturalWidth > 0) loadedImages.add(src);

            wrap.appendChild(img);
            if (block.alt) {
                const caption = document.createElement('figcaption');
                caption.textContent = block.alt;
                wrap.appendChild(caption);
            }
            const height = measuredHeight(wrap);
            place(wrap, height);
        }
    }

    // ---------- списки ----------

    function createListElement(block, items, startNumber) {
        const list = document.createElement(block.ordered ? 'ol' : 'ul');
        list.className = 'doc-block doc-list';
        if (block.ordered) list.start = startNumber;

        items.forEach((item) => {
            const li = document.createElement('li');
            li.className = 'doc-li';
            li.style.paddingLeft = Math.max(0, item.level || 0) * LIST_INDENT + 'px';
            li.innerHTML = MarkdownDoc.renderInline(item.text);
            li.contentEditable = readOnly ? 'false' : 'true';
            li.spellcheck = false;
            list.appendChild(li);
        });

        return list;
    }

    function renderListBlock(block, index) {
        const items = Array.isArray(block.items) ? block.items : [];
        if (!items.length) return;

        const chunks = sliceList(block, index, items,
            page ? remaining() : splitH());

        for (const chunk of chunks) {
            const list = createListElement(block, chunk.items,
                (Number(block.start) || 1) + chunk.startIndex);
            list.dataset.block = String(index);

            if (!readOnly) {
                chunk.items.forEach((item, localIndex) => {
                    const li = list.children[localIndex];
                    if (!li) return;
                    li.addEventListener('input', () => {
                        const target = items[chunk.startIndex + item.localIndex];
                        if (target) target.text = MarkdownDoc.clean(readEditable(li));
                        touch(index);
                    });
                });
            }

            place(list, measuredHeight(list));
        }
    }

    function sliceList(block, index, items, available) {
        const chunks = [];
        let current = [];
        let startIndex = 0;

        const probe = document.createElement(block.ordered ? 'ol' : 'ul');
        probe.className = 'doc-block doc-list doc-probe';
        measurer.appendChild(probe);

        // Первый кусок списка может занять остаток текущей страницы.
        const room = (available == null ? splitH() : available) - BLOCK_GAP;
        let maxHeight = room >= KEEP_TEXT_MIN ? Math.min(splitH(), room) : splitH();

        items.forEach((item, itemIndex) => {
            const li = document.createElement('li');
            li.className = 'doc-li';
            li.style.paddingLeft = Math.max(0, item.level || 0) * LIST_INDENT + 'px';
            li.innerHTML = MarkdownDoc.renderInline(item.text);
            probe.appendChild(li);

            if (current.length && probe.getBoundingClientRect().height > maxHeight) {
                probe.removeChild(li);
                chunks.push({
                    startIndex,
                    items: current.map((entry, localIndex) =>
                        Object.assign({ localIndex }, entry))
                });
                current = [];
                startIndex = itemIndex;
                probe.innerHTML = '';
                probe.appendChild(li);
                maxHeight = splitH();
            }

            current.push({ text: item.text, level: item.level || 0 });
        });

        measurer.removeChild(probe);

        if (current.length) {
            chunks.push({
                startIndex,
                items: current.map((entry, localIndex) => Object.assign({ localIndex }, entry))
            });
        }

        return chunks;
    }

    // ---------- таблицы ----------

    function tableRows(block) {
        return (Array.isArray(block.rows) ? block.rows : []).map(row =>
            (Array.isArray(row) ? row : []).map(cell => String(cell == null ? '' : cell))
        );
    }

    function buildTable(rows, widths, fontPx, padPx, headerRows, rich) {
        const table = document.createElement('table');
        table.className = 'doc-table';

        const colgroup = document.createElement('colgroup');
        widths.forEach(width => {
            const col = document.createElement('col');
            col.style.width = width + 'px';
            colgroup.appendChild(col);
        });
        table.appendChild(colgroup);

        table.style.fontSize = fontPx + 'px';
        table.style.tableLayout = 'fixed';
        const totalWidth = widths.reduce((sum, width) => sum + width, 0);
        table.style.width = Math.min(contentW, totalWidth) + 'px';

        const headCount = Math.min(headerRows || 0, rows.length);
        if (headCount) {
            const thead = document.createElement('thead');
            for (let r = 0; r < headCount; r++) thead.appendChild(tableRow(rows[r], widths.length, padPx, true, rich));
            table.appendChild(thead);
        }

        const tbody = document.createElement('tbody');
        for (let r = headCount; r < rows.length; r++) {
            tbody.appendChild(tableRow(rows[r], widths.length, padPx, false, rich));
        }
        table.appendChild(tbody);

        return table;
    }

    function tableRow(cells, colCount, padPx, isHeader, rich) {
        const tr = document.createElement('tr');
        for (let c = 0; c < colCount; c++) {
            const cell = document.createElement(isHeader ? 'th' : 'td');
            const value = cells[c] == null ? '' : cells[c];
            if (rich) cell.innerHTML = MarkdownDoc.renderInline(value);
            else cell.textContent = value;
            cell.style.padding = Math.max(1, Math.round(padPx)) + 'px ' +
                Math.max(2, Math.round(padPx * 1.6)) + 'px';
            tr.appendChild(cell);
        }
        return tr;
    }

    /**
     * Натуральные ширины колонок и высота строк при базовом шрифте.
     * Возвращает {widths, rowHeights, headerHeight, naturalWidth}.
     */
    function measureTable(rows, headerRows, rich) {
        const table = buildTable(rows, new Array(rows[0].length).fill(20),
            TABLE_BASE_FONT, TABLE_BASE_PAD, headerRows, rich);
        table.style.tableLayout = 'auto';
        table.style.width = 'auto';
        table.querySelectorAll('th, td').forEach(cell => {
            cell.style.whiteSpace = 'nowrap';
        });
        measurer.appendChild(table);

        const widths = [];
        const firstRow = table.querySelector('tr');
        if (firstRow) {
            firstRow.querySelectorAll('th, td').forEach(cell => {
                widths.push(Math.ceil(cell.getBoundingClientRect().width));
            });
        }
        const naturalWidth = Math.ceil(table.getBoundingClientRect().width);

        measurer.removeChild(table);
        return { widths, naturalWidth };
    }

    function computeScale(rows, headerRows, rich, widthsHint) {
        const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
        if (!colCount) return null;

        // Ширины из {% block width=... %} задают пропорции колонок
        if (Array.isArray(widthsHint) && widthsHint.some(width => Number(width) > 0)) {
            const hints = [];
            let knownSum = 0;
            let knownCount = 0;

            for (let c = 0; c < colCount; c++) {
                const value = Number(widthsHint[c]);
                if (value > 0) {
                    hints[c] = value;
                    knownSum += value;
                    knownCount++;
                } else {
                    hints[c] = null;
                }
            }

            const fallback = knownCount ? knownSum / knownCount : 1;
            const total = knownSum + fallback * (colCount - knownCount);
            const widths = hints.map(value =>
                (value == null ? fallback : value) / total * contentW * 0.999);

            return {
                colCount,
                widths,
                fontPx: TABLE_BASE_FONT,
                padPx: TABLE_BASE_PAD,
                headerRows
            };
        }

        const measure = measureTable(rows, headerRows, rich);
        let widths = measure.widths;
        while (widths.length < colCount) widths.push(20);

        let font = TABLE_BASE_FONT;
        if (measure.naturalWidth > 0) {
            font = TABLE_BASE_FONT * contentW / measure.naturalWidth;
        }
        font = Math.max(TABLE_MIN_FONT, Math.min(TABLE_MAX_FONT, font));

        const factor = font / TABLE_BASE_FONT;
        let scaled = widths.map(width => Math.max(12, width * factor));
        let total = scaled.reduce((sum, width) => sum + width, 0);

        // Гарантируем, что таблица не шире контентной области:
        // излишек уходит в перенос текста внутри ячеек.
        if (total > contentW) {
            const shrink = contentW / total * 0.999;
            scaled = scaled.map(width => width * shrink);
            total = scaled.reduce((sum, width) => sum + width, 0);
        }

        return {
            colCount,
            widths: scaled,
            fontPx: font,
            padPx: Math.max(1, TABLE_BASE_PAD * factor),
            headerRows
        };
    }

    function renderTableBlock(block, index) {
        let rows = tableRows(block);
        if (!rows.length) return;

        const headerRows = block.header === false ? 0 : 1;
        const rich = block.rich === true;
        const scale = computeScale(rows, headerRows, rich, block.widths);
        if (!scale) return;

        const normalized = rows.map(row => {
            const copy = row.slice(0, scale.colCount);
            while (copy.length < scale.colCount) copy.push('');
            return copy;
        });
        rows = normalized;

        // Полная таблица в измерителе: реальные высоты строк после масштаба
        const full = buildTable(rows, scale.widths, scale.fontPx, scale.padPx, headerRows, rich);
        full.style.marginBottom = '0';
        measurer.appendChild(full);
        const heights = [];
        full.querySelectorAll('tr').forEach(tr => {
            heights.push(Math.ceil(tr.getBoundingClientRect().height));
        });
        measurer.removeChild(full);

        const headerHeight = headerRows ? heights[0] : 0;
        const bodyHeights = heights.slice(headerRows);
        const headerRow = headerRows ? rows[0] : null;
        const bodyRows = rows.slice(headerRows);

        let bodyIndex = 0;
        let firstChunk = true;

        while (bodyIndex < bodyRows.length || (firstChunk && bodyRows.length === 0)) {
            let available = remaining();
            // Шапка с первой строкой должны поместиться целиком, иначе — новая страница
            const needed = headerHeight +
                (bodyIndex < bodyRows.length ? bodyHeights[bodyIndex] : 0);
            if (page.used > 0 && needed > available + 0.5) {
                newPage();
                available = contentH;
            }

            const chunkRows = [];
            let used = headerHeight;

            while (bodyIndex < bodyRows.length) {
                const rowHeight = bodyHeights[bodyIndex];
                if (chunkRows.length && used + rowHeight > available) break;
                chunkRows.push(bodyRows[bodyIndex]);
                used += rowHeight;
                bodyIndex++;
            }

            if (!chunkRows.length && bodyIndex < bodyRows.length) {
                // Одна строка выше страницы — всё равно показываем её
                chunkRows.push(bodyRows[bodyIndex]);
                used += bodyHeights[bodyIndex];
                bodyIndex++;
            }

            const chunk = headerRow ? [headerRow].concat(chunkRows) : chunkRows;
            const table = buildTable(chunk, scale.widths, scale.fontPx, scale.padPx, headerRow ? 1 : 0, rich);
            table.dataset.block = String(index);
            table.addEventListener('click', event => {
                if (readOnly || previewMode) return;
                event.stopPropagation();
                requestBlockCode(index);
            });
            const height = measuredHeight(table);

            if (page.used > 0 && height > remaining() + 0.5) newPage();
            page.content.appendChild(table);
            page.used += height;

            firstChunk = false;
            if (bodyIndex < bodyRows.length) newPage();
        }
    }

    // ---------- блоки документа ----------

    function isTextBlock(block) {
        return !!block &&
            ['paragraph', 'heading', 'quote', 'code', 'note'].indexOf(block.type) !== -1;
    }

    function getBlock(number) {
        if (!doc) return null;
        const index = Number(number);
        if (!Number.isInteger(index) || index < 1 || index > doc.blocks.length) return null;
        return doc.blocks[index - 1];
    }

    function blockTypeName(block) {
        if (!block) return 'text';
        if (block.type === 'note') return 'note';
        if (block.type === 'table') return 'table';
        if (block.type === 'image') return 'img';
        if (block.type === 'cut') return 'cut';
        if (block.type === 'toc') return 'preview';
        return 'text';
    }

    function normalizeTypeName(value) {
        const name = String(value || '').trim().toLowerCase();
        if (name === 'image' || name === 'img') return 'img';
        if (name === 'preview' || name === 'prewiev' || name === 'toc') return 'preview';
        if (name === 'text' || name === 'note' || name === 'table' || name === 'cut') {
            return name;
        }
        return null;
    }

    function blockText(block) {
        if (!block) return '';
        if (['paragraph', 'heading', 'quote', 'code', 'note'].indexOf(block.type) !== -1) {
            return String(block.text == null ? '' : block.text);
        }
        return '';
    }

    /**
     * Сменить тип блока. Совместимое содержимое сохраняется,
     * несовместимое — очищается.
     * @param {number} number — номер блока (с 1)
     * @param {'text'|'note'|'table'|'img'|'cut'} type
     */
    function setBlockType(number, type) {
        if (!doc) throw new Error('Нет открытого документа');

        const index = Number(number);
        const block = getBlock(index);
        if (!block) throw new Error('Блок ' + number + ' не найден');

        const name = normalizeTypeName(type);
        if (!name) throw new Error('Неизвестный тип: ' + type);

        const text = blockText(block);
        const title = String(block.title || '');
        let next;

        switch (name) {
            case 'text':
                next = { type: 'paragraph', text };
                break;

            case 'note':
                next = {
                    type: 'note',
                    kind: block.type === 'note' && block.kind === 'tip' ? 'tip' : 'info',
                    title: (block.type === 'note' || block.type === 'cut')
                        ? (title || 'Примечание')
                        : 'Примечание',
                    text
                };
                break;

            case 'table':
                next = {
                    type: 'table',
                    header: true,
                    rows: block.type === 'table' && Array.isArray(block.rows) ? block.rows : []
                };
                break;

            case 'img':
                next = {
                    type: 'image',
                    src: block.type === 'image' ? String(block.src || '') : '',
                    alt: block.type === 'image' ? String(block.alt || '') : ''
                };
                break;

            case 'cut':
                next = {
                    type: 'cut',
                    title: (block.type === 'cut' || block.type === 'note')
                        ? (title || 'Cut')
                        : 'Cut',
                    children: block.type === 'cut' && Array.isArray(block.children)
                        ? block.children
                        : []
                };
                // Старый вложенный cut (из markdown) сохраняет свои blocks
                if (block.type === 'cut' && Array.isArray(block.blocks)) {
                    next.blocks = block.blocks;
                }
                break;

            case 'preview':
                next = { type: 'toc' };
                break;
        }

        doc.blocks[index - 1] = next;
        dirty = true;
        render();
        notify();
        return next;
    }

    /** Подтип примечания: info | tip. */
    function setNoteSubtype(number, subtype) {
        const block = getBlock(number);
        if (!block) throw new Error('Блок ' + number + ' не найден');
        if (block.type !== 'note') {
            throw new Error('Доступно только для блока с типом note');
        }

        const kind = String(subtype || '').trim().toLowerCase();
        if (kind !== 'info' && kind !== 'tip') {
            throw new Error('Неизвестный подтип: ' + subtype);
        }

        block.kind = kind;
        dirty = true;
        render();
        notify();
        return block;
    }

    /** Заголовок блока note/cut. */
    function setBlockHeader(number, text) {
        const block = getBlock(number);
        if (!block) throw new Error('Блок ' + number + ' не найден');
        if (block.type !== 'note' && block.type !== 'cut') {
            throw new Error('Доступно только для блока с типом note или cut');
        }

        block.title = MarkdownDoc.clean(text);
        dirty = true;
        render();
        notify();
        return block;
    }

    /**
     * Назначить таблицу блоку (rows — массив массивов).
     * @param {object} [options] — { rich: true } включает markdown в ячейках
     */
    function setTableRows(number, rows, options) {
        const block = getBlock(number);
        if (!block) throw new Error('Блок ' + number + ' не найден');

        const data = (Array.isArray(rows) ? rows : []).map(row =>
            (Array.isArray(row) ? row : []).map(cell => MarkdownDoc.clean(cell)));
        const rich = !!(options && options.rich);

        // Мутируем блок, а не заменяем объект: на него могут ссылаться
        // cut.children, и после замены таблица внутри cut переставала
        // обновляться (оставался старый объект).
        const target = doc.blocks[Number(number) - 1];
        target.type = 'table';
        target.header = true;
        target.rows = data;
        target.rich = rich;

        dirty = true;
        render();
        notify();
        return target;
    }

    /** Назначить изображение блоку. */
    function setImageBlock(number, src, alt) {
        const block = getBlock(number);
        if (!block) throw new Error('Блок ' + number + ' не найден');

        const mode = {
            type: 'image',
            src: String(src || ''),
            alt: MarkdownDoc.clean(alt)
        };
        doc.blocks[Number(number) - 1] = mode;
        dirty = true;
        render();
        notify();
        return mode;
    }

    /**
     * Назначить cut вложенные блоки и прокрутить индексы:
     * cut → индекс младшего, каждый вложенный → индекс следующего,
     * последний → старый индекс cut.
     * @param {number} number — номер блока cut (с 1)
     * @param {number[]} numbers — индексы вложенных блоков (с 1)
     */
    function assignCutChildren(number, numbers) {
        if (!doc) throw new Error('Нет открытого документа');

        const cutNumber = Number(number);
        const cut = getBlock(cutNumber);
        if (!cut) throw new Error('Блок ' + number + ' не найден');
        if (cut.type !== 'cut') throw new Error('Блок ' + number + ' не является cut');

        // Порядок детей сохраняем как в команде (слева направо), дубликаты убираем.
        const inputList = [];
        for (const raw of numbers || []) {
            const index = Number(raw);
            if (!Number.isInteger(index) || index < 1 || index > doc.blocks.length) {
                throw new Error('Блоки с указанными индексами не найдены');
            }
            if (index === cutNumber) {
                throw new Error('Блок cut не может включать сам себя');
            }
            if (inputList.indexOf(index) === -1) inputList.push(index);
        }
        if (!inputList.length) throw new Error('Блоки с указанными индексами не найдены');

        const selected = inputList.map(index => doc.blocks[index - 1]);
        for (const other of doc.blocks) {
            if (other === cut || !Array.isArray(other.children)) continue;
            if (other.children.some(child => selected.indexOf(child) !== -1)) {
                throw new Error('Блок уже входит в другой cut');
            }
        }

        // Нельзя вложить в cut его предка — получится цикл
        for (const child of selected) {
            if (isCutAncestor(child, cut)) {
                throw new Error('Нельзя вложить cut в самого себя');
            }
        }

        cut.children = selected;
        expandedCuts.delete(cut);

        // Cut всегда выше своих детей: ставим его в самую раннюю позицию
        // из [cut, дети], остальные позиции заполняем детьми в порядке команды.
        const positions = Array.from(new Set([cutNumber].concat(inputList)))
            .sort((a, b) => a - b)
            .map(index => index - 1);
        const values = [cut].concat(selected);
        positions.forEach((position, i) => {
            doc.blocks[position] = values[i];
        });

        cut.children = selected
            .slice()
            .sort((a, b) => doc.blocks.indexOf(a) - doc.blocks.indexOf(b));
        sortCutChildren();

        dirty = true;
        render();
        notify();
        return inputList.length;
    }

    /**
     * Добавить в конец документа текстовый блок.
     * @returns {number} номер нового блока (с 1)
     */
    function addParagraphBlock(text) {
        if (!doc) doc = MarkdownDoc.emptyDocument('markdown');
        doc.blocks.push({ type: 'paragraph', text: String(text == null ? '' : text) });
        dirty = true;
        render();
        notify();
        return doc.blocks.length;
    }

    /**
     * Заменить текст существующего блока.
     * @param {number} number — номер блока (с 1)
     * @param {string} text
     */
    function setBlockText(number, text) {
        if (!doc) throw new Error('Нет открытого документа');

        const index = Number(number);
        if (!Number.isInteger(index) || index < 1 || index > doc.blocks.length) {
            throw new Error('Блок ' + number + ' не найден');
        }

        const block = doc.blocks[index - 1];
        if (!isTextBlock(block)) {
            throw new Error('Блок ' + number + ' не текстовый (' + block.type + ')');
        }

        block.text = block.type === 'code'
            ? MarkdownDoc.cleanCode(text)
            : MarkdownDoc.clean(text);
        dirty = true;
        render();
        notify();
        return block;
    }

    /**
     * Удалить блоки по номерам (с 1). Проверяет все номера до удаления,
     * чтобы команда была атомарной.
     * @param {Array<number>} numbers
     * @returns {number} сколько блоков удалено
     */
    function deleteBlocks(numbers) {
        if (!doc) throw new Error('Нет открытого документа');

        const list = Array.from(new Set((numbers || []).map(Number)))
            .sort((a, b) => a - b);
        if (!list.length) throw new Error('Не указаны блоки для удаления');

        for (const number of list) {
            if (!Number.isInteger(number) || number < 1 || number > doc.blocks.length) {
                throw new Error('Блок ' + number + ' не найден');
            }
        }

        for (let i = list.length - 1; i >= 0; i--) {
            doc.blocks.splice(list[i] - 1, 1);
        }

        dirty = true;
        render();
        notify();
        return list.length;
    }

    function getBlockCount() {
        return doc && Array.isArray(doc.blocks) ? doc.blocks.length : 0;
    }

    function parentCutOf(node) {
        if (!doc) return null;
        for (const block of doc.blocks) {
            if (block && block.type === 'cut' && Array.isArray(block.children) &&
                block.children.indexOf(node) !== -1) {
                return block;
            }
        }
        return null;
    }

    /** Дети cut всегда идут по возрастанию текущего индекса. */
    function sortCutChildren() {
        if (!doc) return;
        for (const block of doc.blocks) {
            if (block && block.type === 'cut' && Array.isArray(block.children)) {
                block.children = block.children
                    .filter(child => doc.blocks.indexOf(child) !== -1)
                    .sort((a, b) => doc.blocks.indexOf(a) - doc.blocks.indexOf(b));
            }
        }
    }

    /** Cut, для которого node — последний по индексу ребёнок. */
    /**
     * Cut-блоки, которые заканчиваются на этом блоке: их {endcut} нужно
     * дописать в код. Для вложенных cut — изнутри наружу.
     * @param {object} node
     * @returns {object[]}
     */
    function cutsEndingAt(node) {
        if (!doc) return [];

        const cuts = [];
        for (const block of doc.blocks) {
            if (!block || block.type !== 'cut' || !Array.isArray(block.children)) continue;

            let leaf = block;
            while (leaf && leaf.type === 'cut' && Array.isArray(leaf.children) &&
                leaf.children.length) {
                leaf = leaf.children[leaf.children.length - 1];
            }

            if (leaf === node) cuts.push(block);
        }

        return cuts.sort((a, b) => doc.blocks.indexOf(b) - doc.blocks.indexOf(a));
    }

    /** Является ли candidate предком node (вложенные cut). */
    function isCutAncestor(candidate, node) {
        let current = parentCutOf(node);
        const seen = new Set();

        while (current && !seen.has(current)) {
            if (current === candidate) return true;
            seen.add(current);
            current = parentCutOf(current);
        }
        return false;
    }

    /**
     * Прокрутить doc-container к блоку; при необходимости раскрыть
     * все cut-предки (в том числе вложенные).
     * @returns {boolean} найден ли элемент
     */
    function scrollToBlock(number) {
        if (!doc || !containerEl) return false;

        const target = getBlock(number);
        if (!target) throw new Error('Блок ' + number + ' не найден');

        let node = target;
        let changed = false;
        const seen = new Set();

        while (true) {
            const parent = parentCutOf(node);
            if (!parent || seen.has(parent)) break;
            seen.add(parent);
            if (!expandedCuts.has(parent)) {
                expandedCuts.add(parent);
                changed = true;
            }
            node = parent;
        }

        if (changed) render();

        const el = containerEl.querySelector('[data-block="' + (Number(number) - 1) + '"]');
        if (!el) return false;

        const containerRect = containerEl.getBoundingClientRect();
        const rect = el.getBoundingClientRect();
        containerEl.scrollTop += rect.top - containerRect.top - 8;
        return true;
    }

    /**
     * Переместить блок.
     * @param {number} number — индекс перемещаемого блока (с 1)
     * @param {{kind:'start'|'end'|'between', after?:number, before?:number}} target
     * @returns {number} новый индекс блока
     */
    function moveBlock(number, target) {
        if (!doc) throw new Error('Нет открытого документа');

        const index = Number(number);
        if (!Number.isInteger(index) || index < 1 || index > doc.blocks.length) {
            throw new Error('Блок ' + number + ' не найден');
        }

        const block = doc.blocks[index - 1];
        const opt = target || {};
        let movedTo;

        if (opt.kind === 'start') {
            doc.blocks.splice(index - 1, 1);
            doc.blocks.unshift(block);
            movedTo = 1;
        } else if (opt.kind === 'end') {
            doc.blocks.splice(index - 1, 1);
            doc.blocks.push(block);
            movedTo = doc.blocks.length;
        } else if (opt.kind === 'between') {
            const after = Number(opt.after);
            const before = Number(opt.before);

            if (!Number.isInteger(after) || after < 1 || after > doc.blocks.length ||
                !Number.isInteger(before) || before < 1 || before > doc.blocks.length) {
                throw new Error('Блок для between не найден');
            }
            if (after === index || before === index) {
                throw new Error('Нельзя переместить блок относительно самого себя');
            }
            if (after === before) {
                throw new Error('Блоки для between должны быть разными');
            }
            if (Math.abs(after - before) !== 1) {
                throw new Error('Блоки для between должны быть соседними');
            }

            const beforeBlock = doc.blocks[before - 1];
            doc.blocks.splice(index - 1, 1);
            const position = doc.blocks.indexOf(beforeBlock);
            doc.blocks.splice(position, 0, block);
            movedTo = position + 1;
        } else {
            throw new Error('ошибка синтаксиса');
        }

        sortCutChildren();
        dirty = true;
        render();
        notify();
        return movedTo;
    }

    /**
     * .md-код блока для показа в строке команд. Для последнего ребёнка
     * cut в конец добавляется {% endcut %}.
     */
    function blockMarkdown(number) {
        const block = getBlock(number);
        if (!block) throw new Error('Блок ' + number + ' не найден');

        let code;
        switch (block.type) {
            case 'cut':
                code = '{% cut "**{blue}(' + String(block.title || '') + ')**" %}';
                break;
            case 'table':
            case 'note':
                code = MarkdownDoc.stringify({ blocks: [block] }).trimEnd();
                break;
            case 'image':
                code = '![' + String(block.alt || '') + '](' + String(block.src || '') + ')';
                break;
            case 'toc':
                code = '{% toc %}';
                break;
            default:
                code = String(block.text == null ? '' : block.text);
        }

        const closes = cutsEndingAt(block).map(() => '\n{% endcut %}').join('');
        return closes ? code + closes : code;
    }

    function requestBlockCode(index) {
        if (!doc || !containerEl) return;
        const block = doc.blocks[index];
        if (!block) return;

        containerEl.dispatchEvent(new CustomEvent('doc-block-code', {
            bubbles: true,
            detail: { index, code: blockMarkdown(index + 1) }
        }));
    }

    // ---------- команда add ----------

    function addTable(rows, options) {
        const opts = options || {};
        if (!doc) doc = MarkdownDoc.emptyDocument();
        const block = {
            type: 'table',
            header: opts.header !== false,
            rows: (Array.isArray(rows) ? rows : []).map(row =>
                (Array.isArray(row) ? row : []).map(cell => String(cell == null ? '' : cell)))
        };
        if (opts.source) block.source = opts.source;
        doc.blocks.push(block);
        dirty = true;
        render();
        notify();
        return block;
    }

    /**
     * Достать строки таблицы из JSON-файла excel.json / таблицы.
     * @param {object|Array} obj
     * @returns {Array<Array<string>>}
     */
    function rowsFromJson(obj) {
        if (typeof SchemaV2 !== 'undefined') obj = SchemaV2.normalize(obj);
        if (Array.isArray(obj)) {
            if (obj.length && Array.isArray(obj[0])) return obj;
            throw new Error('В JSON нет строк таблицы');
        }
        if (obj && Array.isArray(obj.rows)) return obj.rows;
        if (obj && Array.isArray(obj.sheets) && obj.sheets.length) {
            const sheet = obj.sheets[0];
            if (sheet && Array.isArray(sheet.data)) return sheet.data;
        }
        throw new Error('Неверный формат таблицы: ожидается { "sheets": [...] }');
    }

    /** Развернуть все cut документа (для экспорта). @returns {number} */
    function expandAllCuts() {
        if (!doc || !Array.isArray(doc.blocks)) return 0;

        let changed = 0;
        for (const block of doc.blocks) {
            if (block && block.type === 'cut' && !expandedCuts.has(block)) {
                expandedCuts.add(block);
                changed++;
            }
        }
        if (changed) render();
        return changed;
    }

    /**
     * Выполнить действие при полностью раскрытых cut, затем восстановить
     * прежнее состояние и перерисовать документ.
     */
    async function withAllCutsExpanded(callback) {
        const saved = new Set(expandedCuts);
        const changed = expandAllCuts();
        try {
            return await callback();
        } finally {
            expandedCuts.clear();
            saved.forEach(cut => expandedCuts.add(cut));
            if (changed) render();
        }
    }

    /** DOM-страницы текущего рендера (в порядке следования). */
    function getPageElements() {
        return pages.map(item => item.el).filter(el => el && el.isConnected);
    }

    /**
     * Режим «только просмотр»: текстовые блоки не редактируются.
     * Не путать с предпросмотром: там readOnly ставится временно и
     * восстанавливается в hidePreview.
     * @param {boolean} flag
     */
    function setReadOnly(flag) {
        const next = !!flag;
        if (next === readOnly) return;
        readOnly = next;
        if (doc) render();
    }

    function isReadOnly() {
        return readOnly;
    }

    return {
        PAGE,
        CONTENT_W,
        CONTENT_H,
        getPageWidth,
        getContentWidth,
        getZoom,
        setZoom,
        init,
        setDocument,
        setReadOnly,
        isReadOnly,
        showPreview,
        commitPreview,
        hidePreview,
        isPreview,
        getDocument,
        getBaseDir,
        hasDocument,
        hasChanges,
        ensureBlockIds,
        replaceBlocks,
        getDirtyBlocks,
        markSaved,
        setDirty,
        clear,
        render,
        addTable,
        rowsFromJson,
        addParagraphBlock,
        setBlockText,
        deleteBlocks,
        getBlockCount,
        getBlock,
        blockTypeName,
        setBlockType,
        setNoteSubtype,
        setBlockHeader,
        setTableRows,
        setImageBlock,
        assignCutChildren,
        scrollToBlock,
        moveBlock,
        blockMarkdown,
        serializeDocument,
        expandAllCuts,
        withAllCutsExpanded,
        getPageElements
    };
})();
