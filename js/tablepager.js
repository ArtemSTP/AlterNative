/**
 * TablePaginator — общий алгоритм нарезки таблицы на страницы.
 *
 * Вход: индексы строк тела (без заголовка). На каждой странице первой
 * идёт строка-заголовок, затем столько строк, сколько помещается.
 * Результат — массив объектов { index, rows, height }: index задаёт
 * порядок страниц, rows — индексы строк, попавших на страницу.
 */
const TablePaginator = (() => {
    function paginate(rows, options) {
        const opts = options || {};
        const pageHeight = Number(opts.pageHeight) || 0;
        let firstAvailable = Number(opts.firstAvailable);
        if (!Number.isFinite(firstAvailable)) firstAvailable = pageHeight;

        const headerHeight = Number(opts.headerHeight) || 0;
        const rowHeight = opts.rowHeight;
        if (typeof rowHeight !== 'function') {
            throw new Error('TablePaginator: нужен rowHeight(row)');
        }

        const remaining = rows.slice();
        const chunks = [];
        let first = true;

        while (remaining.length) {
            const available = first ? firstAvailable : pageHeight;
            const chunk = [];
            let used = headerHeight;

            while (remaining.length) {
                const height = rowHeight(remaining[0]);
                if (chunk.length && used + height > available) break;
                chunk.push(remaining.shift());
                used += height;
            }

            // Одна строка выше страницы — показываем её как есть
            if (!chunk.length && remaining.length) {
                const row = remaining.shift();
                chunk.push(row);
                used += rowHeight(row);
            }

            chunks.push({ index: chunks.length, rows: chunk, height: used });
            first = false;
        }

        return chunks;
    }

    return { paginate };
})();
