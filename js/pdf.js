/**
 * PdfConverter — JSON-документ → PDF без внешних библиотек.
 *
 * Используется vendor/DejaVuSans.ttf (свободная лицензия, см.
 * vendor/DejaVuSans.LICENSE.txt): шрифт встраивается как FontFile2,
 * текст кодируется Identity-H (CID = GID), поэтому кириллица работает.
 *
 * Разметка страниц: A4 595.28×841.89 pt, поля 36 pt (48 px при 96 dpi).
 * Поддержаны заголовки, абзацы, списки, код, цитаты, таблицы с переносом
 * строк и повтором шапки, разделители; изображения — текстовой подписью.
 */
const PdfConverter = (() => {
    const PAGE_W = 595.28;
    const PAGE_H = 841.89;
    const MARGIN = 36;
    const CONTENT_W = PAGE_W - MARGIN * 2;
    const CONTENT_H = PAGE_H - MARGIN * 2;
    const BASE_FONT = 10.5; // 14 px × 0.75
    const HEADING = { 1: 21, 2: 16.5, 3: 13.5, 4: 12, 5: 10.5, 6: 9.75 };
    // Цвета из «Макеты PDF.drawio»: фон #dae8fc / #d5e8d4, иконка #0066CC / #009900
    const NOTE_STYLES = {
        info: { bg: '0.855 0.910 0.988', icon: '0.000 0.400 0.800', title: '0.082 0.396 0.753' },
        tip: { bg: '0.835 0.910 0.831', icon: '0.000 0.600 0.000', title: '0.180 0.490 0.196' }
    };
    const CUT_TITLE_COLOR = '0.000 0.498 1.000'; // #007fff из макета
    const CUT_ARROW_COLOR = '0.302 0.302 0.302'; // #4D4D4D
    const TABLE_PAD = 4.5;

    const encoder = new TextEncoder();

    const fontCaches = new Map();

    function concat(parts) {
        const total = parts.reduce((sum, part) => sum + part.length, 0);
        const out = new Uint8Array(total);
        let offset = 0;
        for (const part of parts) {
            out.set(part, offset);
            offset += part.length;
        }
        return out;
    }

    // ---------- TrueType ----------

    function parseTtf(buffer) {
        const data = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

        const numTables = view.getUint16(4);
        const tables = {};
        for (let i = 0; i < numTables; i++) {
            const off = 12 + i * 16;
            const tag = String.fromCharCode(data[off], data[off + 1], data[off + 2], data[off + 3]);
            tables[tag] = {
                offset: view.getUint32(off + 8),
                length: view.getUint32(off + 12)
            };
        }

        if (!tables.head || !tables.hhea || !tables.hmtx || !tables.maxp || !tables.cmap) {
            throw new Error('PDF: в шрифте нет нужных таблиц');
        }

        const head = tables.head.offset;
        const hhea = tables.hhea.offset;
        const maxp = tables.maxp.offset;
        const hmtx = tables.hmtx.offset;

        const unitsPerEm = view.getUint16(head + 18);
        const numGlyphs = view.getUint16(maxp + 4);
        const numberOfHMetrics = view.getUint16(hhea + 34);
        const ascender = view.getInt16(hhea + 4) / unitsPerEm;
        const descender = view.getInt16(hhea + 6) / unitsPerEm;

        const widths = new Array(numGlyphs);
        let lastWidth = 0;
        for (let i = 0; i < numGlyphs; i++) {
            if (i < numberOfHMetrics) lastWidth = view.getUint16(hmtx + i * 4);
            widths[i] = lastWidth * 1000 / unitsPerEm;
        }

        const cmapTable = tables.cmap.offset;
        const cmapCount = view.getUint16(cmapTable + 2);
        let cmapOff = null;

        for (let i = 0; i < cmapCount; i++) {
            const rec = cmapTable + 4 + i * 8;
            const platform = view.getUint16(rec);
            const encoding = view.getUint16(rec + 2);
            const off = cmapTable + view.getUint32(rec + 4);
            const format = view.getUint16(off);
            if (format === 4 && ((platform === 3 && encoding === 1) || platform === 0)) {
                cmapOff = off;
                break;
            }
        }

        const glyphMap = new Map();
        function glyphFor(code) {
            if (glyphMap.has(code)) return glyphMap.get(code);
            let gid = 0;

            if (cmapOff != null && code >= 0 && code <= 0xFFFF) {
                const segCount = view.getUint16(cmapOff + 6) / 2;
                const endBase = cmapOff + 14;
                const startBase = endBase + segCount * 2 + 2;
                const deltaBase = startBase + segCount * 2;
                const rangeBase = deltaBase + segCount * 2;

                for (let s = 0; s < segCount; s++) {
                    const end = view.getUint16(endBase + s * 2);
                    if (end < code) continue;

                    const start = view.getUint16(startBase + s * 2);
                    if (start > code) break;

                    const delta = view.getInt16(deltaBase + s * 2);
                    const rangeOffset = view.getUint16(rangeBase + s * 2);

                    if (rangeOffset === 0) {
                        gid = (code + delta) & 0xFFFF;
                    } else {
                        const addr = rangeBase + s * 2 + rangeOffset + 2 * (code - start);
                        gid = view.getUint16(addr);
                        if (gid !== 0) gid = (gid + delta) & 0xFFFF;
                    }
                    break;
                }
            }

            glyphMap.set(code, gid);
            return gid;
        }

        return {
            data,
            widths,
            unitsPerEm,
            ascender,
            descender,
            glyphFor,
            widthOf(code) {
                return widths[glyphFor(code)] || 0;
            },
            textWidth(text, size) {
                let width = 0;
                for (const ch of String(text)) width += this.widthOf(ch.codePointAt(0));
                return width * size / 1000;
            }
        };
    }

    async function loadFont(url) {
        const target = url || 'vendor/DejaVuSans.ttf';
        if (fontCaches.has(target)) return fontCaches.get(target);

        const res = await fetch(target, { cache: 'force-cache' });
        if (!res.ok) throw new Error('PDF: не удалось загрузить шрифт ' + target);
        const parsed = parseTtf(await res.arrayBuffer());
        fontCaches.set(target, parsed);
        return parsed;
    }

    async function loadFonts(options) {
        const opts = options || {};
        return {
            regular: await loadFont(opts.fontUrl || 'vendor/DejaVuSans.ttf'),
            mono: await loadFont(opts.monoUrl || 'vendor/DejaVuSansMono.ttf')
        };
    }

    // ---------- разметка ----------

    function inlineText(text) {
        return String(text == null ? '' : text)
            .replace(/\{[a-zа-я]+\}\(([^)]*)\)/gi, '$1')
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
            .replace(/\*\*([^*]+)\*\*/g, '$1')
            .replace(/~~([^~]+)~~/g, '$1')
            .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
            .replace(/`([^`]+)`/g, '$1')
            .replace(/&nbsp;/g, ' ');
    }

    function layout(doc, fonts) {
        const regular = fonts.regular;
        const mono = fonts.mono;
        const pages = [];
        const used = { F1: new Map(), F2: new Map() }; // gid → code
        let page = null;
        let cursorY = 0;

        function newPage() {
            page = [];
            pages.push(page);
            cursorY = PAGE_H - MARGIN;
        }

        function ensure(height) {
            if (!page) newPage();
            if (cursorY - height < MARGIN && page.length) newPage();
        }

        function fontFor(key) {
            return key === 'F2' ? mono : regular;
        }

        function encode(text, key) {
            const font = fontFor(key);
            const map = used[key] || used.F1;
            let hex = '';
            for (const ch of String(text)) {
                let code = ch.codePointAt(0);
                let gid = font.glyphFor(code);
                if (!gid) {
                    code = 63; // ?
                    gid = font.glyphFor(63);
                }
                if (!gid) continue;
                map.set(gid, code);
                hex += gid.toString(16).padStart(4, '0');
            }
            return hex;
        }

        function drawText(x, baseline, text, size, gray, key) {
            const fontKey = key === 'F2' ? 'F2' : 'F1';
            const hex = encode(text, fontKey);
            if (!hex) return;
            page.push('BT /' + fontKey + ' ' + size.toFixed(2) + ' Tf ' +
                (gray ? '0.28 0.31 0.33' : '0.05 0.05 0.05') + ' rg 1 0 0 1 ' +
                x.toFixed(2) + ' ' + baseline.toFixed(2) + ' Tm <' + hex + '> Tj ET');
        }

        function wrap(text, size, maxWidth, key) {
            const font = fontFor(key);
            const lines = [];
            for (const raw of String(text == null ? '' : text).split('\n')) {
                if (!raw) {
                    lines.push('');
                    continue;
                }

                let line = '';
                for (const word of raw.split(' ')) {
                    const candidate = line ? line + ' ' + word : word;
                    if (font.textWidth(candidate, size) <= maxWidth) {
                        line = candidate;
                        continue;
                    }

                    if (line) lines.push(line);
                    if (font.textWidth(word, size) > maxWidth) {
                        let chunk = '';
                        for (const ch of word) {
                            if (chunk && font.textWidth(chunk + ch, size) > maxWidth) {
                                lines.push(chunk);
                                chunk = ch;
                            } else {
                                chunk += ch;
                            }
                        }
                        line = chunk;
                    } else {
                        line = word;
                    }
                }
                if (line || !lines.length) lines.push(line);
            }
            return lines.length ? lines : [''];
        }

        function inlineRuns(text) {
            const source = String(text == null ? '' : text);
            const runs = [];
            const re = /\*\*\*([^*]+)\*\*\*|==([^=]+)==|~~([^~]+)~~|##([^#\n]+)##|\+\+([^+]+)\+\+|`([^`\n]+)`|\*\*([^*]+)\*\*|\*([^*\n]+)\*/g;
            let last = 0;
            let match;

            const pushPlain = value => {
                if (!value) return;
                const plain = inlineText(value);
                if (plain) runs.push({ text: plain });
            };

            while ((match = re.exec(source))) {
                pushPlain(source.slice(last, match.index));
                if (match[1] != null) runs.push({ text: match[1], italic: true });
                else if (match[2] != null) runs.push({ text: match[2], highlight: true });
                else if (match[3] != null) runs.push({ text: match[3], strike: true });
                else if (match[4] != null) runs.push({ text: match[4], code: true });
                else if (match[5] != null) runs.push({ text: match[5], underline: true });
                else if (match[6] != null) runs.push({ text: match[6], code: true });
                else if (match[7] != null) runs.push({ text: match[7], bold: true });
                else if (match[8] != null) runs.push({ text: match[8], italic: true });
                last = re.lastIndex;
            }
            pushPlain(source.slice(last));

            if (!runs.length) runs.push({ text: '' });
            return runs;
        }

        function measureRuns(runs, size) {
            let width = 0;
            for (const run of runs) {
                const runFont = run.code ? mono : regular;
                width += runFont.textWidth(run.text, size);
            }
            return width;
        }

        function wrapRuns(runs, size, maxWidth) {
            const tokens = [];
            for (const run of runs) {
                for (const part of run.text.split(/(\s+)/)) {
                    if (part) tokens.push(Object.assign({}, run, { text: part }));
                }
            }

            const lines = [];
            let line = [];
            let width = 0;

            const tokenWidth = token => (token.code ? mono : regular).textWidth(token.text, size);

            const pushLine = () => {
                while (line.length && !line[line.length - 1].text.trim()) {
                    width -= tokenWidth(line.pop());
                }
                lines.push(line);
                line = [];
                width = 0;
            };

            for (const token of tokens) {
                const tw = tokenWidth(token);

                if (!line.length && !token.text.trim()) continue;
                if (line.length && width + tw > maxWidth) {
                    pushLine();
                    if (!token.text.trim()) continue;
                }

                if (tw > maxWidth) {
                    let chunk = '';
                    let chunkWidth = 0;
                    for (const ch of token.text) {
                        const cw = (token.code ? mono : regular).textWidth(ch, size);
                        if (chunk && chunkWidth + cw > maxWidth) {
                            line.push(Object.assign({}, token, { text: chunk }));
                            pushLine();
                            chunk = '';
                            chunkWidth = 0;
                        }
                        chunk += ch;
                        chunkWidth += cw;
                    }
                    if (chunk) {
                        line.push(Object.assign({}, token, { text: chunk }));
                        width += chunkWidth;
                    }
                    continue;
                }

                line.push(token);
                width += tw;
            }

            if (line.length) pushLine();
            if (!lines.length) lines.push([{ text: '', code: false }]);
            return lines;
        }

        function drawToken(x, baseline, token, size, gray) {
            const fontKey = token.code ? 'F2' : 'F1';
            const runFont = token.code ? mono : regular;
            const width = runFont.textWidth(token.text, size);
            const hex = encode(token.text, fontKey);
            if (!hex) return width;

            const color = token.color || (gray ? '0.28 0.31 0.33' : '0.05 0.05 0.05');
            const matrix = token.italic ? '1 0 0.2 1' : '1 0 0 1';
            const bold = token.bold ? '2 Tr 0.25 w ' : '';

            page.push('BT /' + fontKey + ' ' + size.toFixed(2) + ' Tf ' + color +
                ' rg ' + bold + matrix + ' ' + x.toFixed(2) + ' ' +
                baseline.toFixed(2) + ' Tm <' + hex + '> Tj' +
                (token.bold ? ' 0 Tr' : '') + ' ET');

            if (token.underline || token.strike) {
                const lineY = token.underline ? baseline - size * 0.12 : baseline + size * 0.28;
                page.push('q 0.5 w ' + color + ' RG ' + x.toFixed(2) + ' ' +
                    lineY.toFixed(2) + ' m ' + (x + width).toFixed(2) + ' ' +
                    lineY.toFixed(2) + ' l S Q');
            }

            return width;
        }

        function drawRuns(line, x, baseline, size, gray) {
            let cursor = x;

            for (const token of line) {
                const runFont = token.code ? mono : regular;
                const width = runFont.textWidth(token.text, size);

                // Фон выделения/кода выровнен по метрикам шрифта DejaVu:
                // ascender 0.928 em, descender -0.236 em. Раньше прямоугольник
                // стоял на 0.75 em ниже baseline и уезжал под текст.
                const markBottom = baseline - size * 0.24;
                const markHeight = size * 1.16;

                if (token.highlight && token.text) {
                    page.push('q 1 1 0 rg ' + cursor.toFixed(2) + ' ' +
                        markBottom.toFixed(2) + ' ' + width.toFixed(2) + ' ' +
                        markHeight.toFixed(2) + ' re f Q');
                }

                if (token.code && token.text) {
                    page.push('q 0.902 0.914 0.933 rg ' + cursor.toFixed(2) + ' ' +
                        markBottom.toFixed(2) + ' ' +
                        (width + 1).toFixed(2) + ' ' + markHeight.toFixed(2) + ' re f Q');
                }

                drawToken(cursor, baseline, token, size, gray);
                cursor += width;
            }
        }

        function paragraph(text, options) {
            const opts = options || {};
            const size = opts.size || BASE_FONT;
            const indent = opts.indent || 0;
            const lineHeight = size * (opts.lineHeight || 1.5);

            // Текст целиком в обратных кавычках — блок кода
            const codeOnly = /^\s*`([\s\S]*?)`\s*$/.exec(String(text == null ? '' : text));
            if (codeOnly) {
                code(codeOnly[1]);
                return;
            }

            const runs = inlineRuns(text);
            const lines = wrapRuns(runs, size, CONTENT_W - indent);

            lines.forEach((line, index) => {
                ensure(lineHeight);
                const baseline = cursorY - size * 0.8;
                if (opts.prefix && index === 0) {
                    drawText(MARGIN + indent - opts.prefixWidth, baseline, opts.prefix, size, opts.gray, 'F1');
                }
                drawRuns(line, MARGIN + indent, baseline, size, opts.gray);
                cursorY -= lineHeight;
            });

            if (opts.after != null) cursorY -= opts.after;
        }

        function quote(text) {
            const size = BASE_FONT;
            const indent = 16;
            const lineHeight = size * 1.5;
            const lines = wrapRuns(inlineRuns(text), size, CONTENT_W - indent);
            const height = lines.length * lineHeight + 4;

            ensure(height);
            const top = cursorY + 2;
            page.push('q 1.5 w 0.78 0.80 0.85 RG ' + (MARGIN + 2).toFixed(2) + ' ' +
                (top - height).toFixed(2) + ' m ' + (MARGIN + 2).toFixed(2) + ' ' +
                top.toFixed(2) + ' l S Q');

            lines.forEach(line => {
                const baseline = cursorY - size * 0.8;
                drawRuns(line, MARGIN + indent, baseline, size, true);
                cursorY -= lineHeight;
            });
            cursorY -= 6;
        }

        function code(text) {
            const size = 9.75;
            const lineHeight = size * 1.35;
            const lines = wrap(String(text == null ? '' : text), size, CONTENT_W - 12, 'F2');
            const height = lines.length * lineHeight + 12;

            ensure(height);
            page.push('q 0.902 0.914 0.933 rg ' + MARGIN.toFixed(2) + ' ' +
                (cursorY - height + 7).toFixed(2) + ' ' + CONTENT_W.toFixed(2) + ' ' +
                (height - 7).toFixed(2) + ' re f Q');

            lines.forEach(line => {
                const baseline = cursorY - 8 - size * 0.8;
                drawText(MARGIN + 6, baseline, line, size, false, 'F2');
                cursorY -= lineHeight;
            });
            cursorY -= 8;
        }

        function list(block) {
            const items = Array.isArray(block.items) ? block.items : [];
            const size = BASE_FONT;
            items.forEach((item, index) => {
                const level = Math.max(0, Number(item.level) || 0);
                const indent = 14 + level * 18;
                const marker = block.ordered
                    ? ((Number(block.start) || 1) + index) + '. '
                    : '• ';
                paragraph(item.text, {
                    size,
                    indent,
                    prefix: marker,
                    prefixWidth: regular.textWidth(marker, size),
                    lineHeight: 1.45,
                    after: 2
                });
            });
            cursorY -= 4;
        }

        function cellInfo(raw) {
            const value = String(raw == null ? '' : raw);
            const codeOnly = /^\s*`([\s\S]*?)`\s*$/.exec(value);
            if (codeOnly) return { runs: [{ text: codeOnly[1].trim(), code: true }] };
            return { runs: inlineRuns(value) };
        }

        function prepareTable(rows, header, widthsHint) {
            const colCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
            if (!colCount) return null;

            const normalized = rows.map(row => {
                const copy = [];
                for (let c = 0; c < colCount; c++) {
                    copy.push(cellInfo(row[c]));
                }
                return copy;
            });

            const baseSize = BASE_FONT;
            let size = baseSize;
            let widths;

            // Пропорции из {% block width=... %} — как на экране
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
                widths = hints.map(value =>
                    (value == null ? fallback : value) / total * CONTENT_W);
            } else {
                const natural = [];
                for (let c = 0; c < colCount; c++) {
                    let width = 0;
                    for (const row of normalized) {
                        width = Math.max(width, measureRuns(row[c].runs, baseSize));
                    }
                    natural.push(width + TABLE_PAD * 2);
                }

                let total = natural.reduce((sum, width) => sum + width, 0);
                widths = natural.slice();

                if (total > CONTENT_W) {
                    const factor = CONTENT_W / total;
                    size = Math.max(6, baseSize * factor);
                    widths = natural.map(width => width * factor);
                    total = widths.reduce((sum, width) => sum + width, 0);
                    if (total > CONTENT_W) {
                        widths = widths.map(width => width * CONTENT_W / total);
                    }
                }
            }

            const data = normalized.map(row => row.map((cell, c) => ({
                lines: wrapRuns(cell.runs, size, Math.max(8, widths[c] - TABLE_PAD * 2))
            })));
            const heights = data.map(row =>
                Math.max(1, ...row.map(cell => cell.lines.length)) * size * 1.35 +
                TABLE_PAD * 2);

            return { widths, size, data, heights, header: header ? 1 : 0 };
        }

        function drawTableRow(table, rowIndex) {
            const height = table.heights[rowIndex];
            const top = cursorY;
            let x = MARGIN;

            for (let c = 0; c < table.widths.length; c++) {
                const width = table.widths[c];

                const cell = table.data[rowIndex][c] || { lines: [] };

                if (rowIndex < table.header) {
                    page.push('q 0.94 0.94 0.94 rg ' + x.toFixed(2) + ' ' +
                        (top - height).toFixed(2) + ' ' + width.toFixed(2) + ' ' +
                        height.toFixed(2) + ' re f Q');
                }

                page.push('q 0.6 w 0.62 0.62 0.62 RG ' + x.toFixed(2) + ' ' +
                    (top - height).toFixed(2) + ' ' + width.toFixed(2) + ' ' +
                    height.toFixed(2) + ' re S Q');

                cell.lines.forEach((line, i) => {
                    const baseline = top - TABLE_PAD - table.size * 0.8 - i * table.size * 1.35;
                    drawRuns(line, x + TABLE_PAD, baseline, table.size);
                });

                x += width;
            }

            cursorY -= height;
        }

        /** Путь скруглённого прямоугольника для PDF. */
        function roundRectPath(x, y, w, h, radius) {
            const r = Math.max(0, Math.min(radius, w / 2, h / 2));
            const k = r * 0.5523;
            const f = v => v.toFixed(2);
            const x2 = x + w;
            const y2 = y + h;

            return [
                f(x + r) + ' ' + f(y) + ' m',
                f(x2 - r) + ' ' + f(y) + ' l',
                f(x2 - r + k) + ' ' + f(y) + ' ' + f(x2) + ' ' + f(y + r - k) + ' ' +
                    f(x2) + ' ' + f(y + r) + ' c',
                f(x2) + ' ' + f(y2 - r) + ' l',
                f(x2) + ' ' + f(y2 - r + k) + ' ' + f(x2 - r + k) + ' ' + f(y2) + ' ' +
                    f(x2 - r) + ' ' + f(y2) + ' c',
                f(x + r) + ' ' + f(y2) + ' l',
                f(x + r - k) + ' ' + f(y2) + ' ' + f(x) + ' ' + f(y2 - r + k) + ' ' +
                    f(x) + ' ' + f(y2 - r) + ' c',
                f(x) + ' ' + f(y + r) + ' l',
                f(x) + ' ' + f(y + r - k) + ' ' + f(x + r - k) + ' ' + f(y) + ' ' +
                    f(x + r) + ' ' + f(y) + ' c',
                'h'
            ].join('\n');
        }

        /** Иконка-треугольник с восклицательным знаком (макет note). */
        function alertIcon(x, y, size, color) {
            const f = v => v.toFixed(2);
            const cx = x + size / 2;

            page.push('q ' + color + ' rg\n' + [
                f(cx) + ' ' + f(y + size) + ' m',
                f(x + size) + ' ' + f(y) + ' l',
                f(x) + ' ' + f(y) + ' l',
                'h f'
            ].join('\n') + '\nQ');

            const w = size * 0.10;
            page.push('q 1 1 1 rg\n' + [
                f(cx - w / 2) + ' ' + f(y + size * 0.32) + ' ' + f(w) + ' ' +
                    f(size * 0.30) + ' re f',
                f(cx - w / 2) + ' ' + f(y + size * 0.16) + ' ' + f(w) + ' ' +
                    f(w) + ' re f'
            ].join('\n') + '\nQ');
        }

        /** Заголовок cut: шеврон и синий жирный текст (макет cut). */
        function cutHeader(block) {
            const size = 12.5;
            const lineHeight = size * 1.35;
            const runs = inlineRuns(String(block.title || 'Cut')).map(run =>
                Object.assign({}, run, { bold: true, color: CUT_TITLE_COLOR }));
            const lines = wrapRuns(runs, size, CONTENT_W - 14);
            const height = Math.max(18, lines.length * lineHeight);

            ensure(height);
            const bottom = cursorY - height;
            const mid = cursorY - Math.min(height, lineHeight) / 2;
            const f = v => v.toFixed(2);

            page.push('q 1 w ' + CUT_ARROW_COLOR + ' RG ' +
                f(MARGIN) + ' ' + f(mid + 4.5) + ' m ' +
                f(MARGIN + 4) + ' ' + f(mid) + ' l ' +
                f(MARGIN) + ' ' + f(mid - 4.5) + ' l S Q');

            let y = cursorY;
            lines.forEach(line => {
                drawRuns(line, MARGIN + 12, y - size * 0.8, size);
                y -= lineHeight;
            });

            cursorY = bottom - 6;
        }

        function noteBlock(block) {
            const kind = block.kind === 'tip' ? 'tip' : 'info';
            const style = NOTE_STYLES[kind];
            const pad = 10;
            const iconSize = 24;
            const gap = 8;
            const titleSize = 11;
            const bodySize = BASE_FONT;
            const indent = pad + iconSize + gap;
            const textWidth = CONTENT_W - indent - pad;

            const titleText = String(block.title ||
                (kind === 'tip' ? 'Совет' : 'Примечание'));
            const titleRuns = inlineRuns(titleText).map(run =>
                Object.assign({}, run, { bold: true, color: style.title }));
            const bodyRuns = inlineRuns(block.text || '');

            const titleLines = wrapRuns(titleRuns, titleSize, textWidth);
            const bodyLines = wrapRuns(bodyRuns, bodySize, textWidth);
            const titleLineHeight = titleSize * 1.35;
            const bodyLineHeight = bodySize * 1.45;
            const height = Math.max(
                pad * 2 + titleLineHeight,
                pad * 2 + titleLines.length * titleLineHeight + 4 +
                    bodyLines.length * bodyLineHeight);

            ensure(height);
            const bottom = cursorY - height;

            // Скруглённый фон без обводки — как в макете
            page.push('q ' + style.bg + ' rg\n' +
                roundRectPath(MARGIN, bottom, CONTENT_W, height, 6) + '\nf\nQ');

            alertIcon(MARGIN + pad, cursorY - pad - iconSize, iconSize, style.icon);

            let y = cursorY - pad;
            titleLines.forEach(line => {
                drawRuns(line, MARGIN + indent, y - titleSize * 0.8, titleSize);
                y -= titleLineHeight;
            });

            y -= 4;
            bodyLines.forEach(line => {
                drawRuns(line, MARGIN + indent, y - bodySize * 0.8, bodySize);
                y -= bodyLineHeight;
            });

            cursorY = bottom - 8;
        }

        function table(block) {
            const rows = (Array.isArray(block.rows) ? block.rows : [])
                .map(row => (Array.isArray(row) ? row : []));
            if (!rows.length) return;

            const prepared = prepareTable(rows, block.header !== false, block.widths);
            if (!prepared) return;

            const headerHeight = prepared.header ? prepared.heights[0] : 0;
            const body = [];
            for (let r = prepared.header; r < prepared.heights.length; r++) body.push(r);

            if (!body.length) {
                ensure(headerHeight);
                if (prepared.header) drawTableRow(prepared, 0);
                cursorY -= 8;
                return;
            }

            const paginate = () => TablePaginator.paginate(body, {
                firstAvailable: cursorY - MARGIN,
                pageHeight: CONTENT_H,
                headerHeight,
                rowHeight: row => prepared.heights[row]
            });

            let firstAvailable = cursorY - MARGIN;
            let chunks = paginate();

            // Шапка + первая строка не влезают в остаток страницы
            if (chunks.length && chunks[0].height > firstAvailable + 0.5 &&
                cursorY < PAGE_H - MARGIN) {
                newPage();
                firstAvailable = CONTENT_H;
                chunks = paginate();
            }

            chunks.forEach((chunk, index) => {
                if (index > 0) newPage();
                if (prepared.header) drawTableRow(prepared, 0);
                chunk.rows.forEach(row => drawTableRow(prepared, row));
            });

            cursorY -= 8;
        }

        const flattenBlocks = blocks => {
            const out = [];
            for (const block of blocks || []) {
                if (!block || typeof block !== 'object') continue;
                if (block.type === 'cut') {
                    // В PDF сворачивания нет: заголовок рисуем, содержимое идёт дальше
                    out.push({ type: 'cutTitle', title: block.title });
                    if (!Array.isArray(block.children)) {
                        out.push(...flattenBlocks(block.blocks));
                    }
                } else {
                    out.push(block);
                }
            }
            return out;
        };

        const collectHeadings = (blocks, out) => {
            for (const block of blocks || []) {
                if (!block || typeof block !== 'object') continue;
                if (block.type === 'heading') {
                    const level = Math.min(6, Math.max(1, Number(block.level) || 1));
                    if (level <= 4) {
                        out.push({ level, text: String(block.text == null ? '' : block.text) });
                    }
                } else if (block.type === 'cut') {
                    collectHeadings(block.blocks, out);
                }
            }
        };

        const blocks = MarkdownDoc.expandTextBlocks(
            flattenBlocks(doc && Array.isArray(doc.blocks) ? doc.blocks : []));
        const headings = [];
        collectHeadings(blocks, headings);

        for (const block of blocks) {
            if (!block || typeof block !== 'object') continue;

            switch (block.type) {
                case 'heading': {
                    const level = Math.min(6, Math.max(1, Number(block.level) || 1));
                    paragraph(block.text, {
                        size: HEADING[level],
                        lineHeight: 1.3,
                        after: 4
                    });
                    break;
                }
                case 'paragraph':
                    paragraph(block.text);
                    break;
                case 'quote':
                    quote(block.text);
                    break;
                case 'code':
                    code(block.text);
                    break;
                case 'list':
                    list(block);
                    break;
                case 'table':
                    table(block);
                    break;
                case 'note':
                    noteBlock(block);
                    break;
                case 'cutTitle':
                    cutHeader(block);
                    break;
                case 'toc':
                    headings.forEach(entry => {
                        paragraph('• ' + entry.text, {
                            size: BASE_FONT,
                            indent: (entry.level - 1) * 18,
                            lineHeight: 1.45,
                            after: 2
                        });
                    });
                    break;
                case 'image':
                    paragraph('[изображение] ' + String(block.alt || block.src || ''));
                    break;
                case 'hr':
                    ensure(12);
                    page.push('q 0.7 w 0.8 0.8 0.8 RG ' + MARGIN.toFixed(2) + ' ' +
                        cursorY.toFixed(2) + ' m ' + (PAGE_W - MARGIN).toFixed(2) + ' ' +
                        cursorY.toFixed(2) + ' l S Q');
                    cursorY -= 12;
                    break;
                default:
                    if (block.text) paragraph(block.text);
            }
        }

        if (!pages.length) newPage();
        return { pages, used };
    }

    // ---------- PDF ----------

    function utf16Hex(code) {
        const text = String.fromCodePoint(code);
        let hex = '';
        for (let i = 0; i < text.length; i++) {
            hex += text.charCodeAt(i).toString(16).padStart(4, '0');
        }
        return hex;
    }

    function toUnicodeCMap(used) {
        const entries = Array.from(used.entries()).sort((a, b) => a[0] - b[0]);
        let out = '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
            '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
            '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n' +
            '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n';

        for (let i = 0; i < entries.length; i += 100) {
            const chunk = entries.slice(i, i + 100);
            out += chunk.length + ' beginbfchar\n';
            for (const [gid, code] of chunk) {
                out += '<' + gid.toString(16).padStart(4, '0') + '> <' + utf16Hex(code) + '>\n';
            }
            out += 'endbfchar\n';
        }

        out += 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
        return out;
    }

    function buildPdf(layoutResult, fonts) {
        const { pages, used } = layoutResult;
        const chunks = [];
        let size = 0;
        const offsets = {};

        function push(value) {
            const bytes = typeof value === 'string' ? encoder.encode(value) : value;
            chunks.push(bytes);
            size += bytes.length;
        }

        function object(number, body) {
            offsets[number] = size;
            push(number + ' 0 obj\n');
            push(body);
            push('\nendobj\n');
        }

        push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');

        const families = [
            { key: 'F1', font: fonts.regular, base: 3, name: 'DejaVuSans' },
            { key: 'F2', font: fonts.mono, base: 8, name: 'DejaVuSansMono' }
        ];

        object(1, '<< /Type /Catalog /Pages 2 0 R >>');

        const pageStart = 13;
        const pageNumbers = pages.map((_, i) => pageStart + i * 2);
        const kids = pageNumbers.map(n => n + ' 0 R').join(' ');
        object(2, '<< /Type /Pages /Kids [' + kids + '] /Count ' + pages.length + ' >>');

        for (const family of families) {
            const base = family.base;
            const font = family.font;
            const widths = font.widths.map(width => Math.round(width * 100) / 100).join(' ');

            object(base, '<< /Type /Font /Subtype /Type0 /BaseFont /' + family.name +
                ' /Encoding /Identity-H /DescendantFonts [' + (base + 1) + ' 0 R] ' +
                '/ToUnicode ' + (base + 4) + ' 0 R >>');

            object(base + 1, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /' +
                family.name + ' /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) ' +
                '/Supplement 0 >> /FontDescriptor ' + (base + 2) + ' 0 R /DW 1000 ' +
                '/CIDToGIDMap /Identity /W [0 [' + widths + ']] >>');

            object(base + 2, '<< /Type /FontDescriptor /FontName /' + family.name +
                ' /Flags 32 /FontBBox [-1000 -300 2000 900] /ItalicAngle 0 ' +
                '/Ascent ' + Math.round(font.ascender * 1000) + ' ' +
                '/Descent ' + Math.round(font.descender * 1000) + ' ' +
                '/CapHeight 700 /StemV 80 /FontFile2 ' + (base + 3) + ' 0 R >>');

            offsets[base + 3] = size;
            push((base + 3) + ' 0 obj\n<< /Length ' + font.data.length +
                ' /Length1 ' + font.data.length + ' >>\nstream\n');
            push(font.data);
            push('\nendstream\nendobj\n');

            const cmap = toUnicodeCMap(used[family.key] || new Map());
            object(base + 4, '<< /Length ' + encoder.encode(cmap).length +
                ' >>\nstream\n' + cmap + '\nendstream');
        }

        pages.forEach((commands, index) => {
            const pageNumber = pageStart + index * 2;
            const contentNumber = pageNumber + 1;
            const content = commands.join('\n');

            object(pageNumber, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
                PAGE_W + ' ' + PAGE_H + '] /Resources << /Font << ' +
                '/F1 3 0 R /F2 8 0 R >> >> /Contents ' + contentNumber + ' 0 R >>');

            object(contentNumber, '<< /Length ' + encoder.encode(content).length +
                ' >>\nstream\n' + content + '\nendstream');
        });

        const xrefOffset = size;
        const maxObject = pageStart + pages.length * 2 - 1;
        let xref = 'xref\n0 ' + (maxObject + 1) + '\n0000000000 65535 f \n';
        for (let n = 1; n <= maxObject; n++) {
            xref += String(offsets[n] || 0).padStart(10, '0') + ' 00000 n \n';
        }
        push(xref);
        push('trailer\n<< /Size ' + (maxObject + 1) + ' /Root 1 0 R >>\n' +
            'startxref\n' + xrefOffset + '\n%%EOF\n');

        return concat(chunks).buffer;
    }

    /**
     * PDF из готовых JPEG-снимков страниц: каждая страница A4, изображение
     * растянуто на весь лист. JPEG встраивается как XObject с /DCTDecode.
     * @param {Array<{data: Uint8Array, width: number, height: number}>} images
     * @returns {ArrayBuffer}
     */
    function buildFromImages(images) {
        const shots = (images || []).filter(image =>
            image && image.data && image.data.length && image.width && image.height);
        if (!shots.length) throw new Error('Нет страниц для PDF');

        const chunks = [];
        let size = 0;
        const offsets = {};

        function push(value) {
            const bytes = typeof value === 'string' ? encoder.encode(value) : value;
            chunks.push(bytes);
            size += bytes.length;
        }

        function object(number, body) {
            offsets[number] = size;
            push(number + ' 0 obj\n');
            push(body);
            push('\nendobj\n');
        }

        function streamObject(number, dictionary, data) {
            offsets[number] = size;
            push(number + ' 0 obj\n');
            push(dictionary + '\nstream\n');
            push(data);
            push('\nendstream\nendobj\n');
        }

        push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');
        object(1, '<< /Type /Catalog /Pages 2 0 R >>');

        const pageNumbers = shots.map((_, index) => 3 + index * 3);
        object(2, '<< /Type /Pages /Kids [' +
            pageNumbers.map(number => number + ' 0 R').join(' ') +
            '] /Count ' + shots.length + ' >>');

        shots.forEach((shot, index) => {
            const pageNumber = 3 + index * 3;
            const contentNumber = pageNumber + 1;
            const imageNumber = pageNumber + 2;

            object(pageNumber, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
                PAGE_W + ' ' + PAGE_H + '] /Resources << /ProcSet [/PDF /ImageC] ' +
                '/XObject << /Im0 ' + imageNumber + ' 0 R >> >> /Contents ' +
                contentNumber + ' 0 R >>');

            const content = 'q ' + PAGE_W + ' 0 0 ' + PAGE_H + ' 0 0 cm /Im0 Do Q';
            object(contentNumber, '<< /Length ' + encoder.encode(content).length +
                ' >>\nstream\n' + content + '\nendstream');

            streamObject(imageNumber,
                '<< /Type /XObject /Subtype /Image /Width ' + shot.width +
                ' /Height ' + shot.height + ' /ColorSpace /DeviceRGB' +
                ' /BitsPerComponent 8 /Filter /DCTDecode /Length ' +
                shot.data.length + ' >>',
                shot.data);
        });

        const maxObject = 2 + shots.length * 3;
        const xrefOffset = size;
        let xref = 'xref\n0 ' + (maxObject + 1) + '\n0000000000 65535 f \n';
        for (let number = 1; number <= maxObject; number++) {
            xref += String(offsets[number] || 0).padStart(10, '0') + ' 00000 n \n';
        }
        push(xref);
        push('trailer\n<< /Size ' + (maxObject + 1) + ' /Root 1 0 R >>\n' +
            'startxref\n' + xrefOffset + '\n%%EOF\n');

        return concat(chunks).buffer;
    }

    /**
     * JSON-документ → PDF (ArrayBuffer).
     * @param {object} doc
     * @param {{fontUrl?: string}} [options]
     * @returns {Promise<ArrayBuffer>}
     */
    async function build(doc, options) {
        const opts = options || {};
        const fonts = await loadFonts(opts);
        return buildPdf(layout(doc, fonts), fonts);
    }

    return { build, buildFromImages, parseTtf };
})();
