/**
 * Schema v2 для excel-JSON.
 *
 * Персистентный формат (schema: 2) — нормализованный: три массива columns,
 * rows, cells. В памяти приложение по-прежнему работает с legacy-моделью
 * ({ sheets: [{ data: string[][], fonts, borders, colWidths, rowHeights, merges, zoom, rows, cols }] }),
 * поэтому v2 конвертируется на границе чтения/записи.
 *
 * Решения (2026-12-03):
 *  - cell.row ссылается на имя строки (целое, 1-based), cell.column — на имя
 *    столбца (буква A, B, … AA); cell.name = column + row (например, B7).
 *  - cells sparse: только непустые и/или со стилем; отсутствие = пустая ячейка.
 *  - content у rows/columns — отдельная подпись вне сетки (пока может быть пустым).
 *  - форматирование в объектах: cell.style, column.width, row.height, merges/zoom листа.
 */
const SchemaV2 = (() => {
    const SCHEMA = 2;

    function isV2(obj) {
        return !!obj && typeof obj === 'object' && obj.schema === SCHEMA && Array.isArray(obj.sheets);
    }

    /** 1 → A, 26 → Z, 27 → AA. */
    function columnName(n) {
        let name = '';
        let num = Number(n);
        while (num > 0) {
            const rem = (num - 1) % 26;
            name = String.fromCharCode(65 + rem) + name;
            num = Math.floor((num - rem - 1) / 26);
        }
        return name;
    }

    /** A → 1, Z → 26, AA → 27; пусто/мусор → 0. */
    function columnIndex(letters) {
        let value = 0;
        for (const ch of String(letters || '').toUpperCase()) {
            if (ch < 'A' || ch > 'Z') return 0;
            value = value * 26 + (ch.charCodeAt(0) - 64);
        }
        return value;
    }

    function keyRC(key) {
        const m = /^(\d+):(\d+)$/.exec(String(key || ''));
        return m ? { r: Number(m[1]), c: Number(m[2]) } : null;
    }

    function inferType(value) {
        if (typeof value === 'number') return 'number';
        if (typeof value === 'boolean') return 'boolean';
        if (value instanceof Date) return 'date';
        return 'string';
    }

    function hasKeys(obj) {
        return !!obj && typeof obj === 'object' && Object.keys(obj).length > 0;
    }

    function clone(obj) {
        return obj == null ? obj : JSON.parse(JSON.stringify(obj));
    }

    // ------------------------------------------------------------- legacy → v2

    function toV2Sheet(sheet) {
        const data = Array.isArray(sheet.data) ? sheet.data : [];
        const fonts = sheet.fonts && typeof sheet.fonts === 'object' ? sheet.fonts : {};
        const borders = sheet.borders && typeof sheet.borders === 'object' ? sheet.borders : {};
        const colWidths = sheet.colWidths && typeof sheet.colWidths === 'object' ? sheet.colWidths : {};
        const rowHeights = sheet.rowHeights && typeof sheet.rowHeights === 'object' ? sheet.rowHeights : {};
        const merges = Array.isArray(sheet.merges) ? sheet.merges : [];

        let maxRow = data.length;
        let maxCol = 0;
        for (const row of data) {
            if (Array.isArray(row)) maxCol = Math.max(maxCol, row.length);
        }
        for (const key of Object.keys(fonts)) {
            const rc = keyRC(key);
            if (rc) { maxRow = Math.max(maxRow, rc.r + 1); maxCol = Math.max(maxCol, rc.c + 1); }
        }
        for (const key of Object.keys(borders)) {
            const rc = keyRC(key);
            if (rc) { maxRow = Math.max(maxRow, rc.r + 1); maxCol = Math.max(maxCol, rc.c + 1); }
        }
        // rowHeights / colWidths хранятся 1-based (номер строки/столбца Excel)
        for (const key of Object.keys(rowHeights)) {
            const n = Number(key);
            if (Number.isFinite(n) && n > 0) maxRow = Math.max(maxRow, n);
        }
        for (const key of Object.keys(colWidths)) {
            const n = Number(key);
            if (Number.isFinite(n) && n > 0) maxCol = Math.max(maxCol, n);
        }
        for (const m of merges) {
            if (!m) continue;
            if (Number.isFinite(Number(m.r1))) maxRow = Math.max(maxRow, Number(m.r1) + 1);
            if (Number.isFinite(Number(m.c1))) maxCol = Math.max(maxCol, Number(m.c1) + 1);
        }

        const columns = [];
        for (let c = 0; c < maxCol; c++) {
            const width = colWidths[String(c + 1)];
            const col = {
                id: 'col-' + columnName(c + 1),
                index: c,
                name: columnName(c + 1),
                content: '',
                cells: []
            };
            if (width != null && width !== '') col.width = Number(width);
            columns.push(col);
        }

        const rows = [];
        for (let r = 0; r < maxRow; r++) {
            const height = rowHeights[String(r + 1)];
            const row = {
                id: 'row-' + (r + 1),
                index: r,
                name: String(r + 1),
                content: '',
                cells: []
            };
            if (height != null && height !== '') row.height = Number(height);
            rows.push(row);
        }

        const cells = [];
        for (let r = 0; r < maxRow; r++) {
            const line = Array.isArray(data[r]) ? data[r] : [];
            for (let c = 0; c < maxCol; c++) {
                const value = line[c];
                const font = fonts[`${r}:${c}`];
                const border = borders[`${r}:${c}`];
                const hasContent = value !== undefined && value !== null && value !== '';
                const hasStyle = hasKeys(font) || hasKeys(border);
                if (!hasContent && !hasStyle) continue;

                const name = columnName(c + 1) + (r + 1);
                const cell = {
                    id: 'cell-' + name,
                    index: cells.length,
                    row: r + 1,
                    column: columnName(c + 1),
                    name,
                    content: value === undefined || value === null ? '' : value
                };
                cell.type = inferType(value);
                const style = {};
                if (hasKeys(font)) {
                    for (const [k, v] of Object.entries(font)) style[k] = v;
                }
                if (hasKeys(border)) style.border = clone(border);
                if (Object.keys(style).length) cell.style = style;

                cells.push(cell);
                rows[r].cells.push(cell.id);
                columns[c].cells.push(cell.id);
            }
        }

        const out = { name: sheet.name };
        // прочие поля листа не теряем (кроме перечисленных legacy-полей)
        const known = new Set(['name', 'data', 'fonts', 'borders', 'colWidths', 'rowHeights', 'merges', 'zoom', 'rows', 'cols']);
        for (const [k, v] of Object.entries(sheet)) if (!known.has(k)) out[k] = v;
        out.columns = columns;
        out.rows = rows;
        out.cells = cells;
        if (merges.length) out.merges = clone(merges);
        if (typeof sheet.zoom === 'number') out.zoom = sheet.zoom;
        const viewRows = Number(sheet.rows) || 0;
        const viewCols = Number(sheet.cols) || 0;
        out.view = { rows: viewRows, cols: viewCols };
        return out;
    }

    function toV2(workbook) {
        if (!workbook || !Array.isArray(workbook.sheets)) return workbook;
        const out = {};
        for (const [k, v] of Object.entries(workbook)) if (k !== 'sheets') out[k] = v;
        out.schema = SCHEMA;
        out.sheets = workbook.sheets.map(toV2Sheet);
        return out;
    }

    // ------------------------------------------------------------- v2 → legacy

    function fromV2Sheet(sheet) {
        const columns = Array.isArray(sheet.columns) ? sheet.columns : [];
        const rows = Array.isArray(sheet.rows) ? sheet.rows : [];
        const cells = Array.isArray(sheet.cells) ? sheet.cells : [];
        const merges = Array.isArray(sheet.merges) ? clone(sheet.merges) : [];
        const viewRows = sheet.view && Number(sheet.view.rows) || 0;
        const viewCols = sheet.view && Number(sheet.view.cols) || 0;

        let maxRow = rows.length;
        let maxCol = columns.length;
        const colPos = new Map();
        columns.forEach((col, i) => {
            const pos = columnIndex(col && col.name) || (i + 1);
            colPos.set(String(col && col.name), pos);
            maxCol = Math.max(maxCol, pos);
        });
        for (const cell of cells) {
            const r = Number(cell && cell.row);
            const c = colPos.get(String(cell && cell.column)) || columnIndex(cell && cell.column);
            if (Number.isFinite(r) && r > 0) maxRow = Math.max(maxRow, r);
            if (Number.isFinite(c) && c > 0) maxCol = Math.max(maxCol, c);
        }
        for (const m of merges) {
            if (!m) continue;
            if (Number.isFinite(Number(m.r1))) maxRow = Math.max(maxRow, Number(m.r1) + 1);
            if (Number.isFinite(Number(m.c1))) maxCol = Math.max(maxCol, Number(m.c1) + 1);
        }

        const data = [];
        for (let r = 0; r < maxRow; r++) {
            const line = new Array(maxCol).fill('');
            data.push(line);
        }
        const fonts = {};
        const borders = {};
        for (const cell of cells) {
            if (!cell) continue;
            const r = Number(cell.row) - 1;
            const c = (colPos.get(String(cell.column)) || columnIndex(cell.column)) - 1;
            if (r < 0 || c < 0 || r >= maxRow || c >= maxCol) continue;
            data[r][c] = cell.content == null ? '' : cell.content;
            const style = cell.style;
            if (hasKeys(style)) {
                const font = {};
                for (const [k, v] of Object.entries(style)) {
                    if (k === 'border') borders[`${r}:${c}`] = clone(v);
                    else font[k] = v;
                }
                if (Object.keys(font).length) fonts[`${r}:${c}`] = font;
            }
        }

        const colWidths = {};
        columns.forEach((col, i) => {
            if (!col || col.width == null || col.width === '') return;
            const pos = colPos.get(String(col.name)) || (i + 1);
            colWidths[String(pos)] = Number(col.width);
        });
        const rowHeights = {};
        rows.forEach((row, i) => {
            if (!row || row.height == null || row.height === '') return;
            const pos = Number(row.name) || (i + 1);
            rowHeights[String(pos)] = Number(row.height);
        });

        const out = { name: sheet.name };
        const known = new Set(['name', 'columns', 'rows', 'cells', 'merges', 'zoom', 'view']);
        for (const [k, v] of Object.entries(sheet)) if (!known.has(k)) out[k] = v;
        out.data = data;
        if (Object.keys(fonts).length) out.fonts = fonts;
        if (Object.keys(colWidths).length) out.colWidths = colWidths;
        if (Object.keys(rowHeights).length) out.rowHeights = rowHeights;
        if (Object.keys(borders).length) out.borders = borders;
        if (merges.length) out.merges = merges;
        if (typeof sheet.zoom === 'number') out.zoom = sheet.zoom;
        if (viewRows) out.rows = viewRows;
        if (viewCols) out.cols = viewCols;
        return out;
    }

    function fromV2(json) {
        if (!isV2(json)) return json;
        const out = {};
        for (const [k, v] of Object.entries(json)) if (k !== 'sheets' && k !== 'schema') out[k] = v;
        out.sheets = json.sheets.map(fromV2Sheet);
        return out;
    }

    // ------------------------------------------------------------- helpers

    /** legacy оставляем как есть; v2 разворачиваем в legacy. */
    function normalize(obj) {
        return isV2(obj) ? fromV2(obj) : obj;
    }

    /** Текст файла: если это v2-документ — вернуть legacy-JSON, иначе исходный текст. */
    function normalizeContent(text) {
        if (typeof text !== 'string') return text;
        const trimmed = text.trim();
        if (!trimmed || trimmed[0] !== '{') return text;
        try {
            const obj = JSON.parse(trimmed);
            if (isV2(obj)) return JSON.stringify(fromV2(obj), null, 2);
        } catch (e) { /* не JSON — оставляем как есть */ }
        return text;
    }

    /** Текст файла: legacy-документ excel → v2-JSON. Остальное не трогаем. */
    function toV2Content(text) {
        if (typeof text !== 'string') return text;
        const trimmed = text.trim();
        if (!trimmed || trimmed[0] !== '{') return text;
        try {
            const obj = JSON.parse(trimmed);
            if (obj && obj.schema !== SCHEMA && Array.isArray(obj.sheets)) {
                return JSON.stringify(toV2(obj), null, 2) + '\n';
            }
        } catch (e) { /* не JSON — оставляем как есть */ }
        return text;
    }

    /** Проверка v2-структуры. Возвращает массив ошибок (пусто = ок). */
    function validate(json) {
        const errors = [];
        if (!isV2(json)) return ['не schema: 2'];
        json.sheets.forEach((sheet, si) => {
            const where = `sheets[${si}]`;
            const columns = Array.isArray(sheet.columns) ? sheet.columns : null;
            const rows = Array.isArray(sheet.rows) ? sheet.rows : null;
            const cells = Array.isArray(sheet.cells) ? sheet.cells : null;
            if (!columns) errors.push(`${where}: columns не массив`);
            if (!rows) errors.push(`${where}: rows не массив`);
            if (!cells) errors.push(`${where}: cells не массив`);
            if (!columns || !rows || !cells) return;

            const colNames = new Set();
            columns.forEach((col, i) => {
                if (!col || typeof col.name !== 'string' || !/^[A-Z]+$/.test(col.name)) {
                    errors.push(`${where}.columns[${i}]: name должен быть A..Z`);
                    return;
                }
                if (colNames.has(col.name)) errors.push(`${where}.columns: дубль ${col.name}`);
                colNames.add(col.name);
            });
            const rowNames = new Set();
            rows.forEach((row, i) => {
                if (!row || !Number.isInteger(Number(row.name)) || Number(row.name) < 1) {
                    errors.push(`${where}.rows[${i}]: name должен быть целым >= 1`);
                    return;
                }
                if (rowNames.has(String(row.name))) errors.push(`${where}.rows: дубль ${row.name}`);
                rowNames.add(String(row.name));
            });

            const ids = new Set();
            const pairs = new Set();
            const byId = new Map();
            cells.forEach((cell, i) => {
                if (!cell || !cell.id) { errors.push(`${where}.cells[${i}]: нет id`); return; }
                if (ids.has(cell.id)) errors.push(`${where}.cells: дубль id ${cell.id}`);
                ids.add(cell.id);
                byId.set(cell.id, cell);
                const r = Number(cell.row);
                if (!Number.isInteger(r) || r < 1) errors.push(`${where}.cells[${i}]: row должен быть целым >= 1`);
                if (!colNames.has(String(cell.column))) errors.push(`${where}.cells[${i}]: нет колонки ${cell.column}`);
                const pair = `${cell.row}:${cell.column}`;
                if (pairs.has(pair)) errors.push(`${where}.cells: дубль (row,column) ${pair}`);
                pairs.add(pair);
                const expected = String(cell.column) + String(cell.row);
                if (cell.name !== expected) errors.push(`${where}.cells[${i}]: name ${cell.name} != ${expected}`);
            });

            const checkRefs = (owner, list, field) => {
                if (!Array.isArray(list)) return;
                list.forEach(id => {
                    const cell = byId.get(id);
                    if (!cell) { errors.push(`${where}.${owner}: ссылка на несуществующую cell ${id}`); return; }
                    if (owner === 'rows') {
                        if (String(cell.row) !== String(field)) errors.push(`${where}.rows: cell ${id} не из строки ${field}`);
                    } else {
                        if (String(cell.column) !== String(field)) errors.push(`${where}.columns: cell ${id} не из колонки ${field}`);
                    }
                });
            };
            rows.forEach(row => checkRefs('rows', row && row.cells, row && row.name));
            columns.forEach(col => checkRefs('columns', col && col.cells, col && col.name));

            for (const m of Array.isArray(sheet.merges) ? sheet.merges : []) {
                if (!m || !Number.isInteger(Number(m.r0)) || !Number.isInteger(Number(m.c0)) ||
                    !Number.isInteger(Number(m.r1)) || !Number.isInteger(Number(m.c1)) ||
                    Number(m.r1) < Number(m.r0) || Number(m.c1) < Number(m.c0) ||
                    Number(m.r1) >= rows.length || Number(m.c1) >= columns.length) {
                    errors.push(`${where}.merges: некорректный диапазон ${JSON.stringify(m)}`);
                }
            }
        });
        return errors;
    }

    return {
        SCHEMA,
        isV2, columnName, columnIndex,
        toV2, fromV2, normalize, normalizeContent, toV2Content, validate
    };
})();

// Удобно для bun-скриптов миграции/тестов; в браузере безвредно.
if (typeof globalThis !== 'undefined') globalThis.SchemaV2 = SchemaV2;
