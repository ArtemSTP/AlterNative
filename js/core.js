/**
 * Core — оркестратор: связывает адаптер, конвертер, дерево и таблицу
 */
const Core = (() => {
    let setStatus = () => {};
    let api = GitLabAPI;
    let mode = 'gitlab';
    let folder = '';
    let treeItems = [];

    let currentPath = null;
    let baseCommitId = null;
    let currentLinks = null;
    let pendingLogs = [];
    let forceCreate = false;
    let importName = null;
    let viewMode = 'sheet';
    let onViewMode = null;

    function setBackend(provider) {
        if (provider === 'github') {
            mode = 'github';
            api = GitHubAPI;
        } else {
            mode = 'gitlab';
            api = GitLabAPI;
        }
    }

    function init(options) {
        const opts = options || {};
        if (opts.status) setStatus = opts.status;
        if (opts.onViewMode) onViewMode = opts.onViewMode;

        if (opts.mode === 'local') {
            mode = 'local';
            api = LocalAPI;
            LocalAPI.init(opts.localUrl);
            folder = '';
        } else {
            setBackend(opts.provider);
        }
    }

    function status(text, cls) {
        setStatus(text, cls);
    }

    function getMode() {
        return mode;
    }

    function getCurrentPath() {
        return currentPath;
    }

    function getViewMode() {
        return viewMode;
    }

    function setViewMode(mode) {
        viewMode = mode === 'document' ? 'document' : 'sheet';
        if (onViewMode) onViewMode(viewMode);
    }

    function dirName(path) {
        const parts = String(path || '').split('/');
        parts.pop();
        return parts.join('/');
    }

    function getTreeItems() {
        return treeItems;
    }

    /** Связи открытого документа (ключ links в JSON). */
    function getLinks() {
        return Array.isArray(currentLinks) ? currentLinks : [];
    }

    function clearLinks() {
        currentLinks = null;
    }

    /** Незафиксированные правки документа (ключ logs). */
    function setLogs(value) {
        pendingLogs = value == null ? [] : value;
    }

    function getLogs() {
        return pendingLogs;
    }

    function normalizePath(value) {
        let path = String(value || '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
        path = path.replace(/^\/+/, '');
        if (!path) return '';

        const parts = path.split('/');
        if (parts.some(p => !p || p === '.' || p === '..')) return '';

        if (!/\.json$/i.test(path)) path += '.json';
        return path;
    }

    // Путь из диалога относительный: при выбранной папке проекта
    // новый файл должен попасть внутрь неё, а не в корень репозитория.
    function resolveSavePath(value) {
        const path = normalizePath(value);
        if (!path || !folder) return path;
        if (path === folder || path.indexOf(folder + '/') === 0) return path;
        return folder + '/' + path;
    }

    function ensureReady() {
        if (!api.isInitialized()) {
            if (mode === 'local') {
                throw new Error('Локальный сервис не настроен. Проверьте local_api в config.yaml.');
            }
            throw new Error(mode === 'github'
                ? 'Сначала подключите репозиторий GitHub (owner/repo). Для приватного репозитория нужен PAT.'
                : 'Сначала загрузите проект GitLab (URL и Private Token).');
        }
    }

    /**
     * @param {{render?: boolean}} [options] — render: false обновляет список
     *   файлов, не перерисовывая панель (нужно при активном виртуальном дереве)
     */
    async function reloadTree(options) {
        ensureReady();
        status('Загрузка дерева файлов…', 'saving');
        const raw = await api.getTree(mode === 'local' ? '' : folder);

        // Служебная папка old не должна попадать ни в один список интерфейса
        const items = raw.filter(item => {
            const path = String((item && item.path) || '');
            return path !== 'old' && path.indexOf('old/') !== 0;
        });

        treeItems = items;
        if (!options || options.render !== false) TreeView.render(items);

        const files = items.filter(i => i.type === 'blob');
        status(`Файлов: ${files.length}`, 'saved');
        return items;
    }

    async function loadProject({ projectUrl, token, ref, folder: projectFolder, provider }) {
        if (mode === 'local') {
            return reloadTree();
        }

        setBackend(provider);

        // GitHub-репозиторий может быть публичным: токен нужен только для записи
        if (!projectUrl || (!token && mode !== 'github')) {
            throw new Error(mode === 'github'
                ? 'Укажите репозиторий GitHub (owner/repo)'
                : 'Укажите URL проекта GitLab и Private Token');
        }

        if (mode === 'github') GitHubAPI.init(projectUrl, token, ref);
        else GitLabAPI.init(projectUrl, token, ref);

        folder = (projectFolder || '').replace(/^\/+|\/+$/g, '');

        // Документ предыдущего проекта больше не актуален
        currentPath = null;
        baseCommitId = null;
        forceCreate = false;
        currentLinks = null;
        importName = null;
        setViewMode('sheet');
        DocView.clear();
        SheetView.setWorkbook(SheetView.emptyWorkbook());

        return reloadTree();
    }

    async function openFile(path) {
        ensureReady();
        status(`Чтение ${path}…`, 'saving');
        const file = await api.readFile(path);

        // Markdown читается браузером и превращается в JSON-документ
        if (/\.md$/i.test(path)) {
            const documentJson = MarkdownDoc.parse(file.content, { type: 'markdown' });
            SheetView.setWorkbook(SheetView.emptyWorkbook());
            setViewMode('document');
            DocView.setDocument(documentJson, { base: dirName(path) });

            currentPath = null;
            baseCommitId = null;
            forceCreate = false;
            importName = path.split('/').pop().replace(/\.md$/i, '.json');

            status(`${path} — блоков: ${documentJson.blocks.length}`, 'saved');
            return true;
        }

        let parsed = null;
        try { parsed = JSON.parse(file.content); } catch (e) { parsed = null; }

        // Сохранённый JSON-документ открывается как документ, а не как таблица
        if (parsed && MarkdownDoc.isDocument(parsed)) {
            SheetView.setWorkbook(SheetView.emptyWorkbook());
            setViewMode('document');
            DocView.setDocument(parsed, { base: dirName(path) });

            currentPath = path;
            baseCommitId = file.lastCommitId;
            forceCreate = false;
            importName = null;
            currentLinks = Array.isArray(parsed.links) ? parsed.links : null;

            status(`${path} — блоков: ${parsed.blocks.length}`, 'saved');
            return true;
        }

        const json = Converter.parse(file.content);
        setViewMode('sheet');
        DocView.clear();
        SheetView.setWorkbook(json);
        currentPath = path;
        baseCommitId = file.lastCommitId;
        forceCreate = false;
        importName = null;
        currentLinks = Array.isArray(json.links) ? json.links : null;

        status(`${path} — листов: ${json.sheets.length}`, 'saved');
        return true;
    }

    function buildJson() {
        if (viewMode === 'document' && DocView.hasDocument()) {
            const doc = DocView.serializeDocument();
            if (MarkdownDoc.DOC_TYPES.indexOf(doc.type) === -1) doc.type = 'markdown';

            // links/logs приходят из открытого файла — их состоянием управляют
            // Core.clearLinks и Core.setLogs, иначе сохранение вернёт старые связи
            delete doc.links;
            delete doc.logs;

            // Связи с другими документами переживают сохранение
            if (Array.isArray(currentLinks) && currentLinks.length) {
                doc.links = currentLinks;
            }

            doc.logs = pendingLogs == null ? [] : pendingLogs;

            return JSON.stringify(doc, null, 2) + '\n';
        }

        const workbook = SheetView.getWorkbook();
        const out = Object.assign({ type: workbook.type || 'table' }, workbook);

        delete out.links;
        delete out.logs;

        if (Array.isArray(currentLinks) && currentLinks.length) {
            out.links = currentLinks;
        }

        out.logs = pendingLogs == null ? [] : pendingLogs;

        // persisted-формат — schema 2 (columns/rows/cells); в памяти остаётся legacy
        const v2 = typeof SchemaV2 !== 'undefined' ? SchemaV2.toV2(out) : out;
        return JSON.stringify(v2, null, 2) + '\n';
    }

    async function save() {
        ensureReady();
        if (!currentPath) {
            throw new Error('Не указан путь сохранения');
        }

        // Если базовая версия неизвестна — узнаём актуальный last_commit_id,
        // чтобы не перезаписать чужие правки вслепую.
        let commitId = baseCommitId;
        if (!commitId && !forceCreate) {
            try {
                // metaOnly: нужен только sha, содержимое большого файла не скачиваем
                commitId = (await api.readFile(currentPath, true)).lastCommitId;
            } catch (e) {
                if (e.status !== 404) throw e;
                forceCreate = true;
            }
        }

        status('Сохранение…', 'saving');
        const result = await api.saveFile(
            currentPath,
            buildJson(),
            `Update ${currentPath} via Excel Viewer`,
            commitId,
            forceCreate
        );

        // Обновляем базовую версию, чтобы следующий коммит делался поверх нашего.
        // GitHub возвращает новый sha прямо в ответе на PUT — лишний GET не нужен.
        baseCommitId = (result && result.content && result.content.sha) || null;
        forceCreate = false;
        if (!baseCommitId) {
            try {
                baseCommitId = (await api.readFile(currentPath, true)).lastCommitId;
            } catch (e) {
                // Не критично: при следующем сохранении id будет запрошен заново.
            }
        }

        if (viewMode === 'document') DocView.markSaved();
        else SheetView.markSaved();
        status(`Сохранено: ${currentPath}`, 'saved');
        return currentPath;
    }

    async function pathExists(path) {
        ensureReady();
        try {
            await api.readFile(resolveSavePath(path), true);
            return true;
        } catch (e) {
            if (e.status === 404) return false;
            throw e;
        }
    }

    /**
     * Прочитать файл репозитория без открытия в редакторе (для копирования).
     */
    async function readRaw(path) {
        ensureReady();
        const target = resolveSavePath(path);
        if (!target) throw new Error('Недопустимый путь: ' + path);
        const file = await api.readFile(target);
        // schema 2 → legacy на входе: остальной код работает с data/сторонами карт
        if (file && typeof file.content === 'string' && typeof SchemaV2 !== 'undefined') {
            file.content = SchemaV2.normalizeContent(file.content);
        }
        return file;
    }

    /**
     * Записать файл без открытия в редакторе (для копирования).
     */
    async function writeRaw(path, content) {
        ensureReady();
        const target = resolveSavePath(path);
        if (!target) throw new Error('Недопустимый путь: ' + path);

        // legacy-документ excel → schema 2 на выходе (копии/шаги/мерж)
        if (typeof SchemaV2 !== 'undefined') content = SchemaV2.toV2Content(content);

        let exists = false;
        let sha = null;

        try {
            const meta = await api.readFile(target, true);
            exists = true;
            sha = meta.lastCommitId;
        } catch (e) {
            if (e.status !== 404) throw e;
        }

        const result = await api.saveFile(target, content, 'copy: ' + target,
            sha, !exists);

        // Служебная запись в открытый файл (logs) меняет его версию.
        // Без обновления baseCommitId следующее «Сохранить» упадёт с конфликтом.
        if (target === currentPath) {
            baseCommitId = (result && result.content && result.content.sha) || null;
            if (!baseCommitId) {
                try {
                    baseCommitId = (await api.readFile(target, true)).lastCommitId;
                } catch (e) { /* узнаем при следующем сохранении */ }
            }
        }

        return result;
    }

    async function saveAs(path) {
        ensureReady();
        const target = resolveSavePath(path);
        if (!target) throw new Error('Недопустимый путь сохранения');

        currentPath = target;
        baseCommitId = null;
        forceCreate = false;
        importName = null;

        try {
            const existing = await api.readFile(target, true);
            baseCommitId = existing.lastCommitId;
        } catch (e) {
            if (e.status !== 404) {
                currentPath = null;
                throw e;
            }
            forceCreate = true;
        }

        return save();
    }

    function activateDocument(documentJson, sourceName) {
        currentPath = null;
        baseCommitId = null;
        forceCreate = false;
        importName = String(sourceName || 'документ')
            .replace(/\.(md|markdown|docx)$/i, '') + '.json';

        SheetView.setWorkbook(SheetView.emptyWorkbook());
        setViewMode('document');
        DocView.setDocument(documentJson);
    }

    async function importMarkdown(file) {
        status(`Чтение ${file.name}…`, 'saving');
        const text = await Converter.readText(file);
        const documentJson = MarkdownDoc.parse(text, { type: 'markdown' });
        activateDocument(documentJson, file.name);
        status(`Импортирован ${file.name}. Нажмите «Сохранить», чтобы сохранить JSON.`, 'saved');
        return true;
    }

    async function importDocx(file) {
        status(`Чтение ${file.name}…`, 'saving');
        let documentJson;
        try {
            documentJson = await DocxConverter.parse(await Converter.readFile(file));
        } catch (e) {
            throw new Error('Не удалось прочитать .docx: ' + (e.message || e));
        }
        activateDocument(documentJson, file.name);
        status(`Импортирован ${file.name}. Нажмите «Сохранить», чтобы сохранить JSON.`, 'saved');
        return true;
    }

    async function importFile(file) {
        const name = String(file && file.name || '');
        if (/\.xlsx$/i.test(name)) return importXlsx(file);
        if (/\.(md|markdown)$/i.test(name)) return importMarkdown(file);
        if (/\.docx$/i.test(name)) return importDocx(file);
        throw new Error('Поддерживаются файлы .xlsx, .docx и .md');
    }

    /**
     * Создать новый пустой документ выбранного типа.
     * «Документ» — это страница markdown (.md); отдельного типа больше нет.
     * @param {'table'|'document'|'markdown'} type
     */
    function createNew(type) {
        currentPath = null;
        baseCommitId = null;
        forceCreate = false;
        currentLinks = null;

        if (type === 'table') {
            importName = 'таблица.json';
            setViewMode('sheet');
            DocView.clear();
            SheetView.setWorkbook(SheetView.emptyWorkbook());
            status('Создана таблица. Нажмите «Сохранить», чтобы выбрать путь.', 'saved');
            return 'table';
        }

        // Любой документ создаётся как .md-страница
        const docType = 'markdown';
        importName = type === 'document' ? 'документ.json' : 'страница.json';

        // Новый документ пустой: одна страница без блоков.
        // Блоки добавляются командой block (или кликом по пустому месту).
        const documentJson = MarkdownDoc.emptyDocument(docType);

        SheetView.setWorkbook(SheetView.emptyWorkbook());
        setViewMode('document');
        DocView.setDocument(documentJson);
        status('Создан документ .md. Введите block в строке команд, чтобы добавить блок, ' +
            'или начните печатать в абзаце. «Сохранить» выберет путь.', 'saved');
        return docType;
    }

    async function importXlsx(file) {
        if (!/\.xlsx$/i.test(file.name)) {
            throw new Error('Поддерживается только формат .xlsx');
        }

        status(`Чтение ${file.name}…`, 'saving');
        let json;
        try {
            const buffer = await Converter.readFile(file);
            json = Converter.parse(await Converter.xlsxToJson(buffer));
        } catch (e) {
            throw new Error('Не удалось прочитать .xlsx: ' + (e.message || e));
        }

        setViewMode('sheet');
        DocView.clear();
        SheetView.setWorkbook(json);
        currentPath = null;
        baseCommitId = null;
        forceCreate = false;
        importName = file.name;

        status(`Импортирован ${file.name}. Нажмите «Сохранить», чтобы выбрать путь в папке json.`, 'saved');
        return true;
    }

    function exportBaseName() {
        if (currentPath) return currentPath.split('/').pop().replace(/\.json$/i, '');

        if (importName) {
            return importName
                .replace(/\.json$/i, '')
                .replace(/\.(xlsx|docx|md|markdown)$/i, '');
        }

        const type = getDocumentType();
        return type === 'table' ? 'таблица' : type === 'document' ? 'документ' : 'страница';
    }

    async function exportXlsx() {
        if (viewMode === 'document') {
            throw new Error('Экспорт .xlsx доступен только для таблиц');
        }
        if (!SheetView.getActiveSheet()) {
            throw new Error('Нет открытой таблицы');
        }

        status('Формирование .xlsx…', 'saving');
        // Экспортируем текущее содержимое из памяти — репозиторий для этого не нужен
        let buffer;
        try {
            buffer = await Converter.jsonToXlsx(SheetView.getWorkbook());
        } catch (e) {
            throw new Error('Не удалось сформировать .xlsx: ' + (e.message || e));
        }

        const name = String(exportBaseName()).replace(/[\\/:*?"<>|]+/g, '_') + '.xlsx';
        Converter.download(buffer, name);
        status(`Файл сформирован: ${name}`, 'saved');
        return name;
    }

    function getDocumentType() {
        if (viewMode === 'document' && DocView.hasDocument()) {
            return MarkdownDoc.documentType(DocView.getDocument());
        }
        return 'table';
    }

    // Перед снимком дожидаемся загрузки картинок: страницы могли пересобраться
    // после раскрытия cut, а img стоит с loading="lazy".
    async function waitForPageImages() {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
            const images = [];
            DocView.getPageElements().forEach(page => {
                page.querySelectorAll('img').forEach(img => {
                    img.loading = 'eager';
                    images.push(img);
                });
            });
            if (images.every(img => img.complete)) return;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
    }

    /**
     * PDF блочной (векторной) сборкой: текст остаётся текстом,
     * таблицы — таблицами, cut и note рисуются по макету.
     */
    async function buildPdfFromPages() {
        const doc = DocView.getDocument();
        if (!doc) throw new Error('Нет открытого документа');

        status('Формирование .pdf…', 'saving');
        return PdfConverter.build(doc);
    }

    /**
     * Скачать текущий документ в формате, заданном его типом:
     * таблица → .xlsx, документ → .docx, страница markdown → .md.
     */
    async function exportCurrent(format) {
        if (viewMode !== 'document') return exportXlsx();
        if (!DocView.hasDocument()) throw new Error('Нет открытого документа');

        const type = getDocumentType();
        const base = String(exportBaseName()).replace(/[\\/:*?"<>|]+/g, '_');
        const target = type === 'document' ? 'docx' : (format || 'md');

        if (target === 'pdf') {
            status('Формирование .pdf…', 'saving');
            let buffer;
            try {
                buffer = await buildPdfFromPages();
            } catch (e) {
                throw new Error('Не удалось сформировать .pdf: ' + (e.message || e));
            }
            const name = base + '.pdf';
            Converter.download(buffer, name, 'application/pdf');
            status(`Файл сформирован: ${name}`, 'saved');
            return name;
        }

        if (target === 'docx') {
            status('Формирование .docx…', 'saving');
            let buffer;
            try {
                buffer = DocxConverter.build(DocView.getDocument());
            } catch (e) {
                throw new Error('Не удалось сформировать .docx: ' + (e.message || e));
            }
            const name = base + '.docx';
            Converter.download(buffer, name,
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
            status(`Файл сформирован: ${name}`, 'saved');
            return name;
        }

        status('Формирование .md…', 'saving');
        const name = base + '.md';
        const text = MarkdownDoc.stringify(DocView.getDocument());
        Converter.download(text, name, 'text/markdown;charset=utf-8');
        status(`Файл сформирован: ${name}`, 'saved');
        return name;
    }

    function getImportName() {
        return importName;
    }

    /**
     * Прочитать таблицу для команды add: JSON-файл из текущего проекта.
     * Путь — как в дереве; в локальном режиме — относительно sandbox/json.
     */
    async function readTableSource(path) {
        ensureReady();
        let target = String(path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
        if (!target) throw new Error('Укажите имя файла таблицы');

        const isMarkdown = /\.(md|markdown)$/i.test(target);
        if (!isMarkdown && !/\.json$/i.test(target)) target += '.json';

        if (folder && target !== folder && target.indexOf(folder + '/') !== 0) {
            target = folder + '/' + target;
        }

        const file = await api.readFile(target);
        if (file && typeof file.content === 'string' && typeof SchemaV2 !== 'undefined') {
            file.content = SchemaV2.normalizeContent(file.content);
        }

        if (isMarkdown) {
            const table = MarkdownDoc.firstTable(file.content);
            if (!table) throw new Error(`В файле ${target} нет markdown-таблицы`);
            return { rows: table.rows, rich: table.rich };
        }

        let obj;
        try {
            obj = JSON.parse(file.content);
        } catch (e) {
            throw new Error(`Файл ${target} не является JSON`);
        }
        return { rows: DocView.rowsFromJson(obj), rich: false };
    }

    /** Прочитать таблицу для команды add: JSON- или .md-файл из проекта. */
    async function readTableRows(path) {
        return (await readTableSource(path)).rows;
    }

    /**
     * Удалить файл из репозитория и дерева.
     * @param {string} path
     */
    async function deleteFile(path) {
        ensureReady();

        let target = String(path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
        if (!target) throw new Error('Не указан файл для удаления');
        if (folder && target !== folder && target.indexOf(folder + '/') !== 0) {
            target = folder + '/' + target;
        }

        await api.deleteFile(target);
        treeItems = treeItems.filter(item => item.path !== target);

        if (currentPath === target) {
            currentPath = null;
            baseCommitId = null;
            forceCreate = false;
            if (viewMode === 'document') {
                DocView.clear();
            } else {
                SheetView.setWorkbook(SheetView.emptyWorkbook());
            }
        }

        status(`Удалён ${target}`, 'saved');
        return true;
    }

    /**
     * Принять документ, пришедший из split-предпросмотра, как новый
     * несохранённый документ: путь таблицы больше не актуален.
     */
    function adoptDocument() {
        currentPath = null;
        baseCommitId = null;
        forceCreate = false;
        importName = DocView.getDocument() &&
            DocView.getDocument().type === 'document' ? 'документ.json' : 'страница.json';
        viewMode = 'document';
    }

    function getState() {
        return { currentPath, baseCommitId, forceCreate, importName, viewMode };
    }

    function restoreState(state) {
        if (!state) return;
        currentPath = state.currentPath || null;
        baseCommitId = state.baseCommitId || null;
        forceCreate = !!state.forceCreate;
        importName = state.importName || null;
        if (state.viewMode) viewMode = state.viewMode;
    }

    return {
        init,
        loadProject,
        reloadTree,
        openFile,
        buildJson,
        save,
        saveAs,
        pathExists,
        readRaw,
        writeRaw,
        importFile,
        importXlsx,
        importMarkdown,
        importDocx,
        createNew,
        exportXlsx,
        exportCurrent,
        buildPdfFromPages,
        getDocumentType,
        exportBaseName,
        readTableRows,
        readTableSource,
        deleteFile,
        adoptDocument,
        getMode,
        getCurrentPath,
        getViewMode,
        setViewMode,
        getImportName,
        getTreeItems,
        getLinks,
        setLogs,
        getLogs,
        clearLinks,
        normalizePath,
        getState,
        restoreState
    };
})();
