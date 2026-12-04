/**
 * DocxConverter — JSON-документ ↔ DOCX без внешних библиотек.
 *
 * DOCX — это ZIP с word/document.xml. Для записи используется ZIP без
 * сжатия (method 0), для чтения — central directory + DecompressionStream
 * (deflate-raw), который есть во всех современных браузерах.
 *
 * Поддержано: заголовки, абзацы, списки, код, таблицы, цитаты,
 * горизонтальные линии, простая строчная разметка. Изображения
 * экспортируются текстовой подписью — без relationship-части.
 */
const DocxConverter = (() => {
    const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    // Физический размер A4 в twips (210×297 мм) — не зависит от экранного
    // размера страницы 3508×4961 px при 300 dpi.
    const PAGE_TWIPS_W = 11910;
    const PAGE_TWIPS_H = 16845;
    const MARGIN_TWIPS = 720;   // 48 px × 15
    const CONTENT_TWIPS = PAGE_TWIPS_W - 2 * MARGIN_TWIPS;
    const CONTENT_TWIPS_H = PAGE_TWIPS_H - 2 * MARGIN_TWIPS;
    const TABLE_FONT_PT = 10.5;
    const CELL_PAD_TWIPS = 100;

    const NOTE_STYLES = {
        info: { bg: 'E8F1FB', border: '4A9EFF', title: '1565C0' },
        tip: { bg: 'E8F5E9', border: '4CAF50', title: '2E7D32' }
    };
    const HEADING_SIZE = { 1: 42, 2: 33, 3: 27, 4: 24, 5: 21, 6: 20 };
    const CODE_FONT = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>';

    const encoder = new TextEncoder();
    const decoder = new TextDecoder('utf-8');

    // ---------- CRC32 и ZIP ----------

    const CRC_TABLE = (() => {
        const table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c >>> 0;
        }
        return table;
    })();

    function crc32(bytes) {
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) {
            crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    function dosDateTime(date) {
        const d = date || new Date();
        return {
            time: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) |
                Math.floor(d.getSeconds() / 2),
            date: (((d.getFullYear() - 1980) & 127) << 9) |
                (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31)
        };
    }

    function concatBytes(parts) {
        const total = parts.reduce((sum, part) => sum + part.length, 0);
        const out = new Uint8Array(total);
        let offset = 0;
        for (const part of parts) {
            out.set(part, offset);
            offset += part.length;
        }
        return out;
    }

    function zipStore(files) {
        const chunks = [];
        const central = [];
        const stamp = dosDateTime(new Date());
        let offset = 0;

        for (const file of files) {
            const name = encoder.encode(file.name);
            const data = file.data;
            const crc = crc32(data);

            const local = new Uint8Array(30 + name.length);
            const lv = new DataView(local.buffer);
            lv.setUint32(0, 0x04034b50, true);
            lv.setUint16(4, 20, true);
            lv.setUint16(6, 0x0800, true); // UTF-8
            lv.setUint16(8, 0, true);      // store
            lv.setUint16(10, stamp.time, true);
            lv.setUint16(12, stamp.date, true);
            lv.setUint32(14, crc, true);
            lv.setUint32(18, data.length, true);
            lv.setUint32(22, data.length, true);
            lv.setUint16(26, name.length, true);
            lv.setUint16(28, 0, true);
            local.set(name, 30);

            chunks.push(local, data);

            const entry = new Uint8Array(46 + name.length);
            const cv = new DataView(entry.buffer);
            cv.setUint32(0, 0x02014b50, true);
            cv.setUint16(4, 20, true);
            cv.setUint16(6, 20, true);
            cv.setUint16(8, 0x0800, true);
            cv.setUint16(10, 0, true);
            cv.setUint16(12, stamp.time, true);
            cv.setUint16(14, stamp.date, true);
            cv.setUint32(16, crc, true);
            cv.setUint32(20, data.length, true);
            cv.setUint32(24, data.length, true);
            cv.setUint16(28, name.length, true);
            cv.setUint16(30, 0, true);
            cv.setUint16(32, 0, true);
            cv.setUint16(34, 0, true);
            cv.setUint16(36, 0, true);
            cv.setUint32(38, 0, true);
            cv.setUint32(42, offset, true);
            entry.set(name, 46);
            central.push(entry);

            offset += local.length + data.length;
        }

        const centralSize = central.reduce((sum, entry) => sum + entry.length, 0);
        const end = new Uint8Array(22);
        const ev = new DataView(end.buffer);
        ev.setUint32(0, 0x06054b50, true);
        ev.setUint16(8, central.length, true);
        ev.setUint16(10, central.length, true);
        ev.setUint32(12, centralSize, true);
        ev.setUint32(16, offset, true);

        return concatBytes(chunks.concat(central, [end])).buffer;
    }

    async function inflateRaw(bytes) {
        if (typeof DecompressionStream === 'undefined') {
            throw new Error('Браузер не поддерживает распаковку DOCX (DecompressionStream)');
        }
        const stream = new Blob([bytes]).stream()
            .pipeThrough(new DecompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    }

    /**
     * Распаковать ZIP: имя → Uint8Array.
     * @param {ArrayBuffer} buffer
     * @returns {Promise<Object<string, Uint8Array>>}
     */
    async function unzip(buffer) {
        const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

        let eocd = -1;
        const stop = Math.max(0, bytes.length - 65558);
        for (let i = bytes.length - 22; i >= stop; i--) {
            if (view.getUint32(i, true) === 0x06054b50) {
                eocd = i;
                break;
            }
        }
        if (eocd < 0) throw new Error('DOCX: не найден ZIP-каталог');

        const count = view.getUint16(eocd + 10, true);
        let pos = view.getUint32(eocd + 16, true);
        const entries = {};

        for (let k = 0; k < count; k++) {
            if (view.getUint32(pos, true) !== 0x02014b50) {
                throw new Error('DOCX: повреждён ZIP-каталог');
            }
            const method = view.getUint16(pos + 10, true);
            const compSize = view.getUint32(pos + 20, true);
            const nameLen = view.getUint16(pos + 28, true);
            const extraLen = view.getUint16(pos + 30, true);
            const commentLen = view.getUint16(pos + 32, true);
            const localOffset = view.getUint32(pos + 42, true);

            const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
            const localNameLen = view.getUint16(localOffset + 26, true);
            const localExtraLen = view.getUint16(localOffset + 28, true);
            const dataStart = localOffset + 30 + localNameLen + localExtraLen;
            const raw = bytes.subarray(dataStart, dataStart + compSize);

            entries[name] = method === 0 ? raw : await inflateRaw(raw);
            pos += 46 + nameLen + extraLen + commentLen;
        }

        return entries;
    }

    // ---------- XML ----------

    function xmlEscape(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function inlineRuns(text) {
        const plain = String(text == null ? '' : text)
            .replace(/\{[a-zа-я]+\}\(([^)]*)\)/gi, '$1')
            .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
        const runs = [];
        // Подчёркивания (_) — часть идентификаторов, курсивом не считаем
        const re = /\*\*\*([^*]+)\*\*\*|==([^=]+)==|~~([^~]+)~~|##([^#\n]+)##|\+\+([^+]+)\+\+|`([^`\n]+)`|\*\*([^*]+)\*\*|\*([^*\n]+)\*/g;
        let last = 0;
        let match;

        while ((match = re.exec(plain))) {
            if (match.index > last) runs.push({ text: plain.slice(last, match.index) });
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

        if (last < plain.length) runs.push({ text: plain.slice(last) });
        return runs;
    }

    function runXml(text, extraProps) {
        const props = [];
        if (text.bold) props.push('<w:b/>');
        if (text.italic) props.push('<w:i/>');
        if (text.strike) props.push('<w:strike/>');
        if (text.underline) props.push('<w:u w:val="single"/>');
        if (text.highlight) props.push('<w:highlight w:val="yellow"/>');
        if (text.code) {
            props.push(CODE_FONT);
            props.push('<w:shd w:val="clear" w:color="auto" w:fill="E6E9ED"/>');
        }
        if (extraProps) props.push(extraProps);

        const body = xmlEscape(text.text)
            .replace(/\n/g, '</w:t><w:br/><w:t xml:space="preserve">');

        return '<w:r>' + (props.length ? '<w:rPr>' + props.join('') + '</w:rPr>' : '') +
            '<w:t xml:space="preserve">' + body + '</w:t></w:r>';
    }

    function runsXml(text, extraProps) {
        const runs = inlineRuns(text);
        if (!runs.length) return '';
        return runs.map(run => runXml(run, extraProps)).join('');
    }

    function paragraphXml(text, options) {
        const opts = options || {};
        const pPr = [];
        if (opts.outlineLevel != null) {
            pPr.push('<w:outlineLvl w:val="' + opts.outlineLevel + '"/>');
        }
        if (opts.indent) pPr.push('<w:ind w:left="' + opts.indent + '"/>');
        if (opts.shading) pPr.push('<w:shd w:val="clear" w:color="auto" w:fill="' + opts.shading + '"/>');
        if (opts.borderBottom) {
            pPr.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CCCCCC"/></w:pBdr>');
        }
        const runs = runsXml(text, opts.runProps);
        return '<w:p>' + (pPr.length ? '<w:pPr>' + pPr.join('') + '</w:pPr>' : '') + runs + '</w:p>';
    }

    function estimateLineCount(text, widthTwips, bold) {
        const widthPt = widthTwips / 20;
        const charPt = bold ? 6.2 : 5.8;
        let lines = 0;

        for (const part of String(text || '').split('\n')) {
            lines += Math.max(1, Math.ceil((part.length * charPt) / Math.max(20, widthPt - 10)));
        }
        return Math.max(1, lines);
    }

    function prepareTable(rows, header, widthsHint) {
        const normalized = rows.map(row => (Array.isArray(row) ? row : []));
        const colCount = normalized.reduce((max, row) => Math.max(max, row.length), 0);
        if (!colCount) return null;

        for (const row of normalized) {
            while (row.length < colCount) row.push('');
        }

        let widths;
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
                Math.floor((value == null ? fallback : value) / total * CONTENT_TWIPS));
        } else {
            const width = Math.floor(CONTENT_TWIPS / colCount);
            widths = Array.from({ length: colCount }, () => width);
        }

        const rowHeights = normalized.map((row, rowIndex) => {
            let lines = 1;
            for (let c = 0; c < colCount; c++) {
                const plain = String(row[c] == null ? '' : row[c])
                    .replace(/[`*~=+#]/g, '')
                    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
                lines = Math.max(lines, estimateLineCount(plain, widths[c], rowIndex === 0 && header));
            }
            return lines * 280 + CELL_PAD_TWIPS * 2;
        });

        return { rows: normalized, widths, colCount, header: !!header, rowHeights };
    }

    function tableXml(rows, widths, header) {
        const cols = widths.length;
        if (!cols || !rows.length) return '';

        const grid = widths.map(width => '<w:gridCol w:w="' + width + '"/>').join('');
        const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
            .map(side => '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="999999"/>')
            .join('');

        const body = rows.map((row, rowIndex) => {
            const isHeader = header && rowIndex === 0;
            const cells = [];
            for (let c = 0; c < cols; c++) {
                const text = row[c] == null ? '' : String(row[c]);
                cells.push('<w:tc><w:tcPr><w:tcW w:w="' + widths[c] + '" w:type="dxa"/>' +
                    (isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="F0F0F0"/>' : '') +
                    '</w:tcPr><w:p>' +
                    runsXml(text, (isHeader ? '<w:b/>' : '') + '<w:sz w:val="21"/>') +
                    '</w:p></w:tc>');
            }
            return '<w:tr>' + (isHeader ? '<w:trPr><w:tblHeader/></w:trPr>' : '') +
                cells.join('') + '</w:tr>';
        }).join('');

        return '<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>' +
            '<w:tblBorders>' + borders + '</w:tblBorders></w:tblPr>' +
            '<w:tblGrid>' + grid + '</w:tblGrid>' + body + '</w:tbl>';
    }

    /**
     * JSON-документ → DOCX (ArrayBuffer).
     * @param {object} doc
     * @returns {ArrayBuffer}
     */
    function flattenBlocks(blocks) {
        const out = [];
        for (const block of blocks || []) {
            if (!block || typeof block !== 'object') continue;
            if (block.type === 'cut') {
                if (!Array.isArray(block.children)) {
                    out.push(...flattenBlocks(block.blocks));
                }
                // Плоский cut: дети уже отдельные блоки выше;
                // заголовок cut в DOCX не выводим (как и раньше)
            } else {
                out.push(block);
            }
        }
        return out;
    }

    function collectHeadings(blocks, out) {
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
    }

    function noteXml(block) {
        const kind = block.kind === 'tip' ? 'tip' : 'info';
        const style = NOTE_STYLES[kind];
        const title = String(block.title || (kind === 'tip' ? 'Совет' : 'Примечание'));
        const text = String(block.text || '');
        const borders = ['top', 'left', 'bottom', 'right']
            .map(side => '<w:' + side + ' w:val="single" w:sz="8" w:space="0" w:color="' +
                style.border + '"/>')
            .join('');

        const titleXml = paragraphXml(title, {
            runProps: '<w:b/><w:color w:val="' + style.title + '"/><w:sz w:val="22"/>'
        });
        const bodyXml = paragraphXml(text, { runProps: '<w:sz w:val="21"/>' });

        return '<w:tbl><w:tblPr><w:tblW w:w="' + CONTENT_TWIPS + '" w:type="dxa"/>' +
            '<w:tblBorders>' + borders + '</w:tblBorders>' +
            '<w:shd w:val="clear" w:color="auto" w:fill="' + style.bg + '"/>' +
            '</w:tblPr><w:tblGrid><w:gridCol w:w="' + CONTENT_TWIPS + '"/></w:tblGrid>' +
            '<w:tr><w:tc><w:tcPr><w:tcW w:w="' + CONTENT_TWIPS + '" w:type="dxa"/>' +
            '<w:tcMar><w:top w:w="120" w:type="dxa"/><w:left w:w="160" w:type="dxa"/>' +
            '<w:bottom w:w="120" w:type="dxa"/><w:right w:w="160" w:type="dxa"/></w:tcMar>' +
            '<w:shd w:val="clear" w:color="auto" w:fill="' + style.bg + '"/></w:tcPr>' +
            titleXml + bodyXml + '</w:tc></w:tr></w:tbl>';
    }

    function estimateTextHeight(text, sizePt, lineFactor, indentTwips) {
        const widthPt = Math.max(20, (CONTENT_TWIPS - (indentTwips || 0)) / 20);
        const charPt = sizePt * 0.55;
        let lines = 0;

        for (const part of String(text == null ? '' : text).split('\n')) {
            lines += Math.max(1, Math.ceil(part.length * charPt / widthPt));
        }
        return Math.round(lines * sizePt * (lineFactor || 1.5) * 20) + 120;
    }

    function build(doc) {
        const blocks = MarkdownDoc.expandTextBlocks(
            flattenBlocks(doc && Array.isArray(doc.blocks) ? doc.blocks : []));
        const headings = [];
        collectHeadings(blocks, headings);
        const body = [];
        let cursor = 0; // оценка занятой высоты текущей страницы, twips

        const pageBreak = () => {
            body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
            cursor = 0;
        };

        const advance = height => {
            cursor += height;
            while (cursor > CONTENT_TWIPS_H) cursor -= CONTENT_TWIPS_H;
        };

        for (const block of blocks) {
            if (!block || typeof block !== 'object') continue;

            switch (block.type) {
                case 'heading': {
                    const level = Math.min(6, Math.max(1, Number(block.level) || 1));
                    const sizePt = HEADING_SIZE[level] / 2;
                    body.push(paragraphXml(block.text, {
                        outlineLevel: level - 1,
                        runProps: '<w:b/><w:sz w:val="' + HEADING_SIZE[level] + '"/>'
                    }));
                    advance(estimateTextHeight(block.text, sizePt, 1.3));
                    break;
                }
                case 'paragraph':
                    body.push(paragraphXml(block.text));
                    advance(estimateTextHeight(block.text, 10.5, 1.5));
                    break;
                case 'quote':
                    body.push(paragraphXml(block.text, {
                        indent: 720,
                        runProps: '<w:i/><w:color w:val="455A64"/>'
                    }));
                    advance(estimateTextHeight(block.text, 10.5, 1.5, 720) + 60);
                    break;
                case 'code': {
                    const lines = String(block.text == null ? '' : block.text).split('\n');
                    for (const line of lines) {
                        body.push(paragraphXml(line, {
                            shading: 'E6E9ED',
                            runProps: CODE_FONT + '<w:sz w:val="20"/>'
                        }));
                    }
                    advance(Math.max(1, lines.length) * 280 + 200);
                    break;
                }
                case 'list': {
                    const items = Array.isArray(block.items) ? block.items : [];
                    items.forEach((item, index) => {
                        const level = Math.max(0, Number(item.level) || 0);
                        const marker = block.ordered
                            ? ((Number(block.start) || 1) + index) + '. '
                            : '• ';
                        body.push(paragraphXml('  '.repeat(level) + marker + String(item.text || ''),
                            { indent: 360 + level * 360 }));
                        advance(estimateTextHeight(item.text, 10.5, 1.45, 360 + level * 360));
                    });
                    break;
                }
                case 'table': {
                    const prepared = prepareTable(
                        Array.isArray(block.rows) ? block.rows : [],
                        block.header !== false,
                        block.widths
                    );
                    if (!prepared) break;

                    const bodyIndices = [];
                    for (let r = prepared.header ? 1 : 0; r < prepared.rows.length; r++) {
                        bodyIndices.push(r);
                    }

                    const headerHeight = prepared.header ? prepared.rowHeights[0] : 0;
                    const paginate = () => TablePaginator.paginate(bodyIndices, {
                        firstAvailable: Math.max(0, CONTENT_TWIPS_H - cursor),
                        pageHeight: CONTENT_TWIPS_H,
                        headerHeight,
                        rowHeight: row => prepared.rowHeights[row]
                    });

                    let chunks = paginate();

                    // Шапка + первая строка не влезают в остаток страницы
                    if (chunks.length && cursor > 0 &&
                        chunks[0].height > CONTENT_TWIPS_H - cursor + 1) {
                        pageBreak();
                        chunks = paginate();
                    }

                    if (!chunks.length) {
                        body.push(tableXml(prepared.rows, prepared.widths, prepared.header));
                        advance(headerHeight);
                        break;
                    }

                    chunks.forEach((chunk, index) => {
                        if (index > 0) pageBreak();
                        const chunkRows = [];
                        if (prepared.header) chunkRows.push(prepared.rows[0]);
                        chunk.rows.forEach(row => chunkRows.push(prepared.rows[row]));
                        body.push(tableXml(chunkRows, prepared.widths, prepared.header));
                        if (index === 0) advance(chunk.height);
                        else cursor = chunk.height;
                    });
                    break;
                }
                case 'note': {
                    body.push(noteXml(block));
                    advance(estimateTextHeight(block.title || '', 11, 1.3) +
                        estimateTextHeight(block.text || '', 10.5, 1.5) + 320);
                    break;
                }
                case 'toc': {
                    headings.forEach(entry => {
                        const indent = (entry.level - 1) * 360;
                        const line = '• ' + entry.text;
                        body.push(paragraphXml(line, { indent }));
                        advance(estimateTextHeight(line, 10.5, 1.45, indent));
                    });
                    break;
                }
                case 'image':
                    body.push(paragraphXml('[изображение] ' + String(block.alt || block.src || '')));
                    advance(estimateTextHeight(block.alt || block.src || '', 10.5, 1.5));
                    break;
                case 'hr':
                    body.push(paragraphXml('', { borderBottom: true }));
                    advance(240);
                    break;
                default:
                    if (block.text) body.push(paragraphXml(block.text));
            }
        }

        body.push('<w:sectPr><w:pgSz w:w="' + PAGE_TWIPS_W + '" w:h="' + PAGE_TWIPS_H + '"/>' +
            '<w:pgMar w:top="' + MARGIN_TWIPS + '" w:right="' + MARGIN_TWIPS +
            '" w:bottom="' + MARGIN_TWIPS + '" w:left="' + MARGIN_TWIPS +
            '" w:header="0" w:footer="0" w:gutter="0"/></w:sectPr>');

        const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
            '<w:document xmlns:w="' + W_NS + '"><w:body>' + body.join('') +
            '</w:body></w:document>';

        const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
            '<Default Extension="xml" ContentType="application/xml"/>' +
            '<Override PartName="/word/document.xml" ' +
            'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
            '</Types>';

        const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            '<Relationship Id="rId1" ' +
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" ' +
            'Target="word/document.xml"/></Relationships>';

        return zipStore([
            { name: '[Content_Types].xml', data: encoder.encode(contentTypes) },
            { name: '_rels/.rels', data: encoder.encode(rels) },
            { name: 'word/document.xml', data: encoder.encode(documentXml) }
        ]);
    }

    // ---------- разбор DOCX ----------

    function localName(node) {
        return node && node.localName ? node.localName : (node && node.nodeName || '');
    }

    function descendants(node, name, namespace) {
        const list = namespace
            ? node.getElementsByTagNameNS(namespace, name)
            : node.getElementsByTagName(name);
        return Array.from(list);
    }

    function firstChild(node, name) {
        if (!node) return null;
        for (const child of Array.from(node.children || [])) {
            if (localName(child) === name) return child;
        }
        return null;
    }

    function paragraphRunText(run) {
        let text = '';
        for (const child of Array.from(run.childNodes || [])) {
            const name = localName(child);
            if (name === 't') text += child.textContent || '';
            else if (name === 'tab') text += '\t';
            else if (name === 'br' || name === 'cr') text += '\n';
        }
        return text;
    }

    function paragraphText(paragraph, options) {
        const opts = options || {};
        let out = '';

        for (const run of descendants(paragraph, 'r', W_NS)) {
            const text = paragraphRunText(run);
            if (!text) continue;

            const props = firstChild(run, 'rPr');
            const bold = props && firstChild(props, 'b');
            const italic = props && firstChild(props, 'i');

            let value = text;
            // В заголовках и шапке таблицы жирность — оформление, а не разметка
            if (bold && !opts.skipBold) value = '**' + value + '**';
            if (italic) value = '*' + value + '*';
            out += value;
        }
        return out;
    }

    function headingLevel(paragraph) {
        const props = firstChild(paragraph, 'pPr');
        if (!props) return 0;

        const style = firstChild(props, 'pStyle');
        if (style) {
            const value = style.getAttributeNS(W_NS, 'val') || style.getAttribute('w:val') || '';
            const match = /(?:heading|заголовок)\s*([1-6])/i.exec(value);
            if (match) return Number(match[1]);
        }

        const outline = firstChild(props, 'outlineLvl');
        if (outline) {
            const level = Number(outline.getAttributeNS(W_NS, 'val') || outline.getAttribute('w:val'));
            if (Number.isFinite(level)) return Math.min(6, Math.max(1, level + 1));
        }

        return 0;
    }

    function attrVal(node, name) {
        if (!node) return null;
        return node.getAttributeNS(W_NS, name) || node.getAttribute('w:' + name);
    }

    /**
     * Карта нумерации из word/numbering.xml: "numId:ilvl" → {fmt, start}.
     * Без неё списки с numPr считаются маркированными.
     */
    function buildNumbering(bytes) {
        if (!bytes) return null;

        try {
            const dom = new DOMParser().parseFromString(decoder.decode(bytes), 'application/xml');
            if (dom.getElementsByTagName('parsererror').length) return null;

            const abstracts = {};
            for (const abstract of descendants(dom, 'abstractNum', W_NS)) {
                const id = attrVal(abstract, 'abstractNumId');
                const levels = {};
                for (const lvl of descendants(abstract, 'lvl', W_NS)) {
                    const ilvl = attrVal(lvl, 'ilvl') || '0';
                    const fmtNode = firstChild(lvl, 'numFmt');
                    const startNode = firstChild(lvl, 'start');
                    levels[ilvl] = {
                        fmt: fmtNode ? attrVal(fmtNode, 'val') : '',
                        start: startNode ? Number(attrVal(startNode, 'val')) || 1 : 1
                    };
                }
                abstracts[id] = levels;
            }

            const map = {};
            for (const num of descendants(dom, 'num', W_NS)) {
                const numId = attrVal(num, 'numId');
                const ref = firstChild(num, 'abstractNumId');
                const abstractId = ref ? attrVal(ref, 'val') : null;
                const levels = abstracts[abstractId] || {};
                for (const [ilvl, info] of Object.entries(levels)) {
                    map[numId + ':' + ilvl] = info;
                }
            }
            return map;
        } catch (e) {
            return null;
        }
    }

    function numberingInfo(paragraph, numbering) {
        const props = firstChild(paragraph, 'pPr');
        if (!props) return null;
        const num = firstChild(props, 'numPr');
        if (!num) return null;

        const numIdNode = firstChild(num, 'numId');
        const ilvlNode = firstChild(num, 'ilvl');
        const numId = numIdNode ? attrVal(numIdNode, 'val') : '';
        const level = ilvlNode ? Number(attrVal(ilvlNode, 'val')) || 0 : 0;
        const info = numbering ? numbering[numId + ':' + level] : null;
        const fmt = info ? String(info.fmt || '') : '';

        return {
            level: Math.max(0, level),
            ordered: !!fmt && fmt !== 'bullet' && fmt !== 'none',
            start: info ? info.start : 1
        };
    }

    function plainListInfo(text) {
        const match = /^(\s*)([•*\-]|\d+[.)])\s+(.*)$/.exec(text);
        if (!match) return null;

        const ordered = /^\d/.test(match[2]);
        return {
            ordered,
            start: ordered ? Number(match[2]) : 1,
            level: Math.floor(match[1].replace(/\t/g, '    ').length / 2),
            text: match[3]
        };
    }

    function tableRows(table) {
        const rows = [];
        let rowIndex = 0;

        for (const tr of descendants(table, 'tr', W_NS)) {
            // строки вложенных таблиц не должны попасть в текущую
            if (tr.parentNode !== table && localName(tr.parentNode) !== 'tbl') continue;
            const cells = [];
            for (const tc of descendants(tr, 'tc', W_NS)) {
                if (tc.parentNode !== tr) continue;
                const parts = descendants(tc, 'p', W_NS)
                    .map(paragraph => paragraphText(paragraph, { skipBold: rowIndex === 0 }))
                    .filter(text => text.trim() !== '');
                cells.push(parts.join('\n'));
            }
            rows.push(cells);
            rowIndex++;
        }
        return rows;
    }

    /**
     * DOCX (ArrayBuffer) → JSON-документ.
     * @param {ArrayBuffer} buffer
     * @returns {Promise<object>}
     */
    async function parse(buffer) {
        const entries = await unzip(buffer);
        const xmlBytes = entries['word/document.xml'];
        if (!xmlBytes) throw new Error('DOCX: нет word/document.xml');
        const numbering = buildNumbering(entries['word/numbering.xml']);

        const xml = decoder.decode(xmlBytes);
        const dom = new DOMParser().parseFromString(xml, 'application/xml');
        if (dom.getElementsByTagName('parsererror').length) {
            throw new Error('DOCX: не удалось разобрать document.xml');
        }

        const body = descendants(dom, 'body', W_NS)[0];
        if (!body) throw new Error('DOCX: нет тела документа');

        const blocks = [];
        const children = Array.from(body.children || []);

        let i = 0;
        while (i < children.length) {
            const node = children[i];

            if (localName(node) === 'p') {
                const numInfo = numberingInfo(node, numbering);
                if (numInfo) {
                    const items = [];
                    const ordered = numInfo.ordered;
                    const start = numInfo.start;

                    while (i < children.length && localName(children[i]) === 'p') {
                        const info = numberingInfo(children[i], numbering);
                        if (!info) break;
                        const text = paragraphText(children[i]);
                        if (text.trim()) items.push({ text, level: info.level });
                        i++;
                    }

                    if (items.length) blocks.push({ type: 'list', ordered, start, items });
                    continue;
                }

                const heading = headingLevel(node);
                const text = paragraphText(node, { skipBold: !!heading });

                // Списки из нашего экспорта — абзацы с маркером «• » или «1. »
                const plainList = plainListInfo(text);
                if (plainList) {
                    // Обычный абзац «- » не должен становиться списком:
                    // требуем минимум два подряд идущих элемента.
                    let count = 1;
                    while (i + count < children.length &&
                        localName(children[i + count]) === 'p' &&
                        !numberingInfo(children[i + count], numbering)) {
                        const info = plainListInfo(paragraphText(children[i + count]));
                        if (!info || info.ordered !== plainList.ordered) break;
                        count++;
                    }

                    if (count >= 2) {
                        const items = [];
                        for (let k = 0; k < count; k++) {
                            const info = plainListInfo(paragraphText(children[i + k]));
                            items.push({ text: info.text, level: info.level });
                        }
                        i += count;
                        blocks.push({
                            type: 'list',
                            ordered: plainList.ordered,
                            start: plainList.start,
                            items
                        });
                        continue;
                    }
                }

                if (text.trim()) {
                    if (heading) blocks.push({ type: 'heading', level: heading, text });
                    else blocks.push({ type: 'paragraph', text });
                }
                i++;
                continue;
            }

            if (localName(node) === 'tbl') {
                const rows = tableRows(node);
                if (rows.length) blocks.push({ type: 'table', header: true, rows });
                i++;
                continue;
            }

            i++;
        }

        return {
            doc: true,
            version: 1,
            type: 'document',
            page: { width: 794, height: 1123, padding: 48 },
            blocks
        };
    }

    return { build, parse, unzip, zipStore };
})();
