/**
 * MarkdownDoc — разбор markdown в JSON-модель документа.
 *
 * Модель документа:
 * {
 *   doc: true,
 *   version: 1,
 *   page: { width: 794, height: 1123, padding: 48 },
 *   blocks: [
 *     { type: 'heading',   level: 1..6, text },
 *     { type: 'paragraph', text },
 *     { type: 'quote',     text },
 *     { type: 'code',      lang, text },
 *     { type: 'list',      ordered, start, items: [{ text, level }] },
 *     { type: 'table',     header: true, rows: [[...]] },
 *     { type: 'image',     src, alt },
 *     { type: 'hr' }
 *   ]
 * }
 *
 * В text текстовых блоков хранится строчная markdown-разметка (**bold**,
 * *italic*, `code`, [ссылка](url)); блоки таблиц и изображений —
 * самостоятельные элементы модели.
 */
const MarkdownDoc = (() => {
    // A4 при 96 dpi.
    const PAGE = { width: 794, height: 1123, padding: 48 };
    const DOC_TYPES = ['document', 'markdown'];

    /**
     * Убрать артефакты из .md-кода: «&[», хвост ссылки «](...)» и обратные слэши.
     */
    /** Убрать артефакты разметки, не трогая обратные кавычки. */
    function stripArtifacts(value) {
        let text = String(value == null ? '' : value).replace(/&\[/g, '');

        // «](...)» удаляем только если это не хвост валидной ссылки/картинки
        text = text.replace(/\]\([^)]*\)/g, (match, offset, whole) => {
            let depth = 0;
            for (let i = 0; i < offset; i += 1) {
                if (whole[i] === '[') depth += 1;
                else if (whole[i] === ']' && depth > 0) depth -= 1;
            }
            return depth > 0 ? match : '';
        });

        return text.replace(/\\/g, '');
    }

    /**
     * Чистка для блоков кода: обратные кавычки — часть примера, их не трогаем.
     * @param {string} value
     * @returns {string}
     */
    function cleanCode(value) {
        return stripArtifacts(value);
    }

    function clean(value) {
        const text = stripArtifacts(value);

        // Чётное число обратных кавычек подряд ломает строчный код и выглядит
        // как «удвоение» при импорте. Оставляем ближайшее нечётное: 2 → 1, 4 → 3.
        return text.replace(/`{2,}/g, run =>
            '`'.repeat(run.length % 2 === 0 ? run.length - 1 : run.length));
    }

    /**
     * Почистить исходник построчно, не заходя внутрь fenced-кода:
     * в примерах кода серии обратных кавычек должны сохраняться.
     * @param {string} source
     * @returns {string}
     */
    function cleanSource(source) {
        const lines = String(source == null ? '' : source)
            .replace(/\r\n?/g, '\n')
            .split('\n');
        let fence = null;

        return lines.map(line => {
            if (fence) {
                if (new RegExp('^\\s*' + fence + '\\s*$').test(line)) fence = null;
                return line;
            }

            const open = RE_FENCE.exec(line);
            if (open) {
                fence = open[1];
                return line;
            }
            return clean(line);
        }).join('\n');
    }

    const RE_FENCE = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/;
    const RE_HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
    const RE_HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
    const RE_QUOTE = /^\s{0,3}>\s?(.*)$/;
    const RE_LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
    const RE_IMAGE = /^\s*!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+[^)]*)?\)\s*$/;
    const RE_TABLE_DELIM = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)+\|?\s*$/;
    const RE_CUT = /^\s*\{%\s*cut\s+(?:"([\s\S]*?)"|'([^']*)'|([^%]*?))\s*%\}/i;
    // Плоский cut сериализуется с маркером {endcut}; принимаем оба варианта
    const RE_ENDCUT = /^\s*(?:\{%\s*endcut\s*%\}|\{endcut\})\s*$/i;
    const RE_TOC = /^\s*\{%\s*toc\s*%\}\s*$/i;
    const RE_NOTE = /^\s*\{%\s*note\s+(info|tip)\s+(?:"([\s\S]*?)"|'([^']*)'|([^%]*?))\s*%\}/i;
    const RE_ENDNOTE = /^\s*\{%\s*endnote\s*%\}\s*$/i;

    function emptyDocument(type) {
        return {
            doc: true,
            version: 1,
            type: type === 'document' ? 'document' : 'markdown',
            page: Object.assign({}, PAGE),
            blocks: []
        };
    }

    /**
     * JSON-файл считается документом, если у него есть blocks
     * (таблицы excel.json хранят sheets и сюда не попадают).
     */
    function isDocument(obj) {
        return !!obj && typeof obj === 'object' &&
            !Array.isArray(obj) &&
            (DOC_TYPES.indexOf(obj.type) !== -1 ||
                obj.doc === true ||
                (Array.isArray(obj.blocks) && !obj.sheets));
    }

    function documentType(doc) {
        return doc && doc.type === 'document' ? 'document' : 'markdown';
    }

    function splitRow(line) {
        let text = String(line || '').trim();
        if (text.charAt(0) === '|') text = text.slice(1);
        if (text.charAt(text.length - 1) === '|') text = text.slice(0, -1);

        const cells = [];
        let current = '';
        let escaped = false;

        for (const ch of text) {
            if (escaped) {
                current += ch;
                escaped = false;
            } else if (ch === '\\') {
                escaped = true;
            } else if (ch === '|') {
                cells.push(current.trim());
                current = '';
            } else {
                current += ch;
            }
        }
        cells.push(current.trim());
        return cells;
    }

    function isTableStart(lines, index) {
        const head = lines[index];
        const delim = lines[index + 1];
        return !!head && head.indexOf('|') !== -1 &&
            !!delim && RE_TABLE_DELIM.test(delim);
    }

    const RE_YFM_BLOCK = /^\s*\{%\s*block([^%]*?)%\}\s*([\s\S]*?)\s*\{%\s*endblock\s*%\}\s*$/;

    // Ячейка YFM: содержимое может быть обёрнуто в {% block width=... padding=... %}
    function yfmCell(raw) {
        let text = String(raw == null ? '' : raw);
        let width = null;

        const block = RE_YFM_BLOCK.exec(text);
        if (block) {
            const match = /width\s*=\s*(\d+)/.exec(block[1]);
            if (match) width = Number(match[1]);
            text = block[2];
        }

        text = text
            .replace(/\{%\s*block[^%]*%\}/g, '')
            .replace(/\{%\s*endblock\s*%\}/g, '')
            .trim();

        return { text, width };
    }

    /**
     * YFM-таблица из wiki-agent:
     *   #| ... |# — границы; строки делятся строкой `||`, ячейки — строкой `|`.
     * @returns {{block: object, next: number}|null}
     */
    function parseYfmTable(lines, start) {
        let i = start + 1;
        const buffered = [];
        let closed = false;

        while (i < lines.length) {
            if (lines[i].trim() === '|#') {
                closed = true;
                i++;
                break;
            }
            buffered.push(lines[i]);
            i++;
        }
        if (!closed) return null;

        const segments = [];
        let current = [];
        for (const line of buffered) {
            if (line.trim() === '||') {
                if (current.length) segments.push(current);
                current = [];
            } else {
                current.push(line);
            }
        }
        if (current.length) segments.push(current);

        const rows = [];
        let widths = null;

        for (const segment of segments) {
            const cells = [];
            const cellWidths = [];
            let cell = [];

            const flush = () => {
                const info = yfmCell(cell.join('\n'));
                cells.push(info.text);
                cellWidths.push(info.width);
                cell = [];
            };

            for (const line of segment) {
                if (line.trim() === '|') flush();
                else cell.push(line);
            }
            if (cell.length) flush();

            if (!cells.length) continue;
            if (cells.every(text => !text.trim())) continue;

            if (!rows.length && cellWidths.some(width => width != null)) {
                widths = cellWidths;
            }
            rows.push(cells);
        }

        if (!rows.length) return null;

        const block = { type: 'table', header: true, rows, rich: true };
        if (widths) block.widths = widths;
        return { block, next: i };
    }

    function parseHtmlImage(line) {
        const trimmed = String(line || '').trim();
        if (!/^<img\b/i.test(trimmed)) return null;

        const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(trimmed);
        if (!src) return null;
        const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(trimmed);

        return { src: src[1], alt: alt ? alt[1] : '' };
    }

    function isBlockStart(lines, index) {
        const line = lines[index];
        if (line == null) return true;
        if (RE_FENCE.test(line) || RE_HEADING.test(line) || RE_HR.test(line) ||
            RE_QUOTE.test(line) || RE_LIST.test(line) || RE_IMAGE.test(line) ||
            RE_CUT.test(line) || RE_TOC.test(line) || RE_NOTE.test(line) ||
            parseHtmlImage(line)) {
            return true;
        }
        return isTableStart(lines, index);
    }

    function cutTitle(match) {
        return String(match[1] != null ? match[1] :
            match[2] != null ? match[2] : match[3] || '').trim();
    }

    // В .md заголовок cut оформляется цветом: "**{blue}(...) **"
    function plainCutTitle(value) {
        const wrapped = /^\*\*\{blue\}\(([\s\S]*)\)\*\*$/.exec(String(value || '').trim());
        return wrapped ? wrapped[1] : String(value || '').trim();
    }

    function cutTitleToMarkdown(value) {
        return '**{blue}(' + String(value || '') + ')**';
    }

    function parseNote(lines, start) {
        const match = RE_NOTE.exec(lines[start]);
        if (!match) return null;

        const kind = match[1].toLowerCase();
        const title = String(match[2] != null ? match[2] :
            match[3] != null ? match[3] : match[4] || '').trim();
        const body = [];
        let depth = 1;
        let i = start + 1;

        const rest = String(lines[start]).slice(match[0].length).trim();
        if (rest) {
            // Закрытие может быть на той же строке
            const inlineEnd = /\{%\s*endnote\s*%\}/i.exec(rest);
            if (inlineEnd) {
                const inlineText = rest.slice(0, inlineEnd.index).trim();
                if (inlineText) body.push(inlineText);
                return {
                    block: {
                        type: 'note',
                        kind,
                        title,
                        text: body.join('\n').trim()
                    },
                    next: start + 1
                };
            }
            body.push(rest);
        }

        while (i < lines.length) {
            if (RE_NOTE.test(lines[i])) {
                depth++;
                body.push(lines[i]);
                i++;
                continue;
            }
            if (RE_ENDNOTE.test(lines[i])) {
                depth--;
                i++;
                if (depth === 0) break;
                body.push(lines[i - 1]);
                continue;
            }
            body.push(lines[i]);
            i++;
        }

        return {
            block: {
                type: 'note',
                kind,
                title,
                text: body.join('\n').trim()
            },
            next: i
        };
    }

    function parseCut(lines, start, options) {
        const match = RE_CUT.exec(lines[start]);
        if (!match) return null;

        const title = plainCutTitle(cutTitle(match));
        const body = [];
        let depth = 1;
        let i = start + 1;

        const rest = String(lines[start]).slice(match[0].length).trim();
        if (rest) body.push(rest);

        while (i < lines.length) {
            if (RE_CUT.test(lines[i])) {
                depth++;
                body.push(lines[i]);
                i++;
                continue;
            }
            if (RE_ENDCUT.test(lines[i])) {
                depth--;
                i++;
                if (depth === 0) break;
                body.push(lines[i - 1]);
                continue;
            }
            body.push(lines[i]);
            i++;
        }

        // Без flatten: иначе дети вложенного cut поднимутся на уровень внешнего
        // и перестанут быть его потомками. Плоское представление строит
        // только верхний parse.
        const inner = parse(body.join('\n'), Object.assign({}, options, { flatten: false }));
        return { block: { type: 'cut', title, blocks: inner.blocks }, next: i };
    }

    /**
     * Развернуть вложенные cut в плоскую модель: содержимое cut становится
     * отдельными блоками сразу после него, а cut.children ссылается на них.
     * Так загруженный .md ведёт себя как документ, созданный в редакторе.
     */
    function flattenCuts(blocks) {
        const flat = [];
        const direct = [];

        for (const block of blocks || []) {
            if (block && block.type === 'cut' && Array.isArray(block.blocks)) {
                const inner = flattenCuts(block.blocks);
                block.children = inner.direct;
                delete block.blocks;
                flat.push(block);
                direct.push(block);
                flat.push(...inner.flat);
            } else {
                flat.push(block);
                direct.push(block);
            }
        }

        return { flat, direct };
    }

    /**
     * Разобрать текстовый фрагмент (без структур table/cut/note/img)
     * в под-блоки markdown: heading/paragraph/list/quote/code/hr.
     * @param {string} source
     * @returns {Array<object>}
     */
    function parseTextContent(source) {
        const lines = cleanSource(source)
            .split('\n');
        const blocks = [];
        let i = 0;

        while (i < lines.length) {
            const line = lines[i];
            if (!line.trim()) {
                i++;
                continue;
            }

            const fence = RE_FENCE.exec(line);
            if (fence) {
                const marker = fence[1];
                const lang = fence[2] || '';
                const body = [];
                i++;
                while (i < lines.length &&
                    !new RegExp('^\\s*' + marker + '\\s*$').test(lines[i])) {
                    body.push(lines[i]);
                    i++;
                }
                if (i < lines.length) i++;
                blocks.push({ type: 'code', lang, text: body.join('\n') });
                continue;
            }

            const heading = RE_HEADING.exec(line);
            if (heading) {
                let text = heading[2].trim();
                const terminator = text.indexOf('\\.');
                if (terminator !== -1) text = text.slice(0, terminator).trim();
                blocks.push({ type: 'heading', level: heading[1].length, text });
                i++;
                continue;
            }

            if (RE_HR.test(line)) {
                blocks.push({ type: 'hr' });
                i++;
                continue;
            }

            if (RE_QUOTE.test(line)) {
                const body = [];
                while (i < lines.length && RE_QUOTE.test(lines[i])) {
                    body.push(RE_QUOTE.exec(lines[i])[1]);
                    i++;
                }
                blocks.push({ type: 'quote', text: body.join('\n') });
                continue;
            }

            const listMatch = RE_LIST.exec(line);
            if (listMatch) {
                const ordered = /\d/.test(listMatch[2]);
                const startMatch = /^(\d+)/.exec(listMatch[2]);
                const start = startMatch ? Number(startMatch[1]) : 1;
                const items = [];

                while (i < lines.length) {
                    const item = RE_LIST.exec(lines[i]);
                    if (!item || /\d/.test(item[2]) !== ordered) break;
                    items.push({
                        text: item[3].trim(),
                        level: Math.floor(item[1].replace(/\t/g, '    ').length / 2)
                    });
                    i++;
                }
                blocks.push({ type: 'list', ordered, start, items });
                continue;
            }

            const body = [];
            while (i < lines.length && lines[i].trim() &&
                !RE_FENCE.test(lines[i]) && !RE_HEADING.test(lines[i]) &&
                !RE_HR.test(lines[i]) && !RE_QUOTE.test(lines[i]) &&
                !RE_LIST.test(lines[i])) {
                body.push(lines[i].trim());
                i++;
            }
            if (!body.length) {
                body.push(String(lines[i] || '').trim());
                i++;
            }
            blocks.push({ type: 'paragraph', text: body.join('\n') });
        }

        return blocks;
    }

    /**
     * Развернуть текстовые блоки в под-блоки markdown для экспорта
     * (DOCX/PDF): заголовки, списки, цитаты, код.
     */
    function expandTextBlocks(blocks) {
        const out = [];

        for (const block of blocks || []) {
            if (!block || typeof block !== 'object') continue;

            if (block.type === 'paragraph') {
                const subs = parseTextContent(String(block.text == null ? '' : block.text));
                const rich = subs.length > 1 ||
                    (subs.length === 1 && subs[0].type !== 'paragraph');
                if (rich) {
                    out.push(...subs);
                    continue;
                }
            }
            out.push(block);
        }

        return out;
    }

    /**
     * Разобрать markdown в документ.
     * @param {string} source
     * @returns {object}
     */
    function parse(source, options) {
        const opts = options || {};
        const type = opts.type === 'document' ? 'document' : 'markdown';
        const text = cleanSource(String(source == null ? '' : source).replace(/^\uFEFF/, ''));
        const lines = text.split('\n');
        const blocks = [];

        let i = 0;
        let fence = null;
        let textLines = [];

        const flushText = () => {
            while (textLines.length && !textLines[0].trim()) textLines.shift();
            while (textLines.length && !textLines[textLines.length - 1].trim()) textLines.pop();
            if (textLines.length) {
                blocks.push({ type: 'paragraph', text: textLines.join('\n') });
            }
            textLines = [];
        };

        while (i < lines.length) {
            const line = lines[i];

            // Внутри code fence структурные блоки не распознаём
            if (fence) {
                textLines.push(line);
                if (new RegExp('^\\s*' + fence + '\\s*$').test(line)) fence = null;
                i++;
                continue;
            }

            const openFence = RE_FENCE.exec(line);
            if (openFence) {
                fence = openFence[1];
                textLines.push(line);
                i++;
                continue;
            }

            // Одиночные обёртки {% block ... %} / {% endblock %} не показываем
            if (/^\s*\{%\s*block[^%]*%\}\s*$/.test(line) ||
                /^\s*\{%\s*endblock\s*%\}\s*$/.test(line)) {
                i++;
                continue;
            }

            if (RE_TOC.test(line)) {
                flushText();
                blocks.push({ type: 'toc' });
                i++;
                continue;
            }

            if (RE_CUT.test(line)) {
                const cut = parseCut(lines, i, { type });
                if (cut) {
                    flushText();
                    blocks.push(cut.block);
                    i = cut.next;
                    continue;
                }
            }

            if (RE_NOTE.test(line)) {
                const note = parseNote(lines, i);
                if (note) {
                    flushText();
                    blocks.push(note.block);
                    i = note.next;
                    continue;
                }
            }

            if (line.trim().startsWith('#|')) {
                const yfm = parseYfmTable(lines, i);
                if (yfm) {
                    flushText();
                    blocks.push(yfm.block);
                    i = yfm.next;
                    continue;
                }
            }

            if (isTableStart(lines, i)) {
                flushText();
                const header = splitRow(lines[i]);
                i += 2;
                const rows = [header];
                while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1 &&
                    !RE_FENCE.test(lines[i])) {
                    const cells = splitRow(lines[i]);
                    while (cells.length < header.length) cells.push('');
                    rows.push(cells.slice(0, header.length));
                    i++;
                }
                blocks.push({ type: 'table', header: true, rows, rich: true });
                continue;
            }

            const image = RE_IMAGE.exec(line);
            if (image) {
                flushText();
                blocks.push({ type: 'image', alt: image[1], src: image[2] });
                i++;
                continue;
            }

            const htmlImage = parseHtmlImage(line);
            if (htmlImage) {
                flushText();
                blocks.push({ type: 'image', alt: htmlImage.alt, src: htmlImage.src });
                i++;
                continue;
            }

            // Закрывающие маркеры структур вне самих структур пропускаем
            if (RE_ENDCUT.test(line) || RE_ENDNOTE.test(line)) {
                i++;
                continue;
            }

            textLines.push(line);
            i++;
        }

        flushText();

        return {
            doc: true,
            version: 1,
            type,
            page: Object.assign({}, PAGE),
            blocks: opts.flatten === false ? blocks : flattenCuts(blocks).flat
        };
    }

    // ---------- строчная разметка → HTML для отображения ----------

    function escapeHtml(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeUrl(value) {
        const url = String(value || '').trim();
        if (/^(https?:\/\/|mailto:|tel:|#|\/|\.{1,2}\/)/i.test(url)) return url;
        return '#';
    }

    /**
     * Превратить строчный markdown в безопасный HTML.
     * @param {string} value
     * @returns {string}
     */
    const COLORS = {
        green: '#2e7d32', red: '#c62828', yellow: '#f9a825', blue: '#007fff',
        grey: '#616161', gray: '#616161', orange: '#ef6c00', purple: '#6a1b9a',
        black: '#000000'
    };

    function renderInline(value) {
        // В исходниках wiki встречается &nbsp; — показываем его пробелом
        let source = escapeHtml(String(value == null ? '' : value)
            .replace(/&nbsp;/g, '\u00A0'));

        // {green}(текст) — цветной текст вики
        source = source.replace(/\{([a-zа-я]+)\}\(([^)]*)\)/gi, (match, name, text) => {
            const color = COLORS[String(name).toLowerCase()];
            return color ? '<span style="color:' + color + '">' + text + '</span>' : match;
        });

        // Порядок альтернатив важен: *** до **, код — отдельно.
        const re = /\[([^\]]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*\*([^*]+)\*\*\*|==([^=]+)==|~~([^~]+)~~|##([^#\n]+)##|\+\+([^+]+)\+\+|\*\*([^*]+)\*\*|\*([^*\n]+)\*/g;
        let html = '';
        let last = 0;
        let match;

        while ((match = re.exec(source))) {
            html += source.slice(last, match.index);

            if (match[2] != null) {
                html += '<a href="' + escapeHtml(safeUrl(match[2])) +
                    '" target="_blank" rel="noopener">' + match[1] + '</a>';
            } else if (match[3] != null) {
                html += '<code>' + match[3] + '</code>';
            } else if (match[4] != null) {
                html += '<em>' + match[4] + '</em>';
            } else if (match[5] != null) {
                html += '<mark>' + match[5] + '</mark>';
            } else if (match[6] != null) {
                html += '<del>' + match[6] + '</del>';
            } else if (match[7] != null) {
                html += '<code>' + match[7] + '</code>';
            } else if (match[8] != null) {
                html += '<u>' + match[8] + '</u>';
            } else if (match[9] != null) {
                html += '<strong>' + match[9] + '</strong>';
            } else if (match[10] != null) {
                html += '<em>' + match[10] + '</em>';
            }

            last = re.lastIndex;
        }

        html += source.slice(last);
        // Подчёркивания — часть идентификаторов, курсивом не считаем
        return html.replace(/\n/g, '<br>');
    }

    /**
     * JSON-документ → markdown.
     * @param {object} doc
     * @returns {string}
     */
    function stringify(doc) {
        const blocks = (doc && Array.isArray(doc.blocks)) ? doc.blocks : [];
        const out = [];

        // Плоский cut: {endcut} дописывается после последнего вложенного блока.
        // Вложенные блоки уже лежат в общем списке, поэтому идём по нему один
        // раз; на одном листе может закрываться несколько cut — изнутри наружу
        // (внутренний идёт позже в списке, поэтому сортируем по индексу вниз).
        const closes = new Map();
        const order = new Map();
        blocks.forEach((block, index) => order.set(block, index));

        for (const block of blocks) {
            if (!block || block.type !== 'cut' || !Array.isArray(block.children)) continue;

            let leaf = block;
            while (leaf && leaf.type === 'cut' && Array.isArray(leaf.children) &&
                leaf.children.length) {
                leaf = leaf.children[leaf.children.length - 1];
            }

            const pending = closes.get(leaf) || [];
            pending.push(block);
            closes.set(leaf, pending);
        }

        for (const block of blocks) {
            if (!block || typeof block !== 'object') continue;
            const before = out.length;

            switch (block.type) {
                case 'heading': {
                    const level = Math.min(6, Math.max(1, Number(block.level) || 1));
                    out.push('#'.repeat(level) + ' ' + clean(block.text));
                    break;
                }
                case 'paragraph': {
                    // Текст может содержать fenced-код: внутри него кавычки не трогаем
                    const text = cleanSource(block.text);
                    if (text) out.push(text);
                    break;
                }
                case 'quote':
                    out.push(clean(block.text)
                        .split('\n').map(line => '> ' + line).join('\n'));
                    break;
                case 'code':
                    out.push('```' + (block.lang || '') + '\n' +
                        cleanCode(block.text) + '\n```');
                    break;
                case 'list': {
                    const items = Array.isArray(block.items) ? block.items : [];
                    const lines = items.map((item, i) => {
                        const level = Math.max(0, Number(item.level) || 0);
                        const marker = block.ordered
                            ? ((Number(block.start) || 1) + i) + '. '
                            : '- ';
                        return '  '.repeat(level) + marker + clean(item.text);
                    });
                    if (lines.length) out.push(lines.join('\n'));
                    break;
                }
                case 'table': {
                    const rows = (Array.isArray(block.rows) ? block.rows : [])
                        .map(row => (Array.isArray(row) ? row : [])
                            .map(cell => clean(cell)));
                    if (!rows.length) break;

                    const cols = rows.reduce((max, row) => Math.max(max, row.length), 0);
                    const normalized = rows.map(row => {
                        const copy = row.slice(0, cols);
                        while (copy.length < cols) copy.push('');
                        return copy;
                    });
                    const cellText = value => value.replace(/\|/g, '\\|').replace(/\n/g, ' ');
                    const lines = [
                        '| ' + normalized[0].map(cellText).join(' | ') + ' |',
                        '| ' + normalized[0].map(() => '---').join(' | ') + ' |'
                    ];
                    for (let r = 1; r < normalized.length; r++) {
                        lines.push('| ' + normalized[r].map(cellText).join(' | ') + ' |');
                    }
                    out.push(lines.join('\n'));
                    break;
                }
                case 'image':
                    out.push('![' + clean(block.alt) + '](' + String(block.src || '') + ')');
                    break;
                case 'cut': {
                    const header = '{% cut "' +
                        cutTitleToMarkdown(clean(block.title)) + '" %}';
                    if (Array.isArray(block.children)) {
                        // Дети — отдельные блоки в общем списке
                        out.push(header);
                        break;
                    }
                    const inner = stringify({ blocks: block.blocks || [] }).trimEnd();
                    out.push(header + '\n\n' + inner + '\n\n{% endcut %}');
                    break;
                }
                case 'note':
                    out.push('{% note ' + (block.kind || 'info') + ' "' +
                        clean(block.title) + '" %}\n\n' +
                        clean(block.text) + '\n\n{% endnote %}');
                    break;
                case 'toc':
                    out.push('{% toc %}');
                    break;
                case 'hr':
                    out.push('---');
                    break;
                default:
                    if (block.text) out.push(clean(block.text));
            }

            const toClose = closes.get(block);
            if (toClose) {
                toClose.sort((a, b) => (order.get(b) || 0) - (order.get(a) || 0));
                toClose.forEach(() => {
                    if (out.length > before) out[out.length - 1] += '\n{% endcut %}';
                    else out.push('{% endcut %}');
                });
            }
        }

        return out.join('\n\n') + '\n';
    }

    /**
     * Первая markdown-таблица из текста.
     * @param {string} text
     * @returns {{rows: Array<Array<string>>, rich: boolean}|null}
     */
    function firstTable(text) {
        const source = String(text == null ? '' : text);
        if (source.indexOf('|') === -1) return null;

        let parsed;
        try {
            parsed = parse(source, { type: 'markdown' });
        } catch (e) {
            return null;
        }
        const table = (parsed.blocks || []).find(block => block.type === 'table');
        if (!table || !Array.isArray(table.rows) || !table.rows.length) return null;
        return { rows: table.rows, rich: table.rich !== false };
    }

    return {
        PAGE,
        DOC_TYPES,
        clean,
        cleanCode,
        parse,
        parseTextContent,
        expandTextBlocks,
        stringify,
        firstTable,
        isDocument,
        documentType,
        emptyDocument,
        renderInline,
        escapeHtml
    };
})();
