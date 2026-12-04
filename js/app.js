/**
 * App — связка DOM и модулей
 */
(() => {
    const $ = (id) => document.getElementById(id);

    const appEl = $('app');
    const providerEl = $('provider');
    const btnTree = $('btn-tree');
    const treeBackdrop = $('tree-backdrop');
    const toolbarEl = $('toolbar');
    const btnSettings = $('btn-settings');
    const settingsPanel = $('settings-panel');
    const settingsMenu = $('settings-menu');
    const adminScreen = $('administration-screen');
    const adminStepForm = $('admin-step-form');
    const adminStepToken = $('admin-step-token');
    const adminStepDone = $('admin-step-done');
    const adminUsername = $('admin-username');
    const adminRole = $('admin-role');
    const adminBrowse = $('admin-browse');
    const adminBrowseList = $('admin-browse-list');
    const adminError = $('admin-error');
    const adminNext = $('admin-next');
    const adminClose = $('admin-close');
    const adminToken = $('admin-token');
    const adminTokenName = $('admin-token-name');
    const adminTokenError = $('admin-token-error');
    const adminSave = $('admin-save');
    const adminTokenBack = $('admin-token-back');
    const adminDoneName = $('admin-done-name');
    const adminDone = $('admin-done');
    const fileNameEl = $('file-name');
    const docContainer = $('doc-container');
    const narrowQuery = window.matchMedia('(max-width: 720px)');

    const loginScreen = $('login-screen');
    const loginForm = $('login-form');
    const loginPair = $('login-pair');
    const loginSecret = $('login-secret');
    const loginError = $('login-error');
    const loginHint = $('login-hint');
    const loginGuest = $('login-guest');
    const userBox = $('user-box');
    const btnUser = $('btn-user');
    const userNameEl = $('user-name');
    const userRoleEl = $('user-role');
    const userMenu = $('user-menu');
    const btnLogout = $('btn-logout');
    const btnActions = $('btn-actions');
    const actionsMenu = $('actions-menu');
    const mergePanel = $('merge-panel');
    const mergeUsers = $('merge-users');
    const mergeAccept = $('merge-accept');
    const mergeReject = $('merge-reject');
    const mergeOverlay = $('merge-overlay');
    const treePanelEl = $('tree-panel');
    const treeResizer = $('tree-resizer');
    const historyBtn = $('btn-history');
    const historyOverlay = $('history-overlay');
    const historyMenu = $('history-menu');

    let viewMode = 'sheet';
    let splitMode = false;
    let splitRestore = null;
    let virtualTreeMode = false;
    // Демо на GitHub/GitLab Pages: репозиторий из config.yaml
    let gitDemo = null;
    let currentCanEdit = true;
    let pendingSaveDir = '';
    // Пути, отмеченные в «Обзоре» экрана администрирования
    let adminPaths = [];
    let selectedFolderNode = null;
    let selectedNode = null;

    // Незафиксированные правки открытого документа: события (undo/redo)
    let eventLog = { events: [], cursor: 0, saveRequested: false };
    let eventAnchor = null;
    let logPersistTimer = 0;
    let logPersistWrite = null;

    function isNarrow() {
        return narrowQuery.matches;
    }

    function setTreeOpen(open) {
        if (!appEl) return;
        appEl.dataset.tree = open ? 'open' : 'closed';
        if (btnTree) {
            btnTree.setAttribute('aria-expanded', String(open));
            btnTree.title = open ? 'Скрыть дерево файлов' : 'Показать дерево файлов';
        }
        if (treeBackdrop) treeBackdrop.hidden = !(open && isNarrow());
        syncActionsShift();
        positionActionsMenu();

        // Дерево меняет ширину doc-container — странице нужен новый размер
        if (typeof DocView !== 'undefined' && viewMode === 'document' &&
            DocView.hasDocument()) {
            setTimeout(() => DocView.render(), 180);
        }
    }

    function toggleTree() {
        setTreeOpen(!appEl || appEl.dataset.tree !== 'open');
    }

    // Панель настроек лежит поверх header и сдвигает дерево с таблицей
    // на разницу высот; при закрытии сдвиг снимается.
    function syncSettingsShift() {
        if (!settingsPanel || settingsPanel.hidden) {
            if (appEl) appEl.style.removeProperty('--settings-shift');
            return;
        }
        const headerH = toolbarEl ? toolbarEl.offsetHeight : 0;
        const panelH = settingsPanel.offsetHeight;
        if (appEl) appEl.style.setProperty('--settings-shift', Math.max(0, panelH - headerH) + 'px');
    }

    function setSettingsOpen(open) {
        if (!settingsPanel || !btnSettings) return;
        settingsPanel.hidden = !open;
        btnSettings.setAttribute('aria-expanded', String(open));
        syncSettingsShift();
    }

    function toggleSettings() {
        if (settingsPanel) setSettingsOpen(settingsPanel.hidden);
    }

    /** Позиция меню настроек под кнопкой (только для создателя). */
    function positionSettingsMenu() {
        if (!settingsMenu || !btnSettings) return;
        const rect = btnSettings.getBoundingClientRect();
        const width = settingsMenu.offsetWidth || 220;
        settingsMenu.style.top = Math.round(rect.bottom) + 'px';
        settingsMenu.style.left = Math.max(8, Math.round(rect.right - width)) + 'px';
    }

    function closeSettingsMenu() {
        if (!settingsMenu) return;
        settingsMenu.hidden = true;
        if (btnSettings) btnSettings.setAttribute('aria-expanded', 'false');
    }

    function toggleSettingsMenu() {
        if (!settingsMenu || !btnSettings) return;

        if (!settingsMenu.hidden) {
            closeSettingsMenu();
            return;
        }

        positionSettingsMenu();
        settingsMenu.hidden = false;
        btnSettings.setAttribute('aria-expanded', 'true');
    }

    // Имя пользователя — ключ записи и имя папки: без пробелов и слешей
    const USERNAME_PATTERN = /^[A-Za-z0-9._-]{2,64}$/;

    function showAdminError(message) {
        // Ошибка показывается на том шаге, который сейчас виден
        const onToken = adminStepToken && !adminStepToken.hidden;
        const target = onToken ? adminTokenError : adminError;

        [adminError, adminTokenError].forEach(el => {
            if (!el) return;
            el.textContent = '';
            el.hidden = true;
        });

        if (!target) return;
        target.textContent = message || '';
        target.hidden = !message;
    }

    function setAdminStep(step) {
        if (adminStepForm) adminStepForm.hidden = step !== 'form';
        if (adminStepToken) adminStepToken.hidden = step !== 'token';
        if (adminStepDone) adminStepDone.hidden = step !== 'done';
        showAdminError('');
    }

    function updateAdminForm() {
        const name = adminUsername ? adminUsername.value.trim() : '';
        const isAdmin = adminRole ? adminRole.value === 'admin' : false;

        if (adminNext) adminNext.disabled = !name;
        if (adminBrowse) adminBrowse.disabled = !isAdmin;

        if (!isAdmin) adminPaths = [];
        if (adminBrowseList) {
            adminBrowseList.hidden = !(isAdmin && adminPaths.length > 0);
            adminBrowseList.textContent = adminPaths.length
                ? 'Отмечено: ' + adminPaths.join(', ')
                : '';
        }
    }

    function openAdministration() {
        if (!adminScreen) return;

        adminPaths = [];
        if (adminUsername) adminUsername.value = '';
        if (adminRole) adminRole.value = 'user';
        if (adminToken) adminToken.value = '';
        showAdminError('');
        setAdminStep('form');
        updateAdminForm();
        adminScreen.hidden = false;
        if (adminUsername) adminUsername.focus();
    }

    function closeAdministration() {
        if (adminScreen) adminScreen.hidden = true;
    }

    async function browseAdminDocuments() {
        const user = Identity.getCurrent();
        const provider = Identity.getProvider();
        if (!user || !provider || typeof provider.loadTree !== 'function') return;

        try {
            const filtered = Roles.filterTree(await provider.loadTree(), user);
            const shared = ((filtered && filtered.children) || [])
                .filter(node => node && node.owner === Roles.SHARED);

            const picked = await Dialog.pickDocuments(shared);
            if (!picked) return;

            adminPaths = picked;
            updateAdminForm();
        } catch (e) {
            showAdminError(e.message);
        }
    }

    /**
     * Личный раздел пользователя в tree.json: создаётся при регистрации,
     * повторно не дублируется.
     * @param {string} name
     * @returns {Promise<boolean>} true — раздел добавлен
     */
    async function ensurePersonalSection(name) {
        const file = await VirtualTree.read();
        if (!Array.isArray(file.json.children)) file.json.children = [];

        const same = file.json.children.find(node => node && String(node.name) === name);
        if (same) {
            if (String(same.owner || '') === name) return false;
            throw new Error('В дереве уже есть раздел «' + name + '» другого владельца');
        }

        file.json.children.push({
            file: false,
            type: null,
            name,
            owner: name,
            holder: name,
            view: [name],
            children: []
        });

        await VirtualTree.write(file.json, file.commitId,
            'tree.json: раздел пользователя «' + name + '»');
        return true;
    }

    async function saveRegistration() {
        const name = adminUsername ? adminUsername.value.trim() : '';
        if (!name) return;

        const role = adminRole && adminRole.value === 'admin' ? Roles.ADMIN : Roles.USER;
        showAdminError('');

        if (!USERNAME_PATTERN.test(name)) {
            showAdminError('Имя: 2–64 символа, только латиница, цифры, точка, дефис, подчёркивание');
            return;
        }

        try {
            const file = await Core.readRaw('roles.json');
            const data = JSON.parse(file.content);
            data.users = Array.isArray(data.users) ? data.users : [];

            let record = data.users.find(item => item && String(item.name) === name);

            // Перезапись действующего админа — только после подтверждения
            const isAdminRecord = !!record && (record.role === Roles.ADMIN ||
                (Array.isArray(record.adminOf) && record.adminOf.length > 0));
            if (isAdminRecord) {
                const ok = await Dialog.confirmAction({
                    title: 'Перезаписать администратора?',
                    text: 'Пользователь «' + name + '» уже администратор документов. ' +
                        'Роль и список документов будут заменены.',
                    submit: 'Перезаписать'
                });
                if (!ok) return;
            } else if (record) {
                const ok = await Dialog.confirmAction({
                    title: 'Перезаписать пользователя?',
                    text: 'Пользователь «' + name + '» уже зарегистрирован (роль: ' +
                        Roles.title(record.role) + '). Запись будет заменена.',
                    submit: 'Перезаписать'
                });
                if (!ok) return;
            }

            if (!record) {
                record = { name, userId: 'u' + Date.now().toString(36) };
                data.users.push(record);
            }

            record.role = role;
            record.branch = role === Roles.USER ? name : 'main';
            if (role === Roles.ADMIN) record.adminOf = adminPaths.slice();
            else delete record.adminOf;

            // Сначала личный раздел: без него пользователю некуда сохранять
            await ensurePersonalSection(name);

            await Core.writeRaw('roles.json', JSON.stringify(data, null, 2) + '\n');

            if (adminDoneName) adminDoneName.textContent = name;
            setAdminStep('done');
        } catch (e) {
            showAdminError(e.message);
        }
    }

    async function updateCreatorToken() {
        const value = await Dialog.promptToken({
            title: 'Обновить токен',
            caption: 'Новый токен создателя',
            submit: 'Обновить'
        });
        if (!value) return;

        saveConnection(Object.assign(readConnection(), { token: value }));
        setStatus('Токен создателя обновлён в этой вкладке', 'saved');
    }

    if (btnSettings) {
        btnSettings.addEventListener('click', (event) => {
            const who = Identity.getCurrent();
            if (who && who.role === Roles.CREATOR) {
                event.stopPropagation();
                toggleSettingsMenu();
                return;
            }
            toggleSettings();
        });
    }

    if (settingsMenu) {
        settingsMenu.addEventListener('click', (event) => {
            const row = event.target && event.target.closest
                ? event.target.closest('button[data-settings]')
                : null;
            if (!row) return;

            closeSettingsMenu();
            if (row.dataset.settings === 'admin') openAdministration();
            else updateCreatorToken();
        });
    }

    document.addEventListener('click', (event) => {
        if (!settingsMenu || settingsMenu.hidden) return;
        if (settingsMenu.contains(event.target)) return;
        if (btnSettings && btnSettings.contains(event.target)) return;
        closeSettingsMenu();
    });

    if (adminUsername) {
        adminUsername.addEventListener('input', () => {
            showAdminError('');
            updateAdminForm();
        });
    }

    if (adminRole) {
        adminRole.addEventListener('change', () => {
            showAdminError('');
            updateAdminForm();
        });
    }

    if (adminBrowse) adminBrowse.addEventListener('click', browseAdminDocuments);

    if (adminNext) {
        adminNext.addEventListener('click', () => {
            const name = adminUsername ? adminUsername.value.trim() : '';
            if (!name) return;

            if (adminTokenName) adminTokenName.textContent = name;
            if (adminToken) adminToken.value = '';
            setAdminStep('token');
            if (adminToken) adminToken.focus();
        });
    }

    if (adminSave) adminSave.addEventListener('click', saveRegistration);
    if (adminTokenBack) adminTokenBack.addEventListener('click', () => setAdminStep('form'));
    if (adminClose) adminClose.addEventListener('click', closeAdministration);
    if (adminDone) adminDone.addEventListener('click', closeAdministration);

    // Мобильная клавиатура перекрывает layout viewport (iOS) — подгоняем высоту
    // приложения под visualViewport, чтобы строка команд уезжала над клавиатурой.
    const vv = window.visualViewport;

    function syncViewport() {
        const root = document.documentElement;
        if (!vv || !isNarrow()) {
            root.style.removeProperty('--app-height');
            root.style.removeProperty('--app-top');
            return;
        }
        root.style.setProperty('--app-height', vv.height + 'px');
        root.style.setProperty('--app-top', vv.offsetTop + 'px');
    }

    if (vv) {
        vv.addEventListener('resize', syncViewport);
        vv.addEventListener('scroll', syncViewport);
        syncViewport();
    }
    // Android/WebView меняет и window: страхуемся, если vv.resize не пришёл
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);

    // Клавиатура появляется асинхронно: после focus ещё раз пересчитываем
    // viewport и, если поле всё же скрыто, подтягиваем его в видимую область.
    document.addEventListener('focusin', (event) => {
        const el = event.target;
        if (!el || !el.tagName || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
        setTimeout(() => {
            syncViewport();
            if (document.activeElement === el && el.scrollIntoView) {
                el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }
        }, 300);
    });

    // На телефоне дерево стартует свёрнутым, на десктопе — раскрытым
    setTreeOpen(!isNarrow());

    if (btnTree) btnTree.addEventListener('click', toggleTree);
    if (treeBackdrop) treeBackdrop.addEventListener('click', () => setTreeOpen(false));

    const onViewportChange = (event) => {
        setTreeOpen(!event.matches);
        syncViewport();
        syncSettingsShift();
    };
    if (narrowQuery.addEventListener) narrowQuery.addEventListener('change', onViewportChange);
    else if (narrowQuery.addListener) narrowQuery.addListener(onViewportChange);

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && splitMode) {
            exitSplit();
            return;
        }
        if (event.key === 'Escape' && isNarrow() &&
            appEl && appEl.dataset.tree === 'open') {
            setTreeOpen(false);
        }
        // Оверлеи администрирования закрываются Escape, но не поверх модалки
        if (event.key === 'Escape' && !document.querySelector('.modal-overlay')) {
            if (settingsMenu && !settingsMenu.hidden) {
                closeSettingsMenu();
                return;
            }
            if (adminScreen && !adminScreen.hidden) {
                closeAdministration();
                return;
            }
        }
        if (event.key === 'Escape' && settingsPanel && !settingsPanel.hidden) {
            setSettingsOpen(false);
        }
    });

    window.addEventListener('resize', syncSettingsShift);

    const btnLoad = $('btn-load');
    const btnCreate = $('btn-create');
    const btnOpen = $('btn-open');
    const btnSave = $('btn-save');
    const btnApply = $('btn-apply');
    const btnReturn = $('btn-return');
    const btnBack = $('btn-back');
    const btnForward = $('btn-forward');
    const btnDelete = $('btn-delete');
    const btnUpload = $('btn-upload');
    const btnDownload = $('btn-download');
    const fileInput = $('file-input');
    const commandInput = $('command-input');
    const commandError = $('command-error');
    const btnSplitClose = $('btn-split-close');
    const tableInput = $('table-input');
    const imageInput = $('image-input');
    let pendingTableBlock = null;
    let pendingImageBlock = null;
    let editingBlockNumber = null;
    let selectedBlockNumber = null;
    let applyBlockNumber = null;
    let enteringApplyMode = false;
    let selectedTreePath = null;
    let persistDraft = null;
    const COMMAND_PLACEHOLDER = commandInput
        ? (commandInput.getAttribute('placeholder') || '')
        : '';
    const DOC_PLACEHOLDER = 'block — новый блок | 1 = текст — заменить текст | ' +
        'delete 1, 2->5 — удалить блоки | split — показать .md | ' +
        'Shift+Enter — перенос | Ctrl+Enter — сохранить блок';

    let commandErrorTimer = null;

    function showCommandError(message) {
        if (!commandError) return;
        commandError.textContent = message || 'ошибка синтаксиса';
        commandError.hidden = false;
        clearTimeout(commandErrorTimer);
        commandErrorTimer = setTimeout(() => { commandError.hidden = true; }, 4000);
    }

    function hideCommandError() {
        if (!commandError) return;
        commandError.hidden = true;
        clearTimeout(commandErrorTimer);
    }

    const helpBanner = $('help-banner');

    function showHelp() {
        if (!helpBanner) return;
        helpBanner.innerHTML = '';

        const title = document.createElement('div');
        title.className = 'help-title';
        title.textContent = 'Команды (клик — закрыть)';
        helpBanner.appendChild(title);

        const items = Complete.getHelp();
        if (!items.length) {
            const line = document.createElement('div');
            line.textContent = 'Справочник commands.yaml не загружен';
            helpBanner.appendChild(line);
        }
        for (const line of items) {
            const row = document.createElement('div');
            row.textContent = line;
            helpBanner.appendChild(row);
        }
        helpBanner.hidden = false;
    }

    function hideHelp() {
        if (helpBanner) helpBanner.hidden = true;
    }

    if (helpBanner) helpBanner.addEventListener('click', hideHelp);

    let statusEl = $('status');
    if (!statusEl) {
        statusEl = document.createElement('div');
        statusEl.id = 'status';
        $('app').appendChild(statusEl);
    }

    function setStatus(text, cls) {
        statusEl.textContent = text || '';
        statusEl.className = cls || '';
    }

    const CONNECTION_KEY = 'excel-viewer:connection';
    const TOKEN_KEY = 'excel-viewer:token';

    function readConnection() {
        let saved = null;
        try {
            saved = JSON.parse(localStorage.getItem(CONNECTION_KEY) || 'null');
        } catch (e) { /* ignore */ }

        let token = '';
        try {
            token = sessionStorage.getItem(TOKEN_KEY) || '';
        } catch (e) { /* ignore */ }

        return Object.assign({
            provider: 'github', projectUrl: '', ref: 'main', folder: ''
        }, saved || {}, { token });
    }

    function saveConnection(values) {
        try {
            localStorage.setItem(CONNECTION_KEY, JSON.stringify({
                provider: values.provider || 'github',
                projectUrl: values.projectUrl || '',
                ref: values.ref || 'main',
                folder: values.folder || ''
            }));
            // Токен — только на время вкладки, в localStorage не кладём
            if (values.token) sessionStorage.setItem(TOKEN_KEY, values.token);
            else sessionStorage.removeItem(TOKEN_KEY);
        } catch (e) { /* ignore */ }
    }

    function applyConnection(conn) {
        if (!conn) return;
        if (providerEl && conn.provider) providerEl.value = conn.provider;

        const url = $('project-url');
        if (url && conn.projectUrl) url.value = conn.projectUrl;
        const ref = $('ref');
        if (ref && conn.ref) ref.value = conn.ref;
        const folder = $('folder');
        if (folder && conn.folder !== undefined) folder.value = conn.folder;
        const token = $('token');
        if (token && conn.token) token.value = conn.token;

        updateProviderHint();
    }

    function currentHasChanges() {
        const dirty = viewMode === 'document' ? DocView.hasChanges() : SheetView.hasChanges();
        return dirty || (virtualTreeMode && eventLog.cursor > 0);
    }

    function hasOpenDocument() {
        return viewMode === 'document'
            ? DocView.hasDocument()
            : !!SheetView.getActiveSheet();
    }

    function setViewMode(mode) {
        if (splitMode) exitSplit(true);
        editingBlockNumber = null;
        selectedBlockNumber = null;
        viewMode = mode === 'document' ? 'document' : 'sheet';

        // Режим «Применить» живёт только пока открыт его table-container
        if (!(enteringApplyMode && viewMode === 'sheet')) applyBlockNumber = null;

        if (docContainer) docContainer.hidden = viewMode !== 'document';
        const tabs = $('sheet-tabs');
        const table = $('table-container');
        if (tabs) tabs.hidden = viewMode === 'document';
        if (table) table.hidden = viewMode === 'document';

        if (commandInput) {
            commandInput.placeholder = viewMode === 'document'
                ? DOC_PLACEHOLDER : COMMAND_PLACEHOLDER;
        }
        autoGrowCommandInput();

        updateButtons();
    }

    function updateButtons() {
        updateFileName();
        const hasDoc = hasOpenDocument();
        const applyMode = applyBlockNumber != null && viewMode === 'sheet';

        // При открытии файла с событиями правок в модели может не быть,
        // но «Сохранить» должна запомнить необходимость сохранения при выходе
        const pendingLogs = virtualTreeMode && !!Core.getCurrentPath() &&
            eventLog.events.length > 0;

        // В режиме вставки таблицы в блок сохранять нельзя — только применять
        btnSave.disabled = applyMode || !hasDoc || !currentCanEdit ||
            (!currentHasChanges() && !pendingLogs && !!Core.getCurrentPath());
        btnDownload.disabled = !hasDoc;
        if (btnApply) btnApply.disabled = !applyMode || !currentCanEdit;
        if (btnReturn) btnReturn.disabled = !applyMode;

        const canStep = virtualTreeMode && hasDoc && currentCanEdit;
        if (btnBack) btnBack.disabled = !canStep || eventLog.cursor <= 0;
        if (btnForward) {
            btnForward.disabled = !canStep ||
                eventLog.cursor >= eventLog.events.length;
        }
        if (btnDelete) {
            const who = Identity.getCurrent();
            const guest = !!who && who.role === Roles.GUEST;

            btnDelete.disabled = applyMode || (virtualTreeMode
                ? guest || !(selectedNode && selectedNode.file && selectedNode.holder)
                : !(selectedTreePath && /\.json$/i.test(selectedTreePath)));
        }

        // В режиме вставки таблицы в блок доступны только «Применить» и
        // «Вернуться»: открытие/создание/загрузка/удаление теряют документ
        if (btnOpen) btnOpen.disabled = applyMode;
        if (btnCreate) btnCreate.disabled = applyMode;
        if (btnUpload) btnUpload.disabled = applyMode;
    }

    // ---------- split: код .md только для чтения + страницы ----------

    function setToolbarEnabled(enabled) {
        [btnCreate, btnOpen, btnSave, btnUpload, btnDownload,
            btnApply, btnReturn, btnDelete, btnBack, btnForward].forEach(btn => {
            if (btn) btn.disabled = !enabled;
        });
        if (btnLoad) btnLoad.disabled = !enabled;
    }

    function enterSplit() {
        if (splitMode) return;
        if (viewMode !== 'document' || !DocView.hasDocument()) {
            showCommandError('Команда split доступна в открытом документе .md');
            return;
        }

        splitMode = true;
        selectedBlockNumber = null;
        setToolbarEnabled(false);

        if (appEl) appEl.classList.add('split-mode');
        if (btnSplitClose) btnSplitClose.hidden = false;

        const tabs = $('sheet-tabs');
        const table = $('table-container');
        if (tabs) tabs.hidden = true;
        if (table) table.hidden = true;
        if (docContainer) docContainer.hidden = false;

        DocView.showPreview(DocView.getDocument());

        if (commandInput) {
            splitRestore = {
                value: commandInput.value,
                placeholder: commandInput.placeholder
            };
            commandInput.value = MarkdownDoc.stringify(DocView.getDocument());
            commandInput.readOnly = true;
            commandInput.placeholder = '';
            // Сбрасываем inline-высоту автовырастания: в split её задаёт CSS
            commandInput.style.height = '';
            commandInput.style.overflowY = '';
            commandInput.scrollTop = 0;
            commandInput.focus();
        }

        hideHelp();
        hideCommandError();
        Complete.setEnabled(false);
        setStatus('Код .md страницы (только чтение)', 'saved');
    }

    function exitSplit(skipView) {
        if (!splitMode) return;
        splitMode = false;

        if (appEl) appEl.classList.remove('split-mode');
        if (btnSplitClose) btnSplitClose.hidden = true;

        DocView.hidePreview();

        if (commandInput) {
            commandInput.readOnly = false;
            commandInput.value = splitRestore ? splitRestore.value : '';
            commandInput.placeholder = splitRestore
                ? splitRestore.placeholder
                : (viewMode === 'document' ? DOC_PLACEHOLDER : COMMAND_PLACEHOLDER);
            autoGrowCommandInput();
        }
        splitRestore = null;

        Complete.setEnabled(true);
        setToolbarEnabled(true);

        if (!skipView) setViewMode(viewMode);
        else updateButtons();

        setStatus('', '');
        if (commandInput) commandInput.focus();
    }

    function syncSplitScroll(from, to) {
        if (!splitMode || !from || !to) return;

        const fromMax = from.scrollHeight - from.clientHeight;
        const toMax = to.scrollHeight - to.clientHeight;
        if (fromMax <= 0 || toMax <= 0) return;

        const target = Math.round(from.scrollTop / fromMax * toMax);
        if (Math.abs(to.scrollTop - target) <= 2) return;
        to.scrollTop = target;
    }

    // Имя в header и имя по умолчанию в диалоге сохранения — одно и то же
    function documentName() {
        const current = Core.getCurrentPath();
        if (current) return current.split('/').pop();

        const imported = Core.getImportName();
        if (imported) {
            return /\.json$/i.test(imported)
                ? imported
                : imported.replace(/\.xlsx$/i, '') + '.json';
        }

        if (viewMode === 'document') return 'документ.json';
        const sheet = SheetView.getActiveSheet();
        return ((sheet && sheet.name) || 'таблица') + '.json';
    }

    function updateFileName() {
        const name = documentName();
        if (fileNameEl && fileNameEl.textContent !== name) {
            fileNameEl.textContent = name;
            fileNameEl.title = name;
        }
        return name;
    }

    function defaultName() {
        return updateFileName();
    }

    async function ensureTreeItems(force) {
        let items = Core.getTreeItems();
        if (force || !items.length) {
            items = await Core.reloadTree({ render: !virtualTreeMode });
        }
        return items;
    }

    async function refreshTreeQuietly() {
        try {
            await Core.reloadTree({ render: !virtualTreeMode });
        } catch (e) {
            // сохранение уже прошло; дерево обновится при следующем «Загрузить»
        }
    }

    /**
     * Прочитать изменения из log.json.
     */
    async function readLogChanges() {
        try {
            const file = await Core.readRaw('log.json');
            const json = JSON.parse(file.content);
            return (json && Array.isArray(json.changes)) ? json.changes : [];
        } catch (e) {
            return [];
        }
    }

    /**
     * Одна запись log.json = одна версия документа.
     * parent связывает версии в дерево, status: active/inactive.
     */
    function versionId() {
        return 'v-' + Date.now().toString(36) + '-' +
            Math.random().toString(36).slice(2, 6);
    }

    function documentMatches(group, path) {
        if (!group) return false;
        if (group.path) return String(group.path) === String(path);
        return String(group.name || '') ===
            String(path || '').split('/').pop().replace(/\.json$/i, '');
    }

    function versionType() {
        return viewMode === 'document' ? 'doc' : 'table';
    }

    async function appendVersion(path, group, operation, typeOverride) {
        if (!virtualTreeMode) {
            resetLogs();
            return;
        }

        const changes = await readLogChanges();
        const same = changes.filter(item => item && documentMatches(item, path));
        const active = same.find(item => item.status === 'active');

        // Активной может быть только одна версия документа
        same.forEach(item => {
            if (item.status === 'active') item.status = 'inactive';
        });

        const record = {
            id: versionId(),
            parent: active && active.id ? active.id : null,
            datetime: new Date().toISOString(),
            name: String(path || '').split('/').pop().replace(/\.json$/i, ''),
            path,
            type: typeOverride || versionType(),
            user: currentLogUser(),
            status: operation === 'delete' ? 'inactive' : 'active',
            block: (group && group.block) || [],
            cell: (group && group.cell) || [],
            order: (group && group.order) || [],
            sheetOrder: (group && group.sheetOrder) || [],
            structural: !!(group && group.structural)
        };

        if (operation === 'delete') record.deleted = true;
        changes.push(record);

        await Core.writeRaw('log.json', JSON.stringify({ changes }, null, 2) + '\n');
        resetLogs();
    }

    async function appendDeleteVersion(path, type) {
        if (!virtualTreeMode) return;

        const changes = await readLogChanges();
        changes.push({
            id: versionId(),
            parent: null,
            datetime: new Date().toISOString(),
            name: String(path || '').split('/').pop().replace(/\.json$/i, ''),
            path,
            type: type || versionType(),
            user: currentLogUser(),
            status: 'inactive',
            deleted: true,
            block: [],
            cell: [],
            order: [],
            sheetOrder: []
        });

        await Core.writeRaw('log.json', JSON.stringify({ changes }, null, 2) + '\n');
    }

    /** Сделать версию активной, остальные версии документа — неактивными. */
    async function activateVersion(path, targetId) {
        const changes = await readLogChanges();
        let target = null;

        changes.forEach(item => {
            if (!item || !documentMatches(item, path) || item.deleted) return;
            if (item.id === targetId) {
                item.status = 'active';
                target = item;
            } else if (item.status === 'active') {
                // Pending-версии других пользователей не трогаем
                item.status = 'inactive';
            }
        });

        await Core.writeRaw('log.json', JSON.stringify({ changes }, null, 2) + '\n');
        return target;
    }

    async function saveToPath(path) {
        cancelLogsPersist();
        await waitLogsPersist();

        const exists = await Core.pathExists(path);
        if (!exists && !(await canCreateAtPath(path))) return false;
        if (exists && !(await Dialog.confirmOverwrite(path))) return false;

        const group = computeCurrentGroup();
        Core.setLogs(emptyEventLog());

        // Связь с общим документом снимаем до записи: иначе clearMergeFor
        // перезапишет только что сохранённый файл и собьёт baseCommitId.
        const mergeLinks = Core.getLinks().slice();
        Core.clearLinks();

        await Core.saveAs(path);
        await clearMergeFor(path, mergeLinks);
        await appendVersion(path, group, exists ? 'change' : 'create');
        beginDocumentSession();
        await refreshTreeQuietly();
        setStatus(`Сохранено: ${path}`, 'saved');

        // Новый файл должен сразу появиться в виртуальном дереве своего раздела
        if (!exists) {
            pendingSaveDir = '';
            await registerInVirtualTree(path);
        }
        return true;
    }

    async function saveFlow() {
        if (!ensureEditable()) return false;
        cancelLogsPersist();
        await waitLogsPersist();

        if (!Core.getCurrentPath()) {
            const items = await ensureTreeItems();

            // Новый файл пользователя — только в его папки из дерева:
            // иначе он запишет в «Общий», который ему править нельзя.
            const path = await Dialog.saveAs(await suggestedSavePath(), Dialog.foldersFrom(items));
            if (!path) return false;
            if (!(await saveToPath(path))) return false;
        } else {
            const path = Core.getCurrentPath();
            const group = computeCurrentGroup();
            Core.setLogs(emptyEventLog());

            // См. saveToPath: связь убираем из сохраняемого JSON заранее
            const mergeLinks = Core.getLinks().slice();
            Core.clearLinks();

            await Core.save();
            await clearMergeFor(path, mergeLinks);
            await appendVersion(path, group, 'change');
            beginDocumentSession();
            await refreshTreeQuietly();
            setStatus(`Сохранено: ${path}`, 'saved');
        }
        Draft.clear();
        updateButtons();
        return true;
    }

    /**
     * Папка текущего документа (для выбора каталога сохранения).
     */
    function documentDir() {
        const path = Core.getCurrentPath();
        if (path && path.indexOf('/') !== -1) return path.slice(0, path.lastIndexOf('/'));
        return String((DocView.hasDocument() && DocView.getBaseDir()) || '');
    }

    /**
     * Куда предлагать сохранить новый файл: свой каталог внутри папки
     * текущего документа, иначе первый свой каталог.
     */
    async function suggestedSavePath() {
        // У открытого документа есть путь: сохраняем поверх него, а не в новый файл
        const current = Core.getCurrentPath();
        if (virtualTreeMode && current) return current;

        // Имя нового файла — сгенерированный id документа
        const name = virtualTreeMode ? generateDocId() + '.json' : defaultName();
        if (!virtualTreeMode) return name;

        const who = Identity.getCurrent();
        if (!who) return name;

        const dirs = await ownDirs();
        if (!dirs.length) return name;

        if (pendingSaveDir && dirs.indexOf(pendingSaveDir) !== -1) {
            return pendingSaveDir + '/' + name;
        }

        const base = documentDir();
        const underBase = base
            ? dirs.filter(dir => dir === base || dir.indexOf(base + '/') === 0)
            : [];

        return (underBase.length ? underBase[0] : dirs[0]) + '/' + name;
    }

    async function resolveUnsaved(message) {
        // В режиме просмотра сохранять нечего: диалог не должен появляться
        // даже если в памяти что-то оказалось изменённым.
        if (!currentCanEdit) return true;
        if (!currentHasChanges()) return true;

        // «Сохранить» больше не пишет файл сразу: при уходе сохраняем молча
        if (eventLog.saveRequested) return await saveFlow();

        const items = Core.getTreeItems();
        const res = await Dialog.unsavedChanges(
            await suggestedSavePath(),
            Dialog.foldersFrom(items),
            message
        );

        if (!res || res.action === 'cancel') return false;
        if (res.action === 'save') {
            // Открытый документ перезаписывается на месте: новый файл не создаём
            const done = Core.getCurrentPath()
                ? await saveFlow()
                : await saveToPath(res.path);
            if (!done) return false;
            Draft.clear();
            updateButtons();
        } else {
            // «Удалить»: убираем черновик, документ заменится следующим действием
            if (viewMode === 'document') DocView.markSaved();
            else SheetView.clearDirty();
            Draft.clear();
        }
        return true;
    }

    async function openFlow() {
        if (!(await resolveUnsaved())) return;

        // Дерево могло измениться после сохранения — перечитываем
        const items = await ensureTreeItems(true);
        const path = await Dialog.openJson(items);
        if (!path) return;

        // Открытие другого файла выходит из режима таблицы-из-блока
        applyBlockNumber = null;
        enteringApplyMode = false;

        await Core.openFile(path);
        await applyEditPermissionForPath(path);
        Draft.clear();
        updateButtons();
    }

    // ----- Вход и роли -----

    function showLoginError(message) {
        if (!loginError) return;
        loginError.textContent = message || '';
        loginError.hidden = !message;
    }

    function showLogin() {
        if (!loginScreen) return;
        loginScreen.hidden = false;
        showLoginError('');
        if (loginPair) {
            loginPair.value = '';
            loginPair.focus();
        }
        if (loginSecret) {
            loginSecret.hidden = true;
            loginSecret.value = '';
        }
    }

    function hideLogin() {
        if (loginScreen) loginScreen.hidden = true;
        showLoginError('');
    }

    function renderUser(user) {
        if (!userBox) return;
        userBox.hidden = false;
        if (userNameEl) userNameEl.textContent = user.name;
        if (userRoleEl) {
            userRoleEl.textContent = Roles.title(user.role);

            let modifier = '';
            if (user.role === Roles.ADMIN) modifier = ' admin';
            else if (user.role === Roles.CREATOR) modifier = ' creator';
            else if (user.role === Roles.GUEST) modifier = ' guest';

            userRoleEl.className = 'role-badge' + modifier;
        }
    }

    function resetSession() {
        Identity.logout();
        resetLogs();
        eventAnchor = null;
        selectedTreePath = null;
        selectedFolderNode = null;
        selectedNode = null;
        pendingSaveDir = '';
        hideMergePanel();
        closeHistory();
        updateHistoryButton();
        currentDocOwner = 'shared';
        setEditPermission(false);
        if (userBox) userBox.hidden = true;
        if (userMenu) userMenu.hidden = true;
        if (btnUser) btnUser.setAttribute('aria-expanded', 'false');
        closeAdministration();
        closeSettingsMenu();
        TreeView.clear();
        if (fileNameEl) fileNameEl.textContent = '';
        setStatus('', '');
    }

    /**
     * Включить или выключить редактирование открытого файла.
     * Гость и чужие разделы открываются только на просмотр.
     * @param {boolean} canEdit
     */
    function setEditPermission(canEdit) {
        currentCanEdit = !!canEdit;
        if (typeof SheetView !== 'undefined' && SheetView.setReadOnly) {
            SheetView.setReadOnly(!currentCanEdit);
        }
        if (typeof DocView !== 'undefined' && DocView.setReadOnly) {
            DocView.setReadOnly(!currentCanEdit);
        }
        updateButtons();
    }

    /**
     * Найти видимый узел дерева по пути файла (holder).
     * @param {object|null} node
     * @param {string} holder
     * @returns {object|null}
     */
    function findHolderNode(node, holder) {
        if (!node) return null;
        if (node.file && String(node.holder || '') === holder) return node;

        const children = Array.isArray(node.children) ? node.children : [];
        for (const child of children) {
            const found = findHolderNode(child, holder);
            if (found) return found;
        }
        return null;
    }

    /**
     * Пересчитать право правки по пути файла. Нужно при открытии не через
     * виртуальный узел («Действия → Открыть»): иначе флаг останется от
     * предыдущего документа, и общий документ станет редактируемым.
     * @param {string} path
     */
    async function applyEditPermissionForPath(path) {
        if (!virtualTreeMode) {
            setEditPermission(true);
            return;
        }

        const user = Identity.getCurrent();
        const provider = Identity.getProvider();
        if (!user || !provider || typeof provider.loadTree !== 'function') {
            setEditPermission(false);
            return;
        }

        let node = null;
        try {
            const filtered = Roles.filterTree(await provider.loadTree(), user);
            node = findHolderNode(filtered, String(path));
        } catch (e) {
            node = null;
        }

        setEditPermission(!!node && Roles.canEdit(node, user));
    }

    function editDeniedMessage() {
        const who = Identity.getCurrent();
        return who && who.role === Roles.GUEST
            ? 'Авторизуйтесь, чтобы редактировать документ'
            : 'Только просмотр: у роли нет прав на изменения';
    }

    function ensureEditable() {
        if (currentCanEdit) return true;
        setStatus(editDeniedMessage(), 'error');
        return false;
    }

    /**
     * Каталоги, в которые пользователь вправе писать (из его раздела дерева).
     */
    async function ownDirs() {
        const who = Identity.getCurrent();
        if (!virtualTreeMode || !who) return [];

        try {
            const file = await VirtualTree.read();

            // У создателя нет личного раздела: он пишет в общий репозиторий
            if (who.role === Roles.CREATOR) {
                const filtered = Roles.filterTree(file.json, who);
                const out = new Set();

                ((filtered && filtered.children) || []).forEach(section => {
                    if (!Roles.canEdit(section, who)) return;
                    VirtualTree.dirsOf(section).forEach(dir => out.add(dir));
                });

                return Array.from(out).sort();
            }

            return Array.from(VirtualTree.ownedDirs(file.json, who)).sort();
        } catch (e) {
            return [];
        }
    }

    /**
     * Раздел дерева, в который роль добавляет файлы.
     * null — «по умолчанию свой раздел» (обычные роли). У создателя личного
     * раздела нет, поэтому берём первый видимый раздел, который он вправе править.
     * @param {object} user
     * @returns {Promise<string[]|null>} vpath раздела
     */
    async function writeSectionFor(user) {
        if (!user || user.role !== Roles.CREATOR) return null;

        try {
            const file = await VirtualTree.read();
            const filtered = Roles.filterTree(file.json, user);
            const section = ((filtered && filtered.children) || [])
                .find(node => Roles.canEdit(node, user));
            return section ? section.vpath : null;
        } catch (e) {
            return null;
        }
    }

    /**
     * Можно ли создать новый файл по этому пути: только в свои каталоги.
     */
    async function canCreateAtPath(path) {
        if (!virtualTreeMode) return true;

        const who = Identity.getCurrent();
        if (!who) {
            setStatus('Сначала войдите в систему', 'error');
            return false;
        }

        const value = String(path);
        const dir = value.indexOf('/') === -1 ? '' : value.slice(0, value.lastIndexOf('/'));
        const dirs = await ownDirs();

        if (dir && dirs.indexOf(dir) !== -1) return true;

        setStatus(dirs.length
            ? 'Сохранять можно только в свои папки: ' + dirs.join(', ')
            : 'В вашем разделе нет папок — сначала создайте папку', 'error');
        return false;
    }

    /**
     * Добавить сохранённый файл в личный раздел виртуального дерева.
     * Ошибка не отменяет сохранение: файл уже в репозитории.
     */
    async function registerInVirtualTree(path) {
        if (!virtualTreeMode || !Identity.isAuthenticated()) return;
        if (!/\.json$/i.test(path)) return;

        const name = path.split('/').pop().replace(/\.json$/i, '');
        const type = Core.getViewMode() === 'document' ? 'docx' : 'excel';

        try {
            const user = Identity.getCurrent();
            await VirtualTree.addFile(
                { name, holder: path, type },
                user,
                { sectionPath: await writeSectionFor(user) }
            );
            await reloadVirtualTree();
        } catch (e) {
            setStatus('Файл сохранён, но в дерево не добавлен: ' + e.message, 'error');
        }
    }

    /**
     * Удалить выбранный в дереве документ: и файл, и узел.
     */
    async function deleteVirtualSelected() {
        const node = selectedNode;

        if (!node || !node.file || !node.holder) {
            setStatus('Выберите документ в дереве', 'error');
            return;
        }
        if (!ensureEditable()) return;

        const path = String(node.holder);
        if (!(await Dialog.confirmDelete(path))) return;

        try {
            const wasOpen = Core.getCurrentPath() === path;

            // Запись об удалении документа — в общий log.json
            try {
                await appendDeleteVersion(path,
                    node.type === 'docx' ? 'doc' : 'table');
            } catch (e) { /* история не критична для удаления */ }

            await Core.deleteFile(path);
            await VirtualTree.update(json => {
                if (Array.isArray(node.vpath)) VirtualTree.removeByPath(json, node.vpath);
            }, 'tree.json: удалён «' + node.name + '»');

            if (wasOpen) {
                Draft.clear();
                resetLogs();
                DocView.clear();
                SheetView.setWorkbook(SheetView.emptyWorkbook());
                setViewMode('sheet');
            }

            selectedNode = null;
            await reloadVirtualTree();
            setStatus('Удалено: ' + path, 'saved');
        } catch (e) {
            setStatus(e.message, 'error');
        }
    }

    /**
     * Запомнить выделенную в дереве папку — она приёмник для «Создать».
     */
    function selectVirtualFolder(node) {
        selectedFolderNode = node || null;
        selectedNode = node || null;
        updateButtons();

        if (Roles.canAdminister(node, Identity.getCurrent())) {
            refreshMergePanel(node);
        } else {
            hideMergePanel();
        }

        if (node) setStatus('Выбрана папка «' + node.name + '»', 'saved');
    }

    /**
     * Куда создавать файл или папку: своя папка (или подпапка своей), а не чужая.
     * Создатель работает в «Общем» и создаёт там, где ему разрешено.
     * @param {object} user
     * @returns {Promise<object|null>} узел-приёмник
     */
    async function resolveCreateFolder(user) {
        if (!user) return null;

        if (user.role === Roles.CREATOR) {
            return Roles.canEdit(selectedFolderNode, user) ? selectedFolderNode : null;
        }

        const file = await VirtualTree.read();
        const filtered = Roles.filterTree(file.json, user);
        const root = ((filtered && filtered.children) || [])
            .find(node => node && node.owner === user.name) || null;
        if (!root) return null;

        const selected = selectedFolderNode;
        const insideOwn = !!selected && Array.isArray(selected.vpath) &&
            Array.isArray(root.vpath) &&
            selected.vpath.length >= root.vpath.length &&
            root.vpath.every((name, index) => selected.vpath[index] === name);

        return insideOwn ? selected : root;
    }

    /**
     * Создать папку внутри выделенной папки дерева.
     */
    async function createFolderIn(folder) {
        const user = Identity.getCurrent();
        if (!user) return;

        if (!Roles.canEdit(folder, user)) {
            setStatus(editDeniedMessage(), 'error');
            return;
        }

        const name = await Dialog.promptName({
            title: 'Новая папка',
            caption: 'Имя папки в «' + folder.name + '»',
            placeholder: 'например: Отчёты',
            submit: 'Создать'
        });
        if (!name) return;

        try {
            const parentHolder = String(folder.holder || user.name);
            const added = await VirtualTree.addUnder(folder.vpath, {
                file: false,
                type: null,
                name,
                // Папка наследует владельца раздела: в «Общем» остаётся shared
                owner: folder.owner || user.name,
                children: []
            }, user, {
                holderFor: (finalName) => parentHolder + '/' + finalName
            });

            await reloadVirtualTree();
            setStatus('Папка «' + added.name + '» добавлена', 'saved');
        } catch (e) {
            setStatus(e.message, 'error');
        }
    }

    /**
     * Копирование или перемещение внутри раздела, который виден роли.
     * @param {'copy'|'move'} mode
     */
    async function transferFlow(mode) {
        const user = Identity.getCurrent();
        if (!user) {
            setStatus('Сначала войдите в систему', 'error');
            return;
        }
        if (user.role === Roles.GUEST) {
            setStatus(editDeniedMessage(), 'error');
            return;
        }

        try {
            const file = await VirtualTree.read();
            const filtered = Roles.filterTree(file.json, user);
            const sections = (filtered && filtered.children) || [];

            const own = sections.filter(node => node.owner === user.name);
            const shared = sections.filter(node => node.owner === 'shared');

            let from = own;
            let to = own;

            if (mode === 'clone') {
                from = shared;
                to = own;
            } else if (mode === 'merge') {
                from = own;
                to = shared;
            }

            if (!from.length || !to.length) {
                setStatus(mode === 'merge'
                    ? 'Нужны и ваш раздел, и общий'
                    : 'Не найдены нужные разделы в дереве', 'error');
                return;
            }

            const choice = await Dialog.transfer({
                mode,
                fromNodes: from,
                toNodes: to
            });
            if (!choice) return;

            if (mode === 'merge') {
                const done = await markMerge(choice.source, choice.target, user);
                await reloadVirtualTree();

                setStatus(done
                    ? 'Мерж отправлен администратору: ' + choice.source.name
                    : 'Мерж отменён', 'saved');
                return;
            }

            const targetDir = await performTransfer(
                mode === 'clone' ? 'copy' : mode,
                choice.source, choice.target, user, mode
            );
            await reloadVirtualTree();

            // Показываем физический каталог: виртуальная папка может не совпадать с ним
            setStatus((mode === 'move' ? 'Перемещено в ' : 'Скопировано в ') +
                targetDir + ': ' + choice.source.name, 'saved');
        } catch (e) {
            setStatus(e.message, 'error');
        }
    }

    /**
     * Сохранение пользователем разрывает связь с общим документом.
     */
    async function clearMergeFor(path, knownLinks) {
        if (!virtualTreeMode) return;

        let changed = false;

        // Пользователь сохранил свой файл — заявка снимается, а у принятой
        // версии убираем source, чтобы значки больше не висели
        try {
            const changes = await readLogChanges();
            const left = [];
            let changedLog = false;

            changes.forEach(group => {
                if (!group || group.source !== path) {
                    left.push(group);
                    return;
                }

                if (group.status === 'pending' || group.status === 'rejected') {
                    changedLog = true;
                    return;
                }

                delete group.source;
                changedLog = true;
                left.push(group);
            });

            if (changedLog) {
                await Core.writeRaw('log.json',
                    JSON.stringify({ changes: left }, null, 2) + '\n');
                changed = true;
            }
        } catch (e) { /* лог мог не читаться */ }

        // Старые связи links (для документов, смерженных до версий)
        const links = Array.isArray(knownLinks) && knownLinks.length
            ? knownLinks
            : Core.getLinks();

        if (links.length) {
            for (const link of links) {
                if (!link || !link.id) continue;

                try {
                    const file = await Core.readRaw(link.id);
                    const json = JSON.parse(file.content);

                    if (Array.isArray(json.links)) {
                        json.links = json.links.filter(item => item && item.id !== path);
                        if (!json.links.length) delete json.links;
                        await Core.writeRaw(link.id, JSON.stringify(json, null, 2) + '\n');
                    }
                } catch (e) { /* партнёра уже нет */ }
            }

            try {
                const own = await Core.readRaw(path);
                const json = JSON.parse(own.content);
                if (Array.isArray(json.links)) {
                    delete json.links;
                    await Core.writeRaw(path, JSON.stringify(json, null, 2) + '\n');
                }
            } catch (e) { /* файл мог быть новым */ }

            Core.clearLinks();
            changed = true;
        }

        // Старый мерж «в папку» через tree.pendingMerge
        try {
            const file = await VirtualTree.read();
            let hasPending = false;

            (function walk(node) {
                if (!node) return;
                if (Array.isArray(node.pendingMerge) &&
                    node.pendingMerge.some(item => item && item.from === path)) {
                    hasPending = true;
                }
                (node.children || []).forEach(walk);
            })(file.json);

            if (hasPending) {
                await VirtualTree.update(json => {
                    (function walk(node) {
                        if (!node) return;
                        if (Array.isArray(node.pendingMerge)) {
                            node.pendingMerge = node.pendingMerge.filter(item =>
                                !item || item.from !== path);
                            if (!node.pendingMerge.length) delete node.pendingMerge;
                        }
                        (node.children || []).forEach(walk);
                    })(json);
                }, 'tree.json: связь снята после сохранения');
                changed = true;
            }
        } catch (e) { /* tree.json мог не читаться */ }

        if (changed) await reloadVirtualTree();
    }

    /**
     * Связать два JSON-документа: ключ links с id партнёра в каждом.
     */
    async function linkDocuments(fromPath, toPath) {
        const pairs = [[fromPath, toPath], [toPath, fromPath]];

        for (const pair of pairs) {
            const file = await Core.readRaw(pair[0]);
            let json;

            try {
                json = JSON.parse(file.content);
            } catch (e) {
                throw new Error('Файл не JSON: ' + pair[0]);
            }

            const links = Array.isArray(json.links) ? json.links : [];
            if (!links.some(link => link && link.id === pair[1])) {
                links.push({ id: pair[1] });
            }
            json.links = links;

            await Core.writeRaw(pair[0], JSON.stringify(json, null, 2) + '\n');
        }
    }

    /**
     * Пометить общий файл как ожидающий мерж и связать документы.
     */
    /**
     * Перед мержем открытый источник/приёмник должен быть сохранён:
     * мержим только то, что уже лежит в файле.
     */
    async function ensureSavedForMerge(path) {
        if (Core.getCurrentPath() !== path) return true;
        if (!eventLog.events.length && !currentHasChanges()) return true;
        return await saveFlow();
    }

    /**
     * Дельта между сохранённым целевым и исходным файлом.
     * @returns {{type:string, block:Array, cell:Array, order:Array, prevOrder:Array,
     *   sheetOrder:Array, prevSheetOrder:Array, structural:boolean}|null}
     */
    function pendingVersionDelta(target, source) {
        if (Array.isArray(target.blocks) && Array.isArray(source.blocks)) {
            DocView.ensureBlockIds(target.blocks);
            DocView.ensureBlockIds(source.blocks);

            const block = diffBlockVersions(target.blocks, source.blocks);
            const prevOrder = target.blocks.map(item => item.id);
            const order = source.blocks.map(item => item.id);
            const structural = prevOrder.join('|') !== order.join('|');

            if (!block.length && !structural) return null;

            return {
                type: 'doc', block, cell: [], order, prevOrder,
                sheetOrder: [], prevSheetOrder: [], structural
            };
        }

        if (Array.isArray(target.sheets) && Array.isArray(source.sheets)) {
            const cell = diffCellVersions(target, source);
            const prevSheetOrder = target.sheets.map(sheet => sheet.name);
            const sheetOrder = source.sheets.map(sheet => sheet.name);
            const structural = prevSheetOrder.join('|') !== sheetOrder.join('|');

            if (!cell.length && !structural) return null;

            return {
                type: 'table', block: [], cell, order: [], prevOrder: [],
                sheetOrder, prevSheetOrder, structural
            };
        }

        throw new Error('Мержить можно только документ в документ или таблицу в таблицу');
    }

    async function markMerge(sourceNode, targetNode, user) {
        if (!sourceNode || !sourceNode.file) {
            throw new Error('Смержить можно только файл');
        }
        if (!sourceNode.holder) {
            throw new Error('У файла не задан holder');
        }

        // Мерж в папку: файла с таким именем ещё нет — это добавление
        if (targetNode && !targetNode.file) {
            const destDir = resolveTargetDir(targetNode);
            const destPath = destDir + '/' + String(sourceNode.holder).split('/').pop();

            await VirtualTree.update(json => {
                const target = VirtualTree.findByPath(json, targetNode.vpath);
                if (!target) throw new Error('Папка не найдена в tree.json');

                const list = Array.isArray(target.pendingMerge) ? target.pendingMerge : [];
                const entry = {
                    user: String(user.displayName || user.name),
                    from: String(sourceNode.holder),
                    to: destPath,
                    kind: 'add',
                    folder: targetNode.vpath
                };

                const existing = list.find(item =>
                    item.user === entry.user && item.from === entry.from);

                if (existing) {
                    existing.to = entry.to;
                    existing.kind = 'add';
                    existing.folder = entry.folder;
                    existing.status = 'pending';
                } else {
                    list.push(entry);
                }

                target.pendingMerge = list;
            }, 'tree.json: мерж в папку «' + targetNode.name + '»');

            return true;
        }

        if (!targetNode || !targetNode.file) throw new Error('Назначение не выбрано');
        if (!targetNode.holder) {
            throw new Error('У файла не задан holder');
        }

        // Обычно мержатся одноимённые документы; иное — под подтверждение
        if (String(sourceNode.name) !== String(targetNode.name)) {
            const ok = await Dialog.confirmMergeMismatch(sourceNode.name, targetNode.name);
            if (!ok) return false;
        }

        const sourcePath = String(sourceNode.holder);
        const targetPath = String(targetNode.holder);

        // Защита от дурака: мержим только сохранённые версии файлов
        if (!(await ensureSavedForMerge(sourcePath))) return false;
        if (!(await ensureSavedForMerge(targetPath))) return false;

        const sourceJson = JSON.parse((await Core.readRaw(sourcePath)).content);
        const targetJson = JSON.parse((await Core.readRaw(targetPath)).content);

        // Защита от дурака: в файле не должно быть непринятых шагов
        [
            [sourcePath, sourceJson],
            [targetPath, targetJson]
        ].forEach(([path, json]) => {
            const logs = json && json.logs;
            if (logs && Array.isArray(logs.events) && Number(logs.cursor) > 0) {
                throw new Error('В файле ' + path +
                    ' есть непринятые шаги. Откройте его и сохраните перед мержем.');
            }
        });

        const delta = pendingVersionDelta(targetJson, sourceJson);

        if (!delta) {
            setStatus('Мерж не нужен: файлы совпадают', 'saved');
            return false;
        }

        const userName = String(user.displayName || user.name);
        const changes = await readLogChanges();

        // Повторный мерж того же пользователя заменяет его прежнюю заявку
        const kept = changes.filter(group => !(group &&
            group.path === targetPath && group.source === sourcePath &&
            group.user === userName &&
            (group.status === 'pending' || group.status === 'rejected')));

        const active = kept
            .filter(group => group && group.path === targetPath &&
                group.status === 'active')
            .sort((a, b) => String(a.datetime || '').localeCompare(String(b.datetime || '')))
            .pop();

        kept.push({
            id: versionId(),
            parent: active && active.id ? active.id : null,
            datetime: new Date().toISOString(),
            name: String(targetNode.name || '').replace(/\.json$/i, ''),
            path: targetPath,
            type: delta.type,
            user: userName,
            status: 'pending',
            source: sourcePath,
            block: delta.block,
            cell: delta.cell,
            order: delta.order,
            prevOrder: delta.prevOrder,
            sheetOrder: delta.sheetOrder,
            prevSheetOrder: delta.prevSheetOrder,
            structural: delta.structural
        });

        await Core.writeRaw('log.json', JSON.stringify({ changes: kept }, null, 2) + '\n');
        return true;
    }

    /**
     * Куда физически писать: holder папки; если его нет — общий каталог
     * файлов внутри неё; иначе её имя.
     */
    function resolveTargetDir(node) {
        if (!node) return '';
        if (node.holder) return String(node.holder);

        const dirs = new Set();
        (function walk(current) {
            if (!current) return;
            if (current.file) {
                const holder = String(current.holder || '');
                if (holder.indexOf('/') !== -1) {
                    dirs.add(holder.slice(0, holder.lastIndexOf('/')));
                }
                return;
            }
            (current.children || []).forEach(walk);
        })(node);

        if (dirs.size === 1) return Array.from(dirs)[0];
        return String(node.name || '');
    }

    /**
     * Скопировать или переместить узел дерева и обновить tree.json.
     * @param {'copy'|'move'} mode
     * @param {object} sourceNode — узел-источник
     * @param {object} targetNode — папка назначения
     */
    async function performTransfer(mode, sourceNode, targetNode, user, origin) {
        if (!sourceNode || !targetNode) {
            throw new Error('Не выбраны источник и назначение');
        }
        if (targetNode.file) throw new Error('Назначение — файл, а не папка');

        const isFolder = !sourceNode.file;
        const sourceHolder = String(sourceNode.holder || '');
        const targetDir = resolveTargetDir(targetNode);

        if (!targetDir) throw new Error('Не удалось определить папку назначения');
        if (!isFolder && !sourceHolder) throw new Error('У файла не задан holder');

        const files = [];
        (function walk(node) {
            if (!node) return;
            if (node.file) {
                if (node.holder) files.push(node);
                return;
            }
            (node.children || []).forEach(walk);
        })(sourceNode);

        if (!files.length) throw new Error('В выбранной папке нет файлов');

        if (isFolder && sourceHolder &&
            (targetDir === sourceHolder || targetDir.indexOf(sourceHolder + '/') === 0)) {
            throw new Error('Нельзя перенести папку внутрь себя');
        }

        const steps = files.map(node => {
            const holder = String(node.holder);
            let rel;

            if (!isFolder) {
                rel = holder.split('/').pop();
            } else if (sourceHolder && holder.indexOf(sourceHolder + '/') === 0) {
                rel = holder.slice(sourceHolder.length + 1);
            } else {
                rel = holder.split('/').pop();
            }

            const prefix = isFolder ? sourceNode.name + '/' : '';
            return { from: holder, to: targetDir + '/' + prefix + rel, node };
        });

        let cloneName = null;
        let replaceTarget = false;

        // Клон в своё пространство: имя уже занято
        if (origin === 'clone' && !isFolder && await Core.pathExists(steps[0].to)) {
            const choice = await Dialog.conflictClone(sourceNode.name);

            if (!choice || choice === 'cancel') return;

            if (choice === 'rename') {
                const name = await Dialog.promptName({
                    title: 'Новое имя',
                    caption: 'Имя документа в вашем репозитории',
                    placeholder: 'например: Инструкция (копия)',
                    submit: 'Клонировать'
                });
                if (!name) return;

                cloneName = name;
                steps[0].to = targetDir + '/' + name + '.json';
            } else if (choice === 'replace') {
                replaceTarget = true;
            }
        }

        for (const step of steps) {
            if (replaceTarget && step === steps[0]) continue;
            if (await Core.pathExists(step.to)) {
                throw new Error('В папке уже есть файл ' + step.to);
            }
        }

        if (replaceTarget) {
            await Core.deleteFile(steps[0].to);
        }

        for (const step of steps) {
            const file = await Core.readRaw(step.from);
            await Core.writeRaw(step.to, file.content);
        }

        try {
            await VirtualTree.update(json => {
                const containerPath = Array.isArray(targetNode.vpath) ? targetNode.vpath : null;
                const container = (containerPath && VirtualTree.findByPath(json, containerPath)) ||
                    VirtualTree.findOwnSection(json, user);
                if (!container) throw new Error('Папка назначения не найдена в tree.json');

                if (!isFolder) {
                    if (replaceTarget && Array.isArray(container.children)) {
                        const index = container.children.findIndex(child =>
                            String(child.name) === String(sourceNode.name));
                        if (index !== -1) container.children.splice(index, 1);
                    }

                    VirtualTree.addChild(container, {
                        file: true,
                        type: sourceNode.type || 'docx',
                        name: cloneName || sourceNode.name,
                        holder: steps[0].to,
                        view: [user.name],
                        children: null
                    });
                } else {
                    const destPrefix = targetDir + '/' + sourceNode.name;

                    if (sourceHolder) {
                        VirtualTree.addChild(container,
                            VirtualTree.cloneNode(sourceNode, sourceHolder, destPrefix));
                    } else {
                        const folderNode = VirtualTree.addChild(container, {
                            file: false,
                            type: null,
                            name: sourceNode.name,
                            holder: destPrefix,
                            owner: user.name,
                            view: [user.name],
                            children: []
                        });

                        files.forEach((node, index) => {
                            VirtualTree.addChild(folderNode, {
                                file: true,
                                type: node.type || 'docx',
                                name: node.name,
                                holder: steps[index].to,
                                view: [user.name],
                                children: null
                            });
                        });
                    }
                }

                if (mode === 'move' && Array.isArray(sourceNode.vpath)) {
                    VirtualTree.removeByPath(json, sourceNode.vpath);
                }
            }, 'tree.json: ' + (mode === 'move' ? 'перемещение' : 'копирование'));
        } catch (e) {
            // Файлы уже скопированы — убираем их, чтобы не оставить бесхозные
            for (const step of steps) await Core.deleteFile(step.to).catch(() => {});
            throw new Error('Не удалось обновить дерево: ' + e.message +
                '. Скопированные файлы удалены.');
        }

        if (mode === 'move') {
            const failed = [];
            for (const step of steps) {
                try {
                    await Core.deleteFile(step.from);
                } catch (e) {
                    failed.push(step.from);
                }
            }

            // Дерево уже обновлено — честно сообщаем, что осталось на диске
            if (failed.length) {
                throw new Error('Дерево обновлено, но не удалось удалить: ' +
                    failed.join(', '));
            }
        }

        return targetDir;
    }

    // ----- Панель мержа -----

    let mergeEntries = [];
    let mergeSelected = [];
    let mergeTarget = null;
    let mergePreviewToken = 0;

    const MERGE_COLORS = ['#90caf9', '#a5d6a7', '#ce93d8', '#bcaaa4',
        '#b0bec5', '#ffe082', '#ffab91', '#80deea'];

    let mergeLayers = null;

    function mergeColor(index) {
        return MERGE_COLORS[index % MERGE_COLORS.length];
    }

    let mergePreviewItems = [];
    let mergePreviewRaf = 0;

    function clearMergeLayers() {
        mergePreviewItems = [];
        if (mergeLayers) mergeLayers.innerHTML = '';
    }

    /** Пересчитать позиции слоёв по текущим координатам блоков. */
    function positionMergePreviews() {
        for (const item of mergePreviewItems) {
            let el = null;
            try { el = item.target(); } catch (e) { el = null; }
            if (!el) continue;

            const rect = el.getBoundingClientRect();
            item.box.style.left = Math.round(rect.left) + 'px';
            item.box.style.top = Math.round(rect.top) + 'px';
            item.box.style.width = Math.round(rect.width) + 'px';
            item.box.style.minHeight = Math.round(rect.height) + 'px';
        }
    }

    function scheduleMergePreviewPosition() {
        if (!mergePreviewItems.length || mergePreviewRaf) return;

        // setTimeout, а не rAF: в headless-проверках кадры не гарантированы
        mergePreviewRaf = setTimeout(() => {
            mergePreviewRaf = 0;
            positionMergePreviews();
        }, 16);
    }

    /** Страховка от прокрутки, которая не даёт события (iframe, программный scrollTop). */
    let mergePreviewTimer = 0;

    function startMergePreviewTimer() {
        if (mergePreviewTimer) return;

        mergePreviewTimer = setInterval(() => {
            if (!mergePreviewItems.length) {
                clearInterval(mergePreviewTimer);
                mergePreviewTimer = 0;
                return;
            }
            positionMergePreviews();
        }, 120);
    }

    document.addEventListener('scroll', scheduleMergePreviewPosition, true);

    if (docContainer) {
        docContainer.addEventListener('scroll', scheduleMergePreviewPosition, { passive: true });
    }
    const tableScroll = $('table-container');
    if (tableScroll) {
        tableScroll.addEventListener('scroll', scheduleMergePreviewPosition, { passive: true });
    }

    window.addEventListener('resize', scheduleMergePreviewPosition);

    function ensureMergeLayers() {
        if (mergeLayers) return mergeLayers;

        mergeLayers = document.createElement('div');
        mergeLayers.className = 'merge-layers';
        document.body.appendChild(mergeLayers);
        return mergeLayers;
    }

    /** Блок предпросмотра с обычной разметкой (# — заголовок и т.п.). */
    function previewBlockElement(text) {
        const raw = String(text == null ? '' : text).replace(/\r\n/g, '\n');
        const first = raw.split('\n')[0].trim();
        const heading = /^(#{1,6})\s+(.*)$/.exec(first);

        if (heading) {
            const el = document.createElement('h' + heading[1].length);
            el.className = 'merge-block-title';
            el.innerHTML = MarkdownDoc.renderInline(heading[2]);
            return el;
        }

        const el = document.createElement('div');
        el.innerHTML = MarkdownDoc.renderInline(raw);
        return el;
    }

    function addBlockOverlay(target, color, text, selectionColor, label) {
        const layer = ensureMergeLayers();

        const box = document.createElement('div');
        box.className = 'merge-block';
        box.style.border = '2px solid ' + color;
        if (selectionColor) box.style.outline = '2px solid ' + selectionColor;

        box.appendChild(previewBlockElement(text));

        if (label) {
            const badge = document.createElement('div');
            badge.className = 'merge-block-note';
            badge.textContent = label;
            box.appendChild(badge);
        }

        layer.appendChild(box);

        mergePreviewItems.push({ target, box });
    }

    /** Отличия ячеек по всем листам. */
    function diffCells(shared, own) {
        const a = shared.sheets || [];
        const b = own.sheets || [];
        const out = [];
        const count = Math.max(a.length, b.length);

        for (let sheet = 0; sheet < count; sheet += 1) {
            const left = a[sheet] || {};
            const right = b[sheet] || {};
            const rows = Math.max((left.data || []).length, (right.data || []).length);

            for (let row = 0; row < rows; row += 1) {
                const lr = (left.data || [])[row] || [];
                const rr = (right.data || [])[row] || [];
                const cols = Math.max(lr.length, rr.length);

                for (let col = 0; col < cols; col += 1) {
                    const from = String(lr[col] == null ? '' : lr[col]);
                    const to = String(rr[col] == null ? '' : rr[col]);
                    if (from !== to) out.push({ sheet, row, col, text: to });
                }
            }
        }

        return out;
    }

    function clearSelectionOutlines() {
        document.querySelectorAll('.history-selected-block')
            .forEach(el => el.classList.remove('history-selected-block'));
        document.querySelectorAll('.merge-selected-block').forEach(el => {
            el.classList.remove('merge-selected-block');
            el.style.removeProperty('--merge-block-color');
        });
    }

    /** Обвести блоки/ячейки версии на doc-page. */
    function outlineGroup(group, className, color) {
        if (!group) return;

        const doc = DocView.getDocument();
        const blocks = doc && Array.isArray(doc.blocks) ? doc.blocks : [];

        (group.block || []).forEach(entry => {
            if (!entry || entry.id == null) return;
            const index = blocks.findIndex(block =>
                String(block.id) === String(entry.id));
            if (index === -1) return;

            const el = document.querySelector('[data-block="' + index + '"]');
            if (!el) return;

            el.classList.add(className);
            if (color) el.style.setProperty('--merge-block-color', color);
        });

        const active = SheetView.getActiveSheet();
        if (!active) return;

        (group.cell || []).forEach(entry => {
            if (!entry || entry.sheet !== active.name) return;

            const row = Number(entry.row) - 1;
            const col = columnIndex(entry.column);
            if (row < 0 || col < 0) return;

            const td = document.querySelector('#table-container td[data-row="' + row +
                '"][data-col="' + col + '"]');
            if (!td) return;

            td.classList.add(className);
            if (color) td.style.setProperty('--merge-block-color', color);
        });
    }

    /** История — голубая рамка; выбранный пользователь мержа — своего цвета. */
    function updateCombinedHighlight() {
        clearSelectionOutlines();

        if (selectedHistoryGroup) {
            outlineGroup(selectedHistoryGroup, 'history-selected-block');
        }

        if (mergeSelected.length) {
            const entry = mergeEntries[mergeSelected[0]];
            if (entry && entry.kind === 'version') {
                outlineGroup(entry, 'merge-selected-block',
                    mergeColor(mergeSelected[0]));
            }
        }
    }

    async function restoreActiveVersion() {
        const path = Core.getCurrentPath();
        if (!path) return;
        if (!(await resolveUnsaved())) return;

        const groups = await versionGroups(path);
        const active = groups.find(group => group.status === 'active');

        if (active) {
            await applyVersionToModel(active);
            return;
        }

        loadingDocument = true;
        try {
            await Core.openFile(path);
        } finally {
            loadingDocument = false;
        }
        beginDocumentSession();
    }

    /** Клик по пользователю мержа = показать его версию на doc-page. */
    async function previewMergeUser(index) {
        const entry = mergeEntries[index];
        if (!entry) return;

        const selected = mergeSelected[0] === index;

        if (entry.kind !== 'version') {
            mergePreviewToken += 1;
            mergeSelected = selected ? [] : [index];
            renderMergePanel();
            updateCombinedHighlight();
            setStatus(selected ? '' : 'Файл будет добавлен: ' + entry.to, 'saved');
            return;
        }

        if (selected) {
            mergePreviewToken += 1;
            mergeSelected = [];
            renderMergePanel();
            await restoreActiveVersion();
            updateCombinedHighlight();
            return;
        }

        // Выделение включаем сразу — «Принять»/«Отклонить» доступны без ожидания
        const token = ++mergePreviewToken;
        mergeSelected = [index];
        renderMergePanel();
        updateCombinedHighlight();
        setStatus('Загрузка версии: ' + entry.user, 'saving');

        // Не теряем правки администратора в открытом общем документе
        if (!(await resolveUnsaved())) {
            if (token === mergePreviewToken) {
                mergeSelected = [];
                renderMergePanel();
                updateCombinedHighlight();
            }
            return;
        }

        const state = await versionState(entry);
        if (token !== mergePreviewToken || mergeSelected[0] !== index) return;
        if (!state) {
            mergeSelected = [];
            renderMergePanel();
            updateCombinedHighlight();
            return;
        }

        loadingDocument = true;
        try {
            if (state.type === 'table') SheetView.setWorkbook(state.workbook);
            else DocView.replaceBlocks(state.blocks);
        } finally {
            loadingDocument = false;
        }

        resetLogs();
        if (viewMode === 'document') DocView.markSaved();
        else SheetView.markSaved();

        updateCombinedHighlight();
        updateButtons();
        setStatus('Просмотр мержа: ' + entry.user, 'saved');
    }

    function resetMergePreview() {
        clearMergeLayers();
        if (mergeOverlay) mergeOverlay.hidden = true;
        updateCombinedHighlight();
    }

    function hideMergePanel() {
        if (mergePanel) mergePanel.hidden = true;
        const viewPanel = $('view-panel');
        if (viewPanel) viewPanel.classList.remove('merge-open');
        if (mergeOverlay) mergeOverlay.hidden = true;
        mergeEntries = [];
        mergeSelected = [];
        mergeTarget = null;
        resetMergePreview();
    }

    function blockText(block) {
        if (!block) return '';
        if (typeof block.text === 'string') return block.text;
        return JSON.stringify(block);
    }

    /** Структурная подпись блока без текста. */
    function blockShape(block) {
        if (!block) return '';
        const copy = Object.assign({}, block);
        delete copy.text;
        return JSON.stringify(copy);
    }

    /**
     * Блоки сдвинуты: одинаковый блок стоит в документах на разных местах.
     * Тогда переносить по индексам нельзя.
     */
    function blocksShifted(shared, own) {
        const a = shared.blocks;
        const b = own.blocks;
        const keysA = a.map(block => JSON.stringify(block));
        const keysB = b.map(block => JSON.stringify(block));

        return a.some((block, index) => {
            if (keysA[index] === keysB[index]) return false;
            return keysB.indexOf(keysA[index]) !== -1 ||
                keysA.indexOf(keysB[index]) !== -1;
        });
    }

    /**
     * Отличия блоков: документ пользователя относительно общего.
     */
    function diffBlocks(shared, own) {
        const a = Array.isArray(shared && shared.blocks) ? shared.blocks : null;
        const b = Array.isArray(own && own.blocks) ? own.blocks : null;
        if (!a || !b) return [];

        const diffs = [];
        const max = Math.max(a.length, b.length);

        for (let i = 0; i < max; i += 1) {
            const left = a[i];
            const right = b[i];

            if (!right) {
                diffs.push({ index: i, kind: 'removed', text: blockText(left) });
                continue;
            }
            if (!left) {
                diffs.push({ index: i, kind: 'added', text: blockText(right) });
                continue;
            }
            if (JSON.stringify(left) !== JSON.stringify(right)) {
                diffs.push({ index: i, kind: 'changed', text: blockText(right) });
            }
        }
        return diffs;
    }

    function mergeIconFor(node, user, entries) {
        // Значок у документа-источника: и у пользователя, и у администратора,
        // который мержит из своего раздела в общий.
        const holder = String(node.holder || '');
        const mine = holder
            ? (entries || []).filter(item => item && item.from === holder)
            : [];

        // active/inactive с source — версия пользователя была принята
        if (mine.some(item => item.status === 'active' ||
            item.status === 'inactive' || item.status === 'accepted')) {
            return 'ok';
        }
        if (mine.some(item => item.status === 'rejected')) return 'reject';
        if (mine.some(item => !item.status || item.status === 'pending')) return 'clock';

        // Приёмник: «!» — есть ожидающая версия пользователя
        if (Roles.canAdminister(node, user)) {
            if ((entries || []).some(item => item && item.to === holder &&
                item.status === 'pending')) {
                return 'alert';
            }

            const list = Array.isArray(node.pendingMerge) ? node.pendingMerge : [];
            return list.some(item => item.status !== 'accepted' && item.status !== 'rejected')
                ? 'alert'
                : null;
        }

        return null;
    }

    async function refreshMergePanel(node) {
        hideMergePanel();

        const who = Identity.getCurrent();
        if (!Roles.canAdminister(node, who) || !Array.isArray(node.vpath)) return;

        let entries = [];

        if (node.file && node.holder) {
            // Мерж общего документа = pending-версии в его истории
            const changes = await readLogChanges();
            entries = changes
                .filter(group => group && group.path === node.holder &&
                    group.status === 'pending' && group.source)
                .map(group => Object.assign({}, group, {
                    kind: 'version',
                    from: group.source,
                    to: group.path
                }));
        } else {
            // Старый мерж «в папку»: добавление нового файла
            try {
                const file = await VirtualTree.read();
                const target = VirtualTree.findByPath(file.json, node.vpath);
                entries = (target && Array.isArray(target.pendingMerge))
                    ? target.pendingMerge.filter(entry => entry &&
                        entry.status !== 'accepted' && entry.status !== 'rejected')
                    : [];
            } catch (e) {
                return;
            }
        }

        if (!entries.length) return;

        mergeTarget = node;
        mergeEntries = entries;
        mergeSelected = [];
        if (mergePanel) mergePanel.hidden = false;
        const viewPanel = $('view-panel');
        if (viewPanel) viewPanel.classList.add('merge-open');
        renderMergePanel();
    }

    function renderMergePanel() {
        if (!mergeUsers) return;
        mergeUsers.innerHTML = '';

        mergeEntries.forEach((entry, index) => {
            const row = document.createElement('div');
            row.className = 'merge-user';
            row.textContent = entry.user;

            // Цвет пользователя — полоска слева; выбранный — голубой фон
            row.style.borderLeft = '4px solid ' + mergeColor(index);

            if (mergeSelected.indexOf(index) !== -1) {
                row.classList.add('selected');
            }

            row.addEventListener('click', () => previewMergeUser(index));

            mergeUsers.appendChild(row);
        });

        const has = mergeSelected.length > 0;
        if (mergeAccept) mergeAccept.disabled = !has;
        if (mergeReject) mergeReject.disabled = !has;
    }

    /** Добавление файла не с чем сопоставлять — показываем списком. */
    async function showAddPreview(entry) {
        return previewMerge(entry);
    }

    async function previewMerge(entry) {
        resetMergePreview();

        if (!mergeOverlay) return;

        try {
            if (entry.kind === 'add') {
                const own = JSON.parse((await Core.readRaw(entry.from)).content);
                const blocks = Array.isArray(own.blocks) ? own.blocks : [];

                mergeOverlay.innerHTML = '';

                const title = document.createElement('div');
                title.className = 'merge-title';
                title.textContent = 'Добавление файла: ' + entry.user;
                mergeOverlay.appendChild(title);

                const where = document.createElement('div');
                where.className = 'merge-who';
                where.textContent = 'Куда: ' + entry.to;
                mergeOverlay.appendChild(where);

                blocks.forEach(block => {
                    const box = document.createElement('div');
                    box.className = 'merge-diff';

                    const text = document.createElement('div');
                    text.className = 'merge-text';
                    const mark = document.createElement('mark');
                    mark.textContent = blockText(block);
                    text.appendChild(mark);

                    box.appendChild(text);
                    mergeOverlay.appendChild(box);
                });

                mergeOverlay.hidden = false;
                return;
            }

            const shared = JSON.parse((await Core.readRaw(entry.to)).content);
            const own = JSON.parse((await Core.readRaw(entry.from)).content);
            const diffs = diffBlocks(shared, own);

            mergeOverlay.innerHTML = '';

            const title = document.createElement('div');
            title.className = 'merge-title';
            title.textContent = 'Отличия блоков: ' + entry.user;
            mergeOverlay.appendChild(title);

            if (!diffs.length) {
                const empty = document.createElement('div');
                empty.className = 'modal-hint';
                empty.textContent = 'Различий в блоках не найдено';
                mergeOverlay.appendChild(empty);
            }

            diffs.forEach(item => {
                const box = document.createElement('div');
                box.className = 'merge-diff';

                const who = document.createElement('div');
                who.className = 'merge-who';
                who.textContent = 'Блок ' + (item.index + 1) + ' — ' +
                    (item.kind === 'added' ? 'добавлен' :
                        item.kind === 'removed' ? 'удалён' : 'изменён');
                box.appendChild(who);

                const text = document.createElement('div');
                text.className = 'merge-text';

                if (item.kind === 'removed') {
                    text.textContent = '(у пользователя этого блока нет)';
                } else {
                    const mark = document.createElement('mark');
                    mark.textContent = item.text;
                    text.appendChild(mark);
                }

                box.appendChild(text);
                mergeOverlay.appendChild(box);
            });

            mergeOverlay.hidden = false;
        } catch (e) {
            setStatus(e.message, 'error');
        }
    }

    async function appendMergeLog(entry, diffs, ownBlocks) {
        let log = [];

        try {
            const file = await Core.readRaw('logs.json');
            log = JSON.parse(file.content);
            if (!Array.isArray(log)) log = [];
        } catch (e) {
            log = [];
        }

        log.push({
            document: entry.to,
            datetime: new Date().toISOString(),
            blocks: diffs.map(item => ownBlocks[item.index]).filter(Boolean),
            author: entry.user
        });

        await Core.writeRaw('logs.json', JSON.stringify(log, null, 2) + '\n');
    }

    async function updateMergeStatus(entries, status) {
        await VirtualTree.update(json => {
            (function walk(node) {
                if (!node) return;

                if (Array.isArray(node.pendingMerge)) {
                    node.pendingMerge.forEach(item => {
                        if (entries.some(entry => entry.user === item.user &&
                            entry.from === item.from && entry.to === item.to)) {
                            item.status = status;
                        }
                    });
                }

                (node.children || []).forEach(walk);
            })(json);
        }, 'tree.json: статус мержа ' + status);
    }

    /** Принять pending-версию = перейти к этой версии общего документа. */
    async function acceptVersion(entry) {
        const path = String(entry.to || entry.path);
        if (!path) return false;
        if (!(await resolveUnsaved())) return false;

        if (Core.getCurrentPath() !== path) {
            await Core.openFile(path);
            beginDocumentSession();
        }

        const state = await versionState(entry);
        if (!state) throw new Error('Не удалось построить состояние версии');

        loadingDocument = true;
        try {
            if (state.type === 'table') SheetView.setWorkbook(state.workbook);
            else DocView.replaceBlocks(state.blocks);
        } finally {
            loadingDocument = false;
        }

        resetLogs();
        Core.setLogs(emptyEventLog());

        await Core.save();
        await activateVersion(path, entry.id);
        beginDocumentSession();
        selectedHistoryGroup = null;
        await reloadVirtualTree();
        return true;
    }

    async function acceptMerges() {
        mergePreviewToken += 1;
        const who = Identity.getCurrent();
        const selected = Array.from(mergeSelected)
            .map(index => mergeEntries[index])
            .filter(Boolean);

        if (!selected.length) return;

        try {
            const versions = selected.filter(entry => entry.kind === 'version');
            const adds = selected.filter(entry => entry.kind === 'add');

            if (versions.length > 1) {
                setStatus('Принять можно одну версию за раз', 'error');
                return;
            }

            if (versions.length) {
                await acceptVersion(versions[0]);
                await refreshMergePanel(mergeTarget);
                setStatus('Версия пользователя принята', 'saved');
                return;
            }

            const applied = [];

            for (const entry of adds) {
                const file = await Core.readRaw(entry.from);
                await Core.writeRaw(entry.to, file.content);

                const own = JSON.parse(file.content);
                const blocks = Array.isArray(own.blocks) ? own.blocks : [];

                await VirtualTree.update(json => {
                    const folder = Array.isArray(entry.folder)
                        ? VirtualTree.findByPath(json, entry.folder)
                        : null;
                    const container = folder || json;

                    VirtualTree.addChild(container, {
                        file: true,
                        type: 'docx',
                        name: String(entry.to).split('/').pop().replace(/\.json$/i, ''),
                        holder: entry.to,
                        view: Array.isArray(container.view)
                            ? container.view.slice()
                            : [who && who.name],
                        children: null
                    });
                }, 'tree.json: добавлен «' + String(entry.to).split('/').pop() + '»');

                await appendMergeLog(entry, blocks.map((block, index) => ({ index })), blocks);
                applied.push(entry);
            }

            if (!applied.length) {
                setStatus('Мерж отменён', 'saved');
                return;
            }

            await updateMergeStatus(applied, 'accepted');
            await reloadVirtualTree();
            await refreshMergePanel(mergeTarget);
            setStatus('Мерж принят', 'saved');
        } catch (e) {
            setStatus(e.message, 'error');
        }
    }

    async function rejectMerges() {
        mergePreviewToken += 1;
        const selected = Array.from(mergeSelected)
            .map(index => mergeEntries[index])
            .filter(Boolean);

        if (!selected.length) return;

        try {
            const versions = selected.filter(entry => entry.kind === 'version');
            const adds = selected.filter(entry => entry.kind === 'add');

            if (versions.length) {
                const changes = await readLogChanges();
                const ids = new Set(versions.map(entry => String(entry.id)));

                changes.forEach(group => {
                    if (group && ids.has(String(group.id)) &&
                        group.status === 'pending') {
                        group.status = 'rejected';
                    }
                });

                await Core.writeRaw('log.json',
                    JSON.stringify({ changes }, null, 2) + '\n');
            }

            if (adds.length) await updateMergeStatus(adds, 'rejected');

            // Если на doc-page был показан отклонённый вариант — вернуть активный
            if (versions.length) await restoreActiveVersion();

            selectedHistoryGroup = null;
            updateCombinedHighlight();

            await reloadVirtualTree();
            await refreshMergePanel(mergeTarget);
            setStatus('Мерж отклонён', 'saved');
        } catch (e) {
            setStatus(e.message, 'error');
        }
    }

    if (mergeAccept) mergeAccept.addEventListener('click', acceptMerges);
    if (mergeReject) mergeReject.addEventListener('click', rejectMerges);

    // Клик по пустому месту панели снимает всё выделение
    if (mergePanel) {
        mergePanel.addEventListener('click', (event) => {
            if (!mergeSelected.length) return;
            if (event.target.closest('.merge-user')) return;
            if (event.target.closest('.merge-actions')) return;

            mergeSelected = [];
            renderMergePanel();
            restoreActiveVersion().then(updateCombinedHighlight);
        });
    }

    // ----- История изменений -----

    let historyOpen = false;
    let selectedHistoryGroup = null;
    let currentDocOwner = 'shared';

    function historyId(path) {
        return String(path || '').split('/').pop().replace(/\.json$/i, '');
    }

    function generateDocId() {
        return 'doc-' + Date.now().toString(36) + '-' +
            Math.random().toString(36).slice(2, 6);
    }

    /**
     * История того репозитория, где лежит открытый документ.
     */
    function historyPathForDoc() {
        const owner = String(currentDocOwner || 'shared');
        if (owner === 'shared') return 'history.json';
        if (owner === 'admin') return 'admin/history.json';
        return owner + '/history.json';
    }

    function historyPathFor(user) {
        if (!user) return 'history.json';
        return user.role === Roles.ADMIN
            ? 'admin/history.json'
            : String(user.name) + '/history.json';
    }

    async function readHistory(path) {
        try {
            const file = await Core.readRaw(path);
            const json = JSON.parse(file.content);
            return Array.isArray(json) ? json : [];
        } catch (e) {
            return [];
        }
    }

    async function writeHistory(path, entries) {
        await Core.writeRaw(path, JSON.stringify(entries, null, 2) + '\n');
    }

    function columnLetter(index) {
        let n = Number(index);
        let out = '';

        do {
            out = String.fromCharCode(65 + (n % 26)) + out;
            n = Math.floor(n / 26) - 1;
        } while (n >= 0);

        return out;
    }

    function tableCells() {
        const out = [];
        const workbook = SheetView.getWorkbook();

        (workbook.sheets || []).forEach(sheet => {
            (sheet.data || []).forEach((row, rowIndex) => {
                (row || []).forEach((cell, colIndex) => {
                    const text = String(cell == null ? '' : cell);
                    if (!text.trim()) return;
                    out.push({
                        column: columnLetter(colIndex),
                        string: String(rowIndex + 1),
                        content: text
                    });
                });
            });
        });

        return out;
    }

    /**
     * Только изменённые ячейки (ключи вида sheet:row:col).
     */
    function changedCells(keys) {
        const workbook = SheetView.getWorkbook();
        const out = [];

        (keys || []).forEach(key => {
            const parts = String(key).split(':');
            if (parts.length !== 3) return;

            const sheet = (workbook.sheets || [])[Number(parts[0])];
            const row = Number(parts[1]);
            const col = Number(parts[2]);
            if (!sheet) return;

            const value = sheet.data && sheet.data[row] ? sheet.data[row][col] : '';
            out.push({
                column: columnLetter(col),
                string: String(row + 1),
                content: String(value == null ? '' : value)
            });
        });

        return out;
    }

    /**
     * Снимок изменённых блоков/ячеек до сохранения (markSaved очищает наборы).
     */
    function snapshotChanges() {
        return {
            doc: DocView.getDirtyBlocks ? DocView.getDirtyBlocks() : [],
            cells: SheetView.getDirtyKeys ? SheetView.getDirtyKeys() : []
        };
    }

    /**
     * Записать изменение открытого документа в личную историю.
     */
    async function recordHistory(path, created, changes) {
        if (!virtualTreeMode) return;

        const who = Identity.getCurrent();
        if (!who || who.role === Roles.GUEST) return;

        const isDoc = Core.getViewMode() === 'document';
        const entry = {
            id: historyId(path),
            type: isDoc ? 'doc' : 'table',
            subject: String(who.displayName || who.name),
            date: new Date().toISOString(),
            type_operation: created ? 'create' : 'update'
        };

        if (isDoc) {
            const doc = DocView.getDocument();
            const blocks = (doc && doc.blocks) || [];
            const dirty = (changes && Array.isArray(changes.doc)) ? changes.doc : [];

            entry.doc = dirty.map(index => {
                const block = blocks[index];
                return {
                    id: index + 1,
                    type: (block && block.type) || '',
                    content: blockText(block)
                };
            });
        } else {
            entry.table = changedCells(changes && changes.cells);
        }

        const pathHist = historyPathFor(who);
        const log = await readHistory(pathHist);
        log.push(entry);
        await writeHistory(pathHist, log);
    }

    /**
     * Мерж: записи пользователя по документу заменяют записи в общей истории.
     */
    async function propagateHistoryOnMerge(fromPath, toPath, user) {
        const own = await readHistory(historyPathFor(user));
        const sourceId = historyId(fromPath);

        const changed = own.filter(entry => entry &&
            (entry.id === sourceId || entry.id === String(fromPath)));

        if (!changed.length) return;

        const shared = await readHistory('history.json');
        const entry = Object.assign({}, changed[changed.length - 1], {
            id: historyId(toPath),
            subject: String(user.displayName || user.name),
            date: new Date().toISOString()
        });

        shared.push(entry);
        await writeHistory('history.json', shared);
    }

    /**
     * Клон: записи общего документа копируются в личную историю.
     */
    async function propagateHistoryOnClone(fromPath, toPath, user) {
        const shared = await readHistory('history.json');
        const sourceId = historyId(fromPath);

        const moved = shared
            .filter(entry => entry &&
                (entry.id === sourceId || entry.id === String(fromPath)))
            .map(entry => Object.assign({}, entry, { id: historyId(toPath) }));

        if (!moved.length) return;

        const own = await readHistory(historyPathFor(user));
        await writeHistory(historyPathFor(user), own.concat(moved));
    }

    function updateHistoryButton() {
        if (!historyBtn) return;

        const who = Identity.getCurrent();
        const guest = !!who && who.role === Roles.GUEST;

        historyBtn.disabled = !virtualTreeMode || !who || guest ||
            !Core.getCurrentPath();
    }

    function versionLabel(group) {
        if (!group) return 'Версия';
        if (group.deleted) return 'Удалено';
        if (group.status === 'pending') return 'Ожидает';
        if (group.status === 'rejected') return 'Отклонена';
        return group.status === 'active' ? 'Активна' : 'Версия';
    }

    async function versionGroups(path) {
        const all = await readLogChanges();
        return all
            .filter(group => group && !group.deleted && documentMatches(group, path))
            .sort((a, b) => String(a.datetime || '').localeCompare(String(b.datetime || '')));
    }

    async function clearHistoryForCurrent() {
        const path = Core.getCurrentPath();
        const who = Identity.getCurrent();
        if (!path || !who) return;

        const changes = await readLogChanges();
        const left = changes.filter(group => !documentMatches(group, path));

        await Core.writeRaw('log.json', JSON.stringify({ changes: left }, null, 2) + '\n');

        if (historyOpen) await openHistory();
        setStatus('История документа очищена', 'saved');
    }

    async function openHistory() {
        const who = Identity.getCurrent();
        const path = Core.getCurrentPath();
        if (!who || !historyOverlay || !path) return;

        const groups = await versionGroups(path);
        const byId = new Map(groups.map(group => [group.id, group]));

        historyOverlay.innerHTML = '';

        if (!groups.length) {
            const empty = document.createElement('div');
            empty.className = 'modal-hint';
            empty.textContent = 'История пуста';
            historyOverlay.appendChild(empty);
        }

        groups.slice().reverse().forEach(group => {
            const active = group.status === 'active';
            const box = document.createElement('div');
            box.className = 'history-entry' + (active ? ' current' : '');

            const head = document.createElement('div');
            head.className = 'history-head';
            head.textContent = String(group.datetime || '') + ' · ' +
                versionLabel(group) + ' · ' +
                String(group.name || '') + ' · ' +
                String(group.user || '');
            box.appendChild(head);

            const actions = document.createElement('div');
            actions.className = 'history-actions';
            actions.hidden = true;

            const go = document.createElement('button');
            go.type = 'button';
            go.className = 'btn btn-danger';
            go.textContent = 'Перейти к версии';
            if (active) {
                go.disabled = true;
                go.title = 'Эта версия уже активна';
            }
            go.addEventListener('click', (event) => {
                event.stopPropagation();
                if (go.disabled) return;
                goToVersion(group);
            });

            actions.appendChild(go);
            box.appendChild(actions);

            // Клик по записи = прежний «Просмотр» + голубое выделение
            box.addEventListener('click', async (event) => {
                if (event.target.closest('button')) return;

                if (!(await previewVersion(group))) return;
                selectedHistoryGroup = group;
                historyOverlay.querySelectorAll('.history-entry.active')
                    .forEach(el => el.classList.remove('active'));
                box.classList.add('active');
                actions.hidden = false;

                updateCombinedHighlight();
            });

            historyOverlay.appendChild(box);
        });

        historyOverlay.hidden = false;
        historyOpen = true;
        updateHistoryButton();
    }

    function ancestry(group, byId) {
        const out = [];
        const seen = new Set();
        let current = group;

        while (current && !seen.has(String(current.id))) {
            out.push(current);
            seen.add(String(current.id));
            current = current.parent ? byId.get(String(current.parent)) : null;
        }

        return out;
    }

    /**
     * Состояние целевой версии: читаем сохранённый файл и проходим
     * по цепочке parent, применяя before (назад) и content (вперёд).
     */
    /** Первая версия без активной базы: применяем дельту к файлу напрямую. */
    function applyVersionToFile(target, file) {
        if (target.type === 'table' || (!target.type && Array.isArray(file.sheets))) {
            const workbook = deepCopy(file);

            (target.cell || []).forEach(entry => {
                if (!entry) return;
                const sheet = ((workbook && workbook.sheets) || [])
                    .find(item => item && item.name === entry.sheet);
                if (!sheet) return;

                const row = Number(entry.row) - 1;
                const col = columnIndex(entry.column);
                if (row < 0 || col < 0) return;

                if (!Array.isArray(sheet.data)) sheet.data = [];
                while (sheet.data.length <= row) sheet.data.push([]);
                const line = sheet.data[row];
                while (line.length <= col) line.push('');
                line[col] = entry.content == null ? '' : String(entry.content);
            });

            if (Array.isArray(target.sheetOrder) && target.sheetOrder.length) {
                const byName = new Map(((workbook && workbook.sheets) || [])
                    .map(sheet => [sheet.name, sheet]));
                const ordered = target.sheetOrder.map(name => byName.get(name)).filter(Boolean);
                ((workbook && workbook.sheets) || []).forEach(sheet => {
                    if (target.sheetOrder.indexOf(sheet.name) === -1) ordered.push(sheet);
                });
                workbook.sheets = ordered;
            }

            return { type: 'table', workbook };
        }

        const blocks = deepCopy(Array.isArray(file.blocks) ? file.blocks : []);
        DocView.ensureBlockIds(blocks);

        (target.block || []).forEach(entry => {
            if (!entry || entry.id == null) return;
            applyBlockValue(blocks, entry, entry.content);
        });

        reorderById(blocks, target.order);
        return { type: 'doc', blocks };
    }

    async function versionState(target) {
        const path = Core.getCurrentPath();
        const who = Identity.getCurrent();
        if (!path || !who || !target) return null;

        const groups = await versionGroups(path);
        const byId = new Map(groups.map(group => [group.id, group]));
        const active = groups.find(group => group.status === 'active');

        // У документа ещё нет активной версии — цель и есть первая версия
        if (!active) {
            const file = JSON.parse((await Core.readRaw(path)).content);
            return applyVersionToFile(target, file);
        }

        const current = active;
        const up = ancestry(current, byId);
        const down = ancestry(target, byId);
        const downIds = new Set(down.map(group => String(group.id)));
        const lca = up.find(group => downIds.has(String(group.id)));

        if (!lca) {
            throw new Error('Версия устарела. Отправьте мерж заново');
        }

        const file = JSON.parse((await Core.readRaw(path)).content);

        if (target.type === 'table') {
            const workbook = deepCopy(file);
            const apply = (group, direction) => {
                (group.cell || []).forEach(entry => {
                    if (!entry) return;
                    const sheet = ((workbook && workbook.sheets) || [])
                        .find(item => item && item.name === entry.sheet);
                    if (!sheet) return;

                    const row = Number(entry.row) - 1;
                    const col = columnIndex(entry.column);
                    if (row < 0 || col < 0) return;

                    if (!Array.isArray(sheet.data)) sheet.data = [];
                    while (sheet.data.length <= row) sheet.data.push([]);
                    const line = sheet.data[row];
                    while (line.length <= col) line.push('');

                    const value = direction === 'reverse' ? entry.before : entry.content;
                    line[col] = value == null ? '' : String(value);
                });
            };

            // Назад от текущей к LCA
            for (const group of up) {
                if (String(group.id) === String(lca.id)) break;
                apply(group, 'reverse');
            }
            // Вперёд от LCA к целевой
            const forward = down.slice(0, down.findIndex(group =>
                String(group.id) === String(lca.id))).reverse();
            forward.forEach(group => apply(group, 'forward'));

            if (Array.isArray(target.sheetOrder) && target.sheetOrder.length) {
                const byName = new Map(((workbook && workbook.sheets) || [])
                    .map(sheet => [sheet.name, sheet]));
                const ordered = target.sheetOrder.map(name => byName.get(name)).filter(Boolean);
                ((workbook && workbook.sheets) || []).forEach(sheet => {
                    if (target.sheetOrder.indexOf(sheet.name) === -1) ordered.push(sheet);
                });
                workbook.sheets = ordered;
            }

            return { type: 'table', workbook };
        }

        const blocks = deepCopy(Array.isArray(file.blocks) ? file.blocks : []);
        DocView.ensureBlockIds(blocks);

        const apply = (group, direction) => {
            (group.block || []).forEach(entry => {
                if (!entry || entry.id == null) return;
                applyBlockValue(blocks, entry,
                    direction === 'reverse' ? entry.before : entry.content);
            });
        };

        for (const group of up) {
            if (String(group.id) === String(lca.id)) break;
            apply(group, 'reverse');
        }

        const forward = down.slice(0, down.findIndex(group =>
            String(group.id) === String(lca.id))).reverse();
        forward.forEach(group => apply(group, 'forward'));

        if (Array.isArray(target.order) && target.order.length) {
            const byIdBlocks = new Map(blocks.map(block => [String(block.id), block]));
            const ordered = target.order.map(id => byIdBlock(byIdBlocks, id)).filter(Boolean);
            blocks.forEach(block => {
                if (target.order.indexOf(String(block.id)) === -1) ordered.push(block);
            });
            blocks.length = 0;
            blocks.push(...ordered);
        }

        return { type: 'doc', blocks };
    }

    function byIdBlock(map, id) {
        return map.get(String(id));
    }

    async function applyVersionToModel(target) {
        const state = await versionState(target);
        if (!state) return false;

        loadingDocument = true;
        try {
            if (state.type === 'table') SheetView.setWorkbook(state.workbook);
            else DocView.replaceBlocks(state.blocks);
        } finally {
            loadingDocument = false;
        }

        resetLogs();
        eventAnchor = snapshotModel();
        if (viewMode === 'document') DocView.markSaved();
        else SheetView.markSaved();
        updateButtons();
        return true;
    }

    /** «Просмотр»: показать версию в памяти, файл не трогаем. */
    async function previewVersion(group) {
        if (currentHasChanges()) {
            setStatus('Сначала сохраните текущие шаги (кнопка «Сохранить»)', 'error');
            return false;
        }
        if (!(await applyVersionToModel(group))) return false;
        setStatus('Просмотр версии: ' + String(group.datetime || ''), 'saved');
        return true;
    }

    /** «Перейти к версии»: применить состояние и сделать версию активной. */
    async function goToVersion(group) {
        if (!ensureEditable()) return;
        if (!(await resolveUnsaved())) return;

        cancelLogsPersist();
        await waitLogsPersist();

        const path = Core.getCurrentPath();
        if (!path) return;

        loadingDocument = true;
        let state = null;
        try {
            state = await versionState(group);
            if (state) {
                if (state.type === 'table') SheetView.setWorkbook(state.workbook);
                else DocView.replaceBlocks(state.blocks);
            }
        } finally {
            loadingDocument = false;
        }

        if (!state) return;

        resetLogs();
        Core.setLogs(emptyEventLog());

        try {
            await Core.save();
            await activateVersion(path, group.id);
            beginDocumentSession();
            await reloadVirtualTree();
            if (mergePanel && !mergePanel.hidden) await refreshMergePanel(mergeTarget);
            closeHistory();
            setStatus('Активна версия: ' + String(group.datetime || ''), 'saved');
        } catch (e) {
            setStatus(e.message, 'error');
        }
    }

    function closeHistory() {
        if (!historyOverlay || historyOverlay.hidden) return;

        historyOverlay.hidden = true;
        historyOpen = false;
        selectedHistoryGroup = null;
        updateCombinedHighlight();
        updateHistoryButton();
    }

    function closeHistoryMenu() {
        if (!historyMenu) return;
        historyMenu.hidden = true;
        if (historyBtn) historyBtn.setAttribute('aria-expanded', 'false');
    }

    function openHistoryMenu() {
        if (!historyMenu || !historyBtn) return;

        const show = historyMenu.querySelector('[data-history="show"]');
        if (show) show.disabled = historyOpen;

        const rect = historyBtn.getBoundingClientRect();
        historyMenu.style.left = Math.round(rect.left) + 'px';
        historyMenu.style.top = Math.round((toolbarEl || rect).getBoundingClientRect().bottom) + 'px';
        historyMenu.hidden = false;
        historyBtn.setAttribute('aria-expanded', 'true');
    }

    if (historyBtn) {
        historyBtn.addEventListener('click', (event) => {
            event.stopPropagation();

            if (!historyMenu) return;
            if (historyMenu.hidden) openHistoryMenu();
            else closeHistoryMenu();
        });
    }

    if (historyMenu) {
        historyMenu.addEventListener('click', (event) => {
            const row = event.target && event.target.closest
                ? event.target.closest('button[data-history]')
                : null;
            if (!row || row.disabled) return;

            closeHistoryMenu();

            if (row.dataset.history === 'show') openHistory();
            else clearHistoryForCurrent();
        });
    }

    document.addEventListener('click', (event) => {
        if (!historyMenu || historyMenu.hidden) return;
        if (historyMenu.contains(event.target)) return;
        if (historyBtn && historyBtn.contains(event.target)) return;
        closeHistoryMenu();
    });

    document.addEventListener('click', (event) => {
        if (!historyOpen || !historyOverlay) return;
        if (historyOverlay.contains(event.target)) return;
        if (historyBtn && historyBtn.contains(event.target)) return;
        closeHistory();
    });

    // ----- logs документа и версии -----

    let editBaseline = null;
    let loadingDocument = false;

    function emptyChangeGroup() {
        return { block: [], cell: [], order: [], sheetOrder: [], structural: false };
    }

    function emptyEventLog() {
        return { events: [], cursor: 0, saveRequested: false };
    }

    function deepCopy(value) {
        return value == null ? value : JSON.parse(JSON.stringify(value));
    }

    /** Снимок модели для события: блоки/книга и порядок. */
    function snapshotModel() {
        if (viewMode === 'document' && DocView.hasDocument()) {
            const doc = DocView.serializeDocument();
            if (doc && Array.isArray(doc.blocks)) DocView.ensureBlockIds(doc.blocks);
            const blocks = deepCopy(doc ? doc.blocks : []);
            return {
                kind: 'doc',
                blocks,
                order: blocks.map(block => block.id)
            };
        }

        const workbook = SheetView.getWorkbook();
        return {
            kind: 'table',
            workbook: deepCopy(workbook),
            sheetOrder: ((workbook && workbook.sheets) || []).map(sheet => sheet.name)
        };
    }

    function currentLogUser() {
        const who = Identity.getCurrent();
        return String((who && (who.displayName || who.name)) || 'guest');
    }

    function cancelLogsPersist() {
        if (logPersistTimer) {
            clearTimeout(logPersistTimer);
            logPersistTimer = 0;
        }
    }

    /** Дождаться уже начатой записи logs, чтобы она не обогнала сохранение. */
    async function waitLogsPersist() {
        if (!logPersistWrite) return;
        try {
            await logPersistWrite;
        } catch (e) { /* конфликт покажет сохранение */ }
        logPersistWrite = null;
    }

    /**
     * Состояние файла на момент открытия: относительно него считаем logs.
     */
    function captureBaseline() {
        if (viewMode === 'document' && DocView.hasDocument()) {
            const doc = DocView.serializeDocument();
            if (doc && Array.isArray(doc.blocks)) DocView.ensureBlockIds(doc.blocks);

            return {
                kind: 'doc',
                path: Core.getCurrentPath() || '',
                blocks: deepCopy(doc ? doc.blocks : [])
            };
        }

        return {
            kind: 'table',
            path: Core.getCurrentPath() || '',
            workbook: deepCopy(SheetView.getWorkbook())
        };
    }

    function beginDocumentSession() {
        cancelLogsPersist();
        editBaseline = captureBaseline();
        resetLogs();
        eventAnchor = snapshotModel();
        loadingDocument = false;
        updateButtons();
    }

    function resetLogs() {
        cancelLogsPersist();
        eventLog = emptyEventLog();
        eventAnchor = null;
        Core.setLogs(eventLog);
    }

    function diffBlockVersions(before, after) {
        const left = new Map((before || []).map(block => [String(block.id), block]));
        const right = new Map((after || []).map(block => [String(block.id), block]));
        const out = [];

        (after || []).forEach((block, index) => {
            const prev = left.get(String(block.id));

            if (!prev) {
                out.push({
                    id: block.id, index: index + 1, type: block.type,
                    content: deepCopy(block), before: null
                });
                return;
            }

            if (JSON.stringify(prev) !== JSON.stringify(block)) {
                out.push({
                    id: block.id, index: index + 1, type: block.type,
                    content: deepCopy(block), before: deepCopy(prev)
                });
            }
        });

        (before || []).forEach((block, index) => {
            if (right.has(String(block.id))) return;
            out.push({
                id: block.id, index: index + 1, type: block.type,
                content: null, before: deepCopy(block)
            });
        });

        return out;
    }

    function columnIndex(letter) {
        let n = 0;
        const text = String(letter || '').toUpperCase();

        for (const ch of text) {
            const code = ch.charCodeAt(0) - 64;
            if (code < 1 || code > 26) return -1;
            n = n * 26 + code;
        }

        return n - 1;
    }

    function diffCellVersions(before, after) {
        const left = new Map(((before && before.sheets) || []).map(sheet => [sheet.name, sheet]));
        const out = [];

        ((after && after.sheets) || []).forEach(sheet => {
            const prev = left.get(sheet.name) || { data: [] };
            const rows = Math.max((prev.data || []).length, (sheet.data || []).length);

            for (let row = 0; row < rows; row += 1) {
                const a = (prev.data || [])[row] || [];
                const b = (sheet.data || [])[row] || [];
                const cols = Math.max(a.length, b.length);

                for (let col = 0; col < cols; col += 1) {
                    const oldValue = a[col] == null ? '' : a[col];
                    const newValue = b[col] == null ? '' : b[col];
                    if (String(oldValue) === String(newValue)) continue;

                    out.push({
                        sheet: sheet.name,
                        column: columnLetter(col),
                        row: row + 1,
                        type: typeof newValue,
                        content: deepCopy(newValue),
                        before: deepCopy(oldValue)
                    });
                }
            }
        });

        return out;
    }

    /** Текущие незафиксированные правки относительно состояния при открытии. */
    function computeCurrentGroup() {
        if (!editBaseline) editBaseline = captureBaseline();

        if (viewMode === 'document' && DocView.hasDocument()) {
            const doc = DocView.serializeDocument();
            if (doc && Array.isArray(doc.blocks)) DocView.ensureBlockIds(doc.blocks);
            const blocks = doc && Array.isArray(doc.blocks) ? doc.blocks : [];

            const order = blocks.map(block => block.id);
            const baseOrder = editBaseline.kind === 'doc'
                ? (editBaseline.blocks || []).map(block => block.id)
                : [];

            return {
                block: diffBlockVersions(editBaseline.kind === 'doc' ? editBaseline.blocks : [], blocks),
                cell: [],
                order,
                sheetOrder: [],
                // Перемещение блоков не меняет content, но меняет порядок
                structural: baseOrder.join('|') !== order.join('|')
            };
        }

        const workbook = SheetView.getWorkbook();
        const sheetOrder = ((workbook && workbook.sheets) || []).map(sheet => sheet.name);
        const baseSheets = editBaseline.kind === 'table' && editBaseline.workbook
            ? editBaseline.workbook.sheets || []
            : [];

        return {
            block: [],
            cell: diffCellVersions(editBaseline.kind === 'table' ? editBaseline.workbook : null, workbook),
            order: [],
            sheetOrder,
            structural: baseSheets.map(sheet => sheet.name).join('|') !== sheetOrder.join('|')
        };
    }

    function groupHasChanges(group) {
        return !!group && (group.block.length > 0 || group.cell.length > 0 ||
            group.structural === true);
    }

    function eventId() {
        return 'e-' + Date.now().toString(36) + '-' +
            Math.random().toString(36).slice(2, 6);
    }

    /** Событие = дельта между двумя снимками модели. */
    function buildEvent(before, after, operation) {
        if (!before || !after || before.kind !== after.kind) return null;

        if (after.kind === 'doc') {
            const block = diffBlockVersions(before.blocks, after.blocks);
            const structural = (before.order || []).join('|') !==
                (after.order || []).join('|');

            if (!block.length && !structural) return null;

            return {
                id: eventId(),
                datetime: new Date().toISOString(),
                user: currentLogUser(),
                operation: operation || 'edit',
                block,
                cell: [],
                order: after.order,
                prevOrder: before.order,
                sheetOrder: [],
                prevSheetOrder: [],
                structural
            };
        }

        const cell = diffCellVersions(before.workbook, after.workbook);
        const structural = (before.sheetOrder || []).join('|') !==
            (after.sheetOrder || []).join('|');

        if (!cell.length && !structural) return null;

        return {
            id: eventId(),
            datetime: new Date().toISOString(),
            user: currentLogUser(),
            operation: operation || 'edit',
            block: [],
            cell,
            order: [],
            prevOrder: [],
            sheetOrder: after.sheetOrder,
            prevSheetOrder: before.sheetOrder,
            structural
        };
    }

    /**
     * Зафиксировать одно действие (команда или Ctrl+Enter) как событие.
     * Сравниваем с состоянием после предыдущего события.
     */
    function flushEvent(operation) {
        if (!virtualTreeMode || loadingDocument) return;

        const after = snapshotModel();

        if (!eventAnchor) {
            eventAnchor = after;
            return;
        }

        const event = buildEvent(eventAnchor, after, operation);

        if (!event) {
            eventAnchor = after;
            return;
        }

        // Новая правка после шага назад отрезает «будущее»
        eventLog.events = eventLog.events.slice(0, eventLog.cursor);
        eventLog.events.push(event);
        eventLog.cursor = eventLog.events.length;
        eventAnchor = after;

        Core.setLogs(eventLog);
        persistEventLog();
        markLoggedBlocks(event);
        updateButtons();
        setStatus('Шаг ' + eventLog.cursor + ' из ' + eventLog.events.length, 'saved');
    }

    function refreshPendingChanges() {
        if (!loadingDocument) updateButtons();
    }

    function addLog() {
        flushEvent('edit');
    }

    /** Запись eventLog в logs документа (debounce). */
    function persistEventLog() {
        if (!virtualTreeMode) return;
        cancelLogsPersist();

        const atPath = Core.getCurrentPath();
        if (!atPath) return;

        const snapshot = deepCopy(eventLog);

        logPersistTimer = setTimeout(() => {
            logPersistTimer = 0;
            if (!atPath || atPath !== Core.getCurrentPath()) return;

            const task = (async () => {
                try {
                    const file = await Core.readRaw(atPath);
                    const json = JSON.parse(file.content);
                    json.logs = snapshot;
                    await Core.writeRaw(atPath, JSON.stringify(json, null, 2) + '\n');
                } catch (e) { /* файл мог быть новым */ }
            })();

            logPersistWrite = task;
            const done = () => { if (logPersistWrite === task) logPersistWrite = null; };
            task.then(done, done);
        }, 300);
    }

    function markLoggedBlocks(event, color) {
        const source = event || eventLog.events[eventLog.cursor - 1];
        ((source && source.block) || []).forEach(entry => {
            const index = Number(entry && entry.index);
            if (!index) return;

            const el = document.querySelector('[data-block="' + (index - 1) + '"]');
            if (!el) return;

            el.classList.add('log-changed');
            if (color) el.style.background = color;
        });
    }

    function normalizeStoredLog(logs) {
        if (!logs || typeof logs !== 'object' || Array.isArray(logs)) return null;

        if (Array.isArray(logs.events)) {
            const events = logs.events.filter(event => event && typeof event === 'object');
            const cursor = Math.max(0, Math.min(events.length,
                Number.isInteger(logs.cursor) ? logs.cursor : events.length));
            return { events, cursor, saveRequested: logs.saveRequested === true };
        }

        // Старый формат: один общий diff — считаем его одним событием
        const group = {
            block: Array.isArray(logs.block) ? logs.block : [],
            cell: Array.isArray(logs.cell) ? logs.cell : [],
            order: Array.isArray(logs.order) ? logs.order : [],
            sheetOrder: Array.isArray(logs.sheetOrder) ? logs.sheetOrder : [],
            structural: logs.structural === true
        };

        if (!groupHasChanges(group)) return null;

        return {
            events: [{
                id: 'legacy',
                datetime: new Date().toISOString(),
                user: currentLogUser(),
                operation: 'legacy',
                block: group.block,
                cell: group.cell,
                order: group.order,
                prevOrder: [],
                sheetOrder: group.sheetOrder,
                prevSheetOrder: [],
                structural: group.structural
            }],
            cursor: 1,
            saveRequested: false
        };
    }

    function applyBlockValue(blocks, entry, value) {
        const id = String(entry.id);
        const at = blocks.findIndex(block => String(block.id) === id);

        if (value == null) {
            if (at !== -1) blocks.splice(at, 1);
            return;
        }

        const block = deepCopy(value);
        if (!block.id) block.id = entry.id;

        if (at !== -1) {
            blocks[at] = block;
        } else {
            const index = Math.max(0, Math.min(blocks.length,
                Number(entry.index || blocks.length) - 1));
            blocks.splice(index, 0, block);
        }
    }

    function reorderById(blocks, order) {
        if (!Array.isArray(order) || !order.length) return blocks;

        const byId = new Map(blocks.map(block => [String(block.id), block]));
        const ordered = order.map(id => byId.get(String(id))).filter(Boolean);
        blocks.forEach(block => {
            if (order.indexOf(String(block.id)) === -1) ordered.push(block);
        });

        blocks.length = 0;
        blocks.push(...ordered);
        return blocks;
    }

    /** Применить событие к модели: forward = content, reverse = before. */
    function applyEventToModel(event, direction) {
        if (!event) return;

        const wasLoading = loadingDocument;
        loadingDocument = true;

        try {
            if (viewMode === 'document' && DocView.hasDocument()) {
                const doc = DocView.serializeDocument();
                const blocks = doc && Array.isArray(doc.blocks) ? deepCopy(doc.blocks) : [];

                (event.block || []).forEach(entry => {
                    if (!entry || entry.id == null) return;
                    applyBlockValue(blocks, entry,
                        direction === 'reverse' ? entry.before : entry.content);
                });

                reorderById(blocks,
                    direction === 'reverse' ? event.prevOrder : event.order);
                DocView.replaceBlocks(blocks);
                return;
            }

            const workbook = deepCopy(SheetView.getWorkbook());

            (event.cell || []).forEach(entry => {
                if (!entry) return;
                const sheet = ((workbook && workbook.sheets) || [])
                    .find(item => item && item.name === entry.sheet);
                if (!sheet) return;

                const row = Number(entry.row) - 1;
                const col = columnIndex(entry.column);
                if (row < 0 || col < 0) return;

                if (!Array.isArray(sheet.data)) sheet.data = [];
                while (sheet.data.length <= row) sheet.data.push([]);
                const line = sheet.data[row];
                while (line.length <= col) line.push('');

                const value = direction === 'reverse' ? entry.before : entry.content;
                line[col] = value == null ? '' : String(value);
            });

            const sheetOrder = direction === 'reverse'
                ? event.prevSheetOrder : event.sheetOrder;
            if (Array.isArray(sheetOrder) && sheetOrder.length) {
                const byName = new Map(((workbook && workbook.sheets) || [])
                    .map(sheet => [sheet.name, sheet]));
                const ordered = sheetOrder.map(name => byName.get(name)).filter(Boolean);
                ((workbook && workbook.sheets) || []).forEach(sheet => {
                    if (sheetOrder.indexOf(sheet.name) === -1) ordered.push(sheet);
                });
                workbook.sheets = ordered;
            }

            SheetView.setWorkbook(workbook);
        } finally {
            loadingDocument = wasLoading;
        }
    }

    function goBack() {
        if (!virtualTreeMode || loadingDocument || eventLog.cursor <= 0) return;

        const event = eventLog.events[eventLog.cursor - 1];
        applyEventToModel(event, 'reverse');
        eventLog.cursor -= 1;
        eventAnchor = snapshotModel();

        Core.setLogs(eventLog);
        persistEventLog();
        updateButtons();
        setStatus('Шаг назад: ' + eventLog.cursor + ' из ' + eventLog.events.length, 'saved');
    }

    function goForward() {
        if (!virtualTreeMode || loadingDocument ||
            eventLog.cursor >= eventLog.events.length) return;

        const event = eventLog.events[eventLog.cursor];
        applyEventToModel(event, 'forward');
        eventLog.cursor += 1;
        eventAnchor = snapshotModel();

        Core.setLogs(eventLog);
        persistEventLog();
        updateButtons();
        setStatus('Шаг вперёд: ' + eventLog.cursor + ' из ' + eventLog.events.length, 'saved');
    }

    function markSaveRequested() {
        if (!Core.getCurrentPath()) return false;

        eventLog.saveRequested = true;
        Core.setLogs(eventLog);
        persistEventLog();
        updateButtons();
        setStatus('Документ будет сохранён при выходе', 'saved');
        return true;
    }

    /** При открытии восстановить события и показать состояние по курсору. */
    async function applyStoredLogs(path) {
        if (!virtualTreeMode || !path) return;

        try {
            const json = JSON.parse((await Core.readRaw(path)).content);
            const stored = normalizeStoredLog(json.logs);
            if (!stored) return;

            if (!stored.events.length) {
                if (stored.saveRequested) {
                    eventLog = stored;
                    Core.setLogs(eventLog);
                }
                return;
            }

            eventLog = stored;
            Core.setLogs(eventLog);

            loadingDocument = true;
            try {
                for (let i = 0; i < eventLog.cursor; i += 1) {
                    applyEventToModel(eventLog.events[i], 'forward');
                }
            } finally {
                loadingDocument = false;
            }

            eventAnchor = snapshotModel();

            if (viewMode === 'document') DocView.markSaved();
            else SheetView.markSaved();

            updateButtons();
            markLoggedBlocks();
            setStatus('Открыт шаг ' + eventLog.cursor + ' из ' +
                eventLog.events.length, 'saved');
        } catch (e) { /* файл без logs */ }
    }

    /**
     * Открыть реальный файл, привязанный к виртуальному узлу.
     * Связь задаётся ключом holder в tree.json.
     * @param {object} node — узел виртуального дерева
     */
    async function openVirtualNode(node) {
        selectedNode = node || null;
        currentDocOwner = String((node && node.owner) || 'shared');
        hideMergePanel();

        if (!node || !node.holder) {
            setStatus('У узла «' + ((node && node.name) || '?') +
                '» не задан holder — открывать нечего', 'error');
            return;
        }

        // Виртуальный узел не даёт права на удаление реального файла:
        // иначе файл исчезнет, а узел с holder останется в tree.json.
        selectedTreePath = null;
        updateButtons();

        try {
            if (!(await resolveUnsaved())) return;

            // Переход в другой документ выходит из режима таблицы-из-блока
            applyBlockNumber = null;
            enteringApplyMode = false;

            loadingDocument = true;
            await Core.openFile(node.holder);
            Draft.clear();

            const canEdit = Roles.canEdit(node, Identity.getCurrent());
            setEditPermission(canEdit);
            if (!canEdit) {
                setStatus(statusEl.textContent + ' · только просмотр', 'saved');
            }

            updateButtons();
            if (isNarrow()) setTreeOpen(false);
            await refreshMergePanel(node);
            updateHistoryButton();

            beginDocumentSession();
            await applyStoredLogs(node.holder);
        } catch (e) {
            loadingDocument = false;
            setStatus(e.message, 'error');
        }
    }

    /**
     * Перечитать tree.json и отрисовать дерево, видимое текущей роли.
     * Ошибки (нет файла, битый JSON) отдаются наверх — их показывает экран входа
     * или статус в шапке.
     */
    async function reloadVirtualTree() {
        const user = Identity.getCurrent();
        const provider = Identity.getProvider();
        if (!user || !provider || typeof provider.loadTree !== 'function') return;

        // Дерево перерисовывается — выделение больше не актуально
        selectedFolderNode = null;
        selectedNode = null;

        const filtered = Roles.filterTree(await provider.loadTree(), user);
        if (!filtered) {
            TreeView.clear();
            setStatus('В tree.json нет узлов, видимых этой роли', 'saved');
            return;
        }

        // Звезда — документ, которым эта роль управляет (adminOf)
        (function markStars(list) {
            (list || []).forEach(node => {
                if (!node) return;
                if (node.file) node.star = Roles.adminOfAllows(user, node);
                markStars(node.children);
            });
        })(filtered.children);

        // Все пометки мержа в видимом дереве — для значков источника
        const iconEntries = [];
        (function collect(list) {
            (list || []).forEach(node => {
                if (Array.isArray(node.pendingMerge)) iconEntries.push(...node.pendingMerge);
                collect(node.children);
            });
        })(filtered.children);

        // Pending/принятые версии из log.json — источники и приёмники мержа
        try {
            const changes = await readLogChanges();
            const latest = new Map();

            changes.forEach(group => {
                if (!group || !group.source || !group.path) return;
                const key = String(group.source) + '|' + String(group.path);
                const prev = latest.get(key);
                if (!prev || String(group.datetime || '') >= String(prev.datetime || '')) {
                    latest.set(key, group);
                }
            });

            latest.forEach(group => {
                iconEntries.push({
                    from: group.source,
                    to: group.path,
                    status: group.status,
                    user: group.user
                });
            });
        } catch (e) { /* log.json мог не читаться */ }

        // Значки ожидающего мерджа и его результата
        (function mark(list) {
            (list || []).forEach(node => {
                node.mergeIcon = mergeIconFor(node, user, iconEntries);
                mark(node.children);
            });
        })(filtered.children);

        TreeView.renderVirtual(filtered.children, openVirtualNode, selectVirtualFolder);
        setStatus('Файлов: ' + Roles.countFiles(filtered), 'saved');
    }

    async function startSession(action) {
        try {
            const user = await action();
            // Отображаемое имя больше не спрашиваем: версии подписываются username
            await finishSession(user);
        } catch (e) {
            showLoginError(e.message);
        }
    }

    /**
     * Вход из формы: в Git-режиме для записи нужен свой PAT,
     * поэтому второй шаг — поле токена.
     */
    async function submitLogin() {
        const value = loginPair ? loginPair.value : '';
        const secret = loginSecret && !loginSecret.hidden ? loginSecret.value : '';

        try {
            const user = await Identity.login(value, secret);
            await finishSession(user);
        } catch (e) {
            if (e && e.tokenRequired) {
                showTokenField(e.username);
                return;
            }
            showLoginError(e.message);
        }
    }

    function showTokenField(name) {
        if (!loginSecret) return;
        loginSecret.hidden = false;
        loginSecret.value = '';
        loginSecret.placeholder = 'токен доступа для «' + name + '» (PAT)';
        loginSecret.focus();
        showLoginError('');
    }

    /** Проверить PAT через API провайдера; возвращает логин владельца. */
    async function verifyGitToken(token) {
        if (!gitDemo) throw new Error('Демо-репозиторий не настроен');

        const value = String(token || '').trim();
        if (!value) throw new Error('Пустой токен');

        let res;
        try {
            if (gitDemo.provider === 'gitlab') {
                if (!/^https?:\/\//i.test(gitDemo.repo)) {
                    throw new Error('Для GitLab укажите полный URL репозитория');
                }
                const base = new URL(gitDemo.repo).origin + '/api/v4';
                res = await fetch(base + '/user', { headers: { 'PRIVATE-TOKEN': value } });
            } else {
                // GitHub Enterprise и локальная заглушка живут под /api/v3
                let userUrl = 'https://api.github.com/user';
                if (/^https?:\/\//i.test(gitDemo.repo)) {
                    const url = new URL(gitDemo.repo);
                    if (!/(^|\.)github\.com$/i.test(url.hostname)) {
                        userUrl = url.origin + '/api/v3/user';
                    }
                }
                res = await fetch(userUrl, { headers: { Authorization: 'token ' + value } });
            }
        } catch (e) {
            throw new Error('Нет связи с сервером Git: ' + e.message);
        }

        if (!res.ok) throw new Error('Токен не принят (' + res.status + ')');
        const data = await res.json();
        return data.login || data.username || '';
    }

    /** В Git-демо переинициализировать репозиторий токеном вошедшего пользователя. */
    async function applySessionToken(user) {
        if (!gitDemo || !user || !user.sessionToken) return;

        try {
            await Core.loadProject({
                projectUrl: gitDemo.repo,
                token: user.sessionToken,
                ref: gitDemo.ref,
                folder: '',
                provider: gitDemo.provider
            });
        } catch (e) {
            setStatus('Репозиторий недоступен: ' + e.message, 'error');
        }
    }

    async function finishSession(user) {
        hideLogin();
        renderUser(user);
        await applySessionToken(user);
        await reloadVirtualTree();
    }

    if (loginForm) {
        loginForm.addEventListener('submit', (event) => {
            event.preventDefault();
            submitLogin();
        });
    }

    if (loginGuest) {
        loginGuest.addEventListener('click', () => {
            startSession(() => Identity.loginAsGuest());
        });
    }

    if (btnUser) {
        btnUser.addEventListener('click', () => {
            if (!userMenu) return;
            const open = userMenu.hidden;
            userMenu.hidden = !open;
            btnUser.setAttribute('aria-expanded', String(open));
        });
    }

    if (btnLogout) {
        btnLogout.addEventListener('click', async () => {
            if (!(await resolveUnsaved())) return;
            resetSession();
            showLogin();
        });
    }

    document.addEventListener('click', (event) => {
        if (!userMenu || userMenu.hidden) return;
        if (userBox && userBox.contains(event.target)) return;
        userMenu.hidden = true;
        if (btnUser) btnUser.setAttribute('aria-expanded', 'false');
    });

    // ----- Меню «Действия» -----

    /**
     * Сдвинуть кнопку так, чтобы её левая грань совпала с правой гранью tree.
     * На телефоне дерево — оверлей, кнопку не двигаем.
     */
    function syncActionsShift() {
        const btn = $('btn-actions');
        if (!btn) return;

        btn.style.marginLeft = '0px';
        if (!appEl || appEl.dataset.tree !== 'open' || isNarrow()) return;

        const treePanel = $('tree-panel');
        if (!treePanel) return;

        const target = treePanel.getBoundingClientRect().right;
        const natural = btn.getBoundingClientRect().left;
        const delta = Math.max(0, Math.round(target - natural));
        if (delta) btn.style.marginLeft = delta + 'px';
    }

    function positionActionsMenu() {
        const menu = $('actions-menu');
        const btn = $('btn-actions');
        if (!menu || menu.hidden || !btn) return;

        const rect = btn.getBoundingClientRect();
        const treePanel = $('tree-panel');
        const treeWidth = treePanel && appEl && appEl.dataset.tree === 'open'
            ? treePanel.getBoundingClientRect().width
            : 260;

        menu.style.left = Math.round(rect.left) + 'px';
        menu.style.top = Math.round((toolbarEl || rect).getBoundingClientRect().bottom) + 'px';
        menu.style.width = Math.max(160, Math.round(treeWidth)) + 'px';
    }

    function closeActionsMenu() {
        if (!actionsMenu) return;
        actionsMenu.hidden = true;
        if (btnActions) btnActions.setAttribute('aria-expanded', 'false');
    }

    function openActionsMenu() {
        if (!actionsMenu || !btnActions) return;

        const who = Identity.getCurrent();
        const guest = !!who && who.role === Roles.GUEST;

        actionsMenu.querySelectorAll('button[data-target]').forEach(item => {
            const target = item.dataset.target;
            const source = $(target);

            // Гостю доступно только скачивание
            if (guest) {
                item.disabled = target !== 'btn-download';
                return;
            }

            // В режиме ролей «Создать»/«Удалить» живут по выделению, а не по кнопке
            if (target === 'btn-create') {
                item.disabled = virtualTreeMode ? !selectedFolderNode : !source || source.disabled;
                return;
            }
            if (target === 'btn-delete') {
                // source.disabled учитывает режим таблицы-из-блока
                item.disabled = !source || source.disabled || (virtualTreeMode
                    ? !selectedNode || !selectedNode.file || !selectedNode.holder
                    : false);
                return;
            }

            item.disabled = !source || source.disabled;
        });

        actionsMenu.querySelectorAll('button[data-action]').forEach(item => {
            if (!who || who.role === Roles.GUEST) {
                item.disabled = true;
                return;
            }

            // Копирование, перемещение и клонирование работают с личным
            // разделом, которого у создателя нет
            if (who.role === Roles.CREATOR) {
                item.disabled = true;
                return;
            }

            // Мерж и клонирование — для пользователя и администратора
            if (item.dataset.action === 'merge' || item.dataset.action === 'clone') {
                item.disabled = who.role !== Roles.USER && who.role !== Roles.ADMIN;
                return;
            }

            item.disabled = false;
        });

        actionsMenu.hidden = false;
        btnActions.setAttribute('aria-expanded', 'true');
        positionActionsMenu();
    }

    function toggleActionsMenu() {
        if (!actionsMenu) return;
        if (actionsMenu.hidden) openActionsMenu();
        else closeActionsMenu();
    }

    if (btnActions) {
        btnActions.addEventListener('click', (event) => {
            event.stopPropagation();
            toggleActionsMenu();
        });
    }

    if (actionsMenu) {
        actionsMenu.addEventListener('click', (event) => {
            const row = event.target && event.target.closest
                ? event.target.closest('button[data-target], button[data-action]')
                : null;
            if (!row || row.disabled) return;

            closeActionsMenu();

            if (row.dataset.action) {
                transferFlow(row.dataset.action);
                return;
            }

            const source = $(row.dataset.target);
            if (source) source.click();
        });
    }

    document.addEventListener('click', (event) => {
        if (!actionsMenu || actionsMenu.hidden) return;
        if (actionsMenu.contains(event.target)) return;
        if (btnActions && btnActions.contains(event.target)) return;
        if (commandInput && commandInput.contains(event.target)) return;
        closeActionsMenu();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeActionsMenu();
    });

    window.addEventListener('resize', () => {
        syncActionsShift();
        positionActionsMenu();
    });

    // ----- Ширина дерева -----
    let treeDrag = null;

    function onTreeMove(event) {
        if (!treeDrag) return;

        const max = Math.max(260, Math.round(window.innerWidth / 4));
        const next = Math.round(treeDrag.startWidth + (event.clientX - treeDrag.startX));
        const width = Math.min(max, Math.max(200, next));

        appEl.style.setProperty('--tree-width', width + 'px');
        syncActionsShift();
        positionActionsMenu();
    }

    function stopTreeDrag() {
        if (!treeDrag) return;
        treeDrag = null;

        document.removeEventListener('pointermove', onTreeMove);
        document.removeEventListener('pointerup', stopTreeDrag);
        document.removeEventListener('pointercancel', stopTreeDrag);
    }

    if (treeResizer && treePanelEl) {
        treeResizer.addEventListener('pointerdown', (event) => {
            if (!appEl || appEl.dataset.tree !== 'open' || isNarrow()) return;

            event.preventDefault();
            const rect = treePanelEl.getBoundingClientRect();
            treeDrag = { startX: event.clientX, startWidth: rect.width };

            // Слушаем документ: курсор может уйти далеко от ручки
            document.addEventListener('pointermove', onTreeMove);
            document.addEventListener('pointerup', stopTreeDrag);
            document.addEventListener('pointercancel', stopTreeDrag);
        });
    }

    // Ячейка в режиме просмотра не редактируется: двойной клик — явная
    // попытка правки, на неё отвечаем ошибкой, а не молчанием.
    const tableContainer = $('table-container');
    if (tableContainer) {
        tableContainer.addEventListener('dblclick', () => {
            if (!currentCanEdit) {
                setStatus('Только просмотр: у роли нет прав на изменения', 'error');
            }
        });
    }

    async function boot() {
        const config = await Config.load();
        const localMode = Mode.isLocal(config, window.location.hostname);

        const savedConnection = readConnection();
        applyConnection(savedConnection);

        // Справочник операторов для автодополнения (Tab)
        Complete.load();

        Core.init({
            status: setStatus,
            mode: localMode ? 'local' : 'gitlab',
            provider: providerEl ? providerEl.value : 'gitlab',
            localUrl: config.local_api,
            onViewMode: setViewMode
        });
        document.body.classList.toggle('local-mode', localMode);

        function saveDraft() {
            Draft.save({
                workbook: SheetView.getWorkbook(),
                dirtyKeys: SheetView.getDirtyKeys(),
                structuralDirty: SheetView.isStructuralDirty(),
                activeIndex: SheetView.getActiveIndex(),
                document: DocView.hasDocument() ? DocView.serializeDocument() : null,
                docDirty: DocView.hasChanges(),
                docBase: DocView.getBaseDir(),
                viewMode,
                core: Core.getState()
            });
        }
        persistDraft = saveDraft;

        SheetView.init($('sheet-tabs'), $('table-container'), (count) => {
            updateButtons();
            if (count > 0) {
                setStatus(`Изменено ячеек: ${count}`, 'saving');
                saveDraft();
                if (!loadingDocument) refreshPendingChanges();
            }
        }, () => {
            updateFileName();
            // Переключили лист — перерисовать цветные слои мержа
            if (mergeSelected.length) updateCombinedHighlight();
        });

        DocView.init(docContainer, (count) => {
            updateButtons();
            if (count > 0) {
                setStatus('Документ изменён', 'saving');
                saveDraft();
                if (!loadingDocument) refreshPendingChanges();
            }
        });

        if (docContainer) {
            docContainer.addEventListener('doc-block-select', (event) => {
                if (splitMode || viewMode !== 'document' || !commandInput) return;
                if (!ensureEditable()) return;

                const detail = event.detail || {};
                const index = Number(detail.index);
                if (!Number.isInteger(index) || index < 0) return;

                selectedBlockNumber = index + 1;
                editingBlockNumber = null;
                commandInput.value = (index + 1) + ' = ' +
                    String(detail.text == null ? '' : detail.text);
                // Выделяем всё: набор текста сразу заменит код команды
                commandInput.setSelectionRange(0, commandInput.value.length);
                autoGrowCommandInput();
                hideCommandError();
                commandInput.focus();
                setStatus('Блок ' + (index + 1) +
                    ': правьте текст, Ctrl+Enter — сохранить', 'saved');
            });

            docContainer.addEventListener('doc-block-code', (event) => {
                if (splitMode || viewMode !== 'document' || !commandInput) return;
                if (!ensureEditable()) return;

                const detail = event.detail || {};
                const index = Number(detail.index);
                if (!Number.isInteger(index) || index < 0) return;

                selectedBlockNumber = index + 1;
                editingBlockNumber = index + 1;
                commandInput.value = String(detail.code == null ? '' : detail.code);
                commandInput.setSelectionRange(0, commandInput.value.length);
                autoGrowCommandInput();
                hideCommandError();
                commandInput.focus();
                setStatus('Код блока ' + (index + 1) +
                    ': правьте, Ctrl+Enter — сохранить, Esc — выйти', 'saved');
            });

            // Клик по пустому месту документа снимает выбор блока
            docContainer.addEventListener('click', (event) => {
                if (splitMode || viewMode !== 'document') return;
                if (selectedBlockNumber == null) return;

                const blockEl = event.target && event.target.closest
                    ? event.target.closest('[data-block]')
                    : null;
                if (blockEl) return;

                selectedBlockNumber = null;
                editingBlockNumber = null;
                clearCommandInput();
                hideCommandError();
                setStatus('', '');
            });
        }

        SheetView.setWorkbook(SheetView.emptyWorkbook());
        setViewMode('sheet');

        // Демо на Pages: репозиторий задан в config.yaml, экран входа — как в local
        const demoRepo = String(config.demo_repo || '').trim();
        const gitDemoMode = !localMode && !!demoRepo;

        // Восстанавливаем сохранённое подключение до черновика:
        // loadProject сбрасывает документ, а черновик должен остаться.
        let connectError = null;
        if (!localMode && !gitDemoMode && savedConnection.projectUrl) {
            try {
                await Core.loadProject({
                    projectUrl: savedConnection.projectUrl,
                    token: savedConnection.token,
                    ref: savedConnection.ref || 'main',
                    folder: savedConnection.folder || '',
                    provider: savedConnection.provider || (providerEl ? providerEl.value : 'gitlab')
                });
            } catch (e) {
                connectError = e;
                if (!savedConnection.token) {
                    // Молчаливое пустое дерево выглядело как «репозиторий перестал подтягиваться»
                    connectError = new Error(e.message +
                        ' Токен не сохранён в этой вкладке — введите PAT и нажмите «Загрузить».');
                }
            }
        }

        let draftRestored = false;
        const draft = Draft.load();
        if (draft) {
            if (draft.document) {
                setViewMode('document');
                DocView.setDocument(draft.document, { base: draft.docBase || '' });
                DocView.setDirty(!!draft.docDirty);
            } else {
                SheetView.setWorkbook(draft.workbook);
                SheetView.setActiveIndex(draft.activeIndex || 0);
                SheetView.setDirtyKeys(draft.dirtyKeys || []);
                SheetView.setStructuralDirty(!!draft.structuralDirty);
                setViewMode('sheet');
            }
            Core.restoreState(Object.assign({}, draft.core, {
                viewMode: draft.document ? 'document' : 'sheet'
            }));
            draftRestored = true;
        }

        updateButtons();

        if (localMode) {
            btnLoad.textContent = 'Обновить дерево';
            if (config.error) {
                setStatus('Не удалось прочитать config.yaml: ' + config.error, 'error');
            }

            // Локальный стенд работает с ролями: дерево строится из tree.json
            // после входа, поэтому до авторизации ничего не загружаем.
            virtualTreeMode = true;
            LocalIdentity.init(config.local_api);
            Identity.setProvider(LocalIdentity);
            VirtualTree.init({
                store: {
                    read: (file) => LocalAPI.readFile(file),
                    save: (file, content, message, commitId) =>
                        LocalAPI.saveFile(file, content, message, commitId, false)
                }
            });
            if (loginHint) {
                loginHint.textContent = await LocalIdentity.testHint();
                loginHint.hidden = !loginHint.textContent;
            }
            showLogin();
        } else if (gitDemoMode) {
            // Демо на Pages: роли и дерево лежат в публичном репозитории,
            // читаем их анонимно, токен нужен только для записи
            gitDemo = {
                repo: demoRepo,
                ref: String(config.demo_branch || 'main') || 'main',
                provider: String(config.demo_provider || 'github')
            };
            virtualTreeMode = true;

            try {
                await Core.loadProject({
                    projectUrl: gitDemo.repo,
                    token: '',
                    ref: gitDemo.ref,
                    folder: '',
                    provider: gitDemo.provider
                });
            } catch (e) {
                setStatus('Репозиторий демо недоступен: ' + e.message +
                    ' (roles.json и tree.json должны лежать в корне репозитория)', 'error');
            }

            GitIdentity.init({
                repo: {
                    readJson: async (file) => {
                        const raw = await Core.readRaw(file);
                        return JSON.parse(raw.content);
                    },
                    verifyToken: verifyGitToken
                }
            });

            Identity.setProvider(GitIdentity);
            VirtualTree.init({
                store: {
                    read: (file) => Core.readRaw(file),
                    save: (file, content) => Core.writeRaw(file, content)
                }
            });

            if (loginHint) {
                loginHint.textContent = await GitIdentity.testHint();
                loginHint.hidden = !loginHint.textContent;
            }
            showLogin();
        }

        if (draftRestored) {
            setStatus('Восстановлен несохранённый черновик', 'saving');
        }
        if (connectError) {
            setStatus('Не удалось подключиться к репозиторию: ' + connectError.message, 'error');
        }
    }

    TreeView.init($('tree'), async (path) => {
        selectedTreePath = path;
        updateButtons();
        try {
            if (!(await resolveUnsaved())) return;
            await Core.openFile(path);
            await applyEditPermissionForPath(path);
            Draft.clear();
            updateButtons();
            if (isNarrow()) setTreeOpen(false);
        } catch (e) {
            setStatus(e.message, 'error');
        }
    });

    btnLoad.addEventListener('click', async () => {
        btnLoad.disabled = true;
        try {
            if (Core.getMode() === 'local') {
                if (Identity.isAuthenticated()) await reloadVirtualTree();
                else await Core.reloadTree();
            } else {
                if (!(await resolveUnsaved())) return;

                const values = {
                    provider: providerEl ? providerEl.value : 'gitlab',
                    projectUrl: $('project-url').value.trim(),
                    token: $('token').value.trim(),
                    ref: $('ref').value.trim() || 'main',
                    folder: $('folder').value.trim()
                };
                await Core.loadProject(values);
                saveConnection(values);
                Draft.clear();
                updateButtons();
            }
        } catch (e) {
            setStatus(e.message, 'error');
        } finally {
            btnLoad.disabled = false;
        }
    });

    if (btnOpen) {
        btnOpen.addEventListener('click', async () => {
            try {
                await openFlow();
            } catch (e) {
                setStatus(e.message, 'error');
            }
        });
    }

    if (btnCreate) {
        btnCreate.addEventListener('click', async () => {
            if (virtualTreeMode) {
                const who = Identity.getCurrent();
                if (!who || who.role === Roles.GUEST) {
                    setStatus(editDeniedMessage(), 'error');
                    return;
                }
            } else if (!ensureEditable()) {
                return;
            }
            try {
                if (virtualTreeMode && !selectedFolderNode) {
                    setStatus('Сначала выберите папку в дереве', 'error');
                    return;
                }

                // Создавать можно только в своём разделе: чужая папка
                // (например, «Общий») не должна становиться местом сохранения
                const target = virtualTreeMode
                    ? await resolveCreateFolder(Identity.getCurrent())
                    : null;
                if (virtualTreeMode && !target) {
                    setStatus('В вашем разделе нет папки — её создаёт создатель при регистрации', 'error');
                    return;
                }

                if (!(await resolveUnsaved())) return;
                const type = await Dialog.createDocument();
                if (!type) return;

                if (type === 'folder') {
                    await createFolderIn(target);
                    return;
                }

                loadingDocument = true;
                Core.createNew(type);
                beginDocumentSession();
                setEditPermission(true);
                if (virtualTreeMode) pendingSaveDir = String(target.holder || '');
                Draft.clear();
                updateButtons();
            } catch (e) {
                setStatus(e.message, 'error');
            }
        });
    }

    if (btnApply) {
        btnApply.addEventListener('click', () => {
            if (!ensureEditable()) return;
            if (applyBlockNumber == null) return;

            const sheet = SheetView.getActiveSheet();
            const source = sheet && Array.isArray(sheet.data) ? sheet.data : [];
            const rows = source.filter(row =>
                Array.isArray(row) &&
                row.some(cell => String(cell == null ? '' : cell).trim() !== ''));

            if (!rows.length) {
                setStatus('Таблица пуста — заполните хотя бы одну ячейку', 'error');
                return;
            }

            const number = applyBlockNumber;
            try {
                DocView.setTableRows(number, rows);
                applyBlockNumber = null;
                selectedBlockNumber = null;
                Core.setViewMode('document');
                // Пересчитать ширину страницы уже в видимом doc-container
                DocView.render();
                setStatus('Таблица вставлена в блок ' + number, 'saved');
                updateButtons();
            } catch (e) {
                setStatus(e.message, 'error');
            }
        });
    }

    if (btnReturn) {
        btnReturn.addEventListener('click', () => {
            if (applyBlockNumber == null) return;

            applyBlockNumber = null;
            selectedBlockNumber = null;
            Core.setViewMode('document');
            DocView.render();
            if (persistDraft) persistDraft();
            setStatus('Возврат к документу; изменения остаются в черновике', 'saved');
            updateButtons();
        });
    }

    if (btnDelete) {
        btnDelete.addEventListener('click', async () => {
            if (virtualTreeMode) {
                await deleteVirtualSelected();
                return;
            }
            if (!ensureEditable()) return;
            const path = selectedTreePath;
            if (!path) return;

            btnDelete.disabled = true;
            try {
                if (!(await Dialog.confirmDelete(path))) return;

                const wasOpen = Core.getCurrentPath() === path;
                await Core.deleteFile(path);
                selectedTreePath = null;
                if (wasOpen) Draft.clear();
                TreeView.render(Core.getTreeItems());
                updateButtons();
            } catch (e) {
                setStatus(e.message, 'error');
            } finally {
                updateButtons();
            }
        });
    }

    btnSave.addEventListener('click', async () => {
        if (!ensureEditable()) return;
        btnSave.disabled = true;
        try {
            // Нет пути — выбираем его и сохраняем сразу.
            // Открытый документ только помечаем: запись произойдёт при выходе.
            if (!Core.getCurrentPath()) await saveFlow();
            else markSaveRequested();
        } catch (e) {
            console.error(e);
            setStatus(e.message, 'error');
        } finally {
            updateButtons();
        }
    });

    btnUpload.addEventListener('click', () => {
        if (!ensureEditable()) return;
        // Открываем диалог файла синхронно — Safari теряет user gesture после await
        fileInput.value = '';
        fileInput.click();
    });

    fileInput.addEventListener('change', async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        try {
            if (!(await resolveUnsaved())) return;
            loadingDocument = true;
            await Core.importFile(file);
            beginDocumentSession();
            updateButtons();
        } catch (e) {
            setStatus(e.message, 'error');
        } finally {
            fileInput.value = '';
        }
    });

    btnDownload.addEventListener('click', async () => {
        btnDownload.disabled = true;
        try {
            // Для markdown-документа пользователь выбирает формат файла
            let format = null;
            if (Core.getDocumentType() === 'markdown') {
                format = await Dialog.downloadFormat();
                if (!format) return;
            }
            await Core.exportCurrent(format);
        } catch (e) {
            setStatus(e.message, 'error');
        } finally {
            updateButtons();
        }
    });

    // Ctrl+Enter в редактируемом блоке/ячейке — граница одного события
    document.addEventListener('keydown', (event) => {
        if (splitMode) return;
        if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
        const target = event.target;
        if (!target || !target.isContentEditable) return;
        event.preventDefault();
        flushEvent('edit');
        setTimeout(() => flushEvent('edit'), 60);
    });

    const tableScrollForCommit = $('table-container');
    if (tableScrollForCommit) {
        tableScrollForCommit.addEventListener('sheet-commit', () => flushEvent('cell'));
    }

    if (btnBack) btnBack.addEventListener('click', goBack);
    if (btnForward) btnForward.addEventListener('click', goForward);

    Complete.attach(commandInput, $('command-hint'));

    if (btnSplitClose) {
        btnSplitClose.addEventListener('click', () => exitSplit());
    }

    // ---------- документ .md: блоки и строка команд ----------

    function autoGrowCommandInput() {
        if (!commandInput || splitMode) return;

        commandInput.style.height = 'auto';
        const needed = commandInput.scrollHeight;
        // В табличном режиме doc-container скрыт (clientHeight = 0) —
        // ограничиваем половиной окна, чтобы строка не росла без предела.
        const max = docContainer && docContainer.clientHeight > 0
            ? Math.floor(docContainer.clientHeight / 2)
            : Math.floor(window.innerHeight / 2);
        const height = Math.min(needed, max);

        commandInput.style.height = height + 'px';
        commandInput.style.overflowY = needed > height ? 'auto' : 'hidden';
    }

    function blockTextMatch(value) {
        const match = /^(\d+)\s*=\s?([\s\S]*)$/.exec(String(value || ''));
        if (!match) return null;

        const index = Number(match[1]);
        const block = DocView.getBlock(index);
        if (!block) return null;

        // Многострочный ввод — только для текста и примечания.
        const type = DocView.blockTypeName(block);
        if (type !== 'text' && type !== 'note') return null;
        return { index, text: match[2] };
    }

    function insertAtCursor(text) {
        if (!commandInput) return;
        const start = commandInput.selectionStart == null
            ? commandInput.value.length : commandInput.selectionStart;
        const end = commandInput.selectionEnd == null ? start : commandInput.selectionEnd;

        commandInput.setRangeText(text, start, end, 'end');
        autoGrowCommandInput();
    }

    function clearCommandInput() {
        if (!commandInput) return;
        commandInput.value = '';
        autoGrowCommandInput();
        commandInput.focus();
    }

    /**
     * Разобрать список индексов блоков: 1, 2, 5 / 1->5 / 1->3, 5.
     * @returns {number[]}
     */
    function parseBlockIndices(body) {
        const text = String(body == null ? '' : body).trim();
        if (!text) throw new Error('Блоки с указанными индексами не найдены');

        const indices = [];
        for (const raw of text.split(',')) {
            const part = raw.trim();
            if (!part) throw new Error('ошибка синтаксиса');

            const range = /^(\d+)\s*->\s*(\d+)$/.exec(part);
            if (range) {
                let from = Number(range[1]);
                let to = Number(range[2]);
                if (from < 1 || to < 1) {
                    throw new Error('Индексы блоков — натуральные числа');
                }
                if (from > to) {
                    const swap = from;
                    from = to;
                    to = swap;
                }
                for (let i = from; i <= to; i++) indices.push(i);
                continue;
            }

            if (/^\d+$/.test(part)) {
                const index = Number(part);
                if (index < 1) throw new Error('Индексы блоков — натуральные числа');
                indices.push(index);
                continue;
            }

            throw new Error('ошибка синтаксиса');
        }

        return indices;
    }

    /** Ctrl+Enter: сохранить содержимое строки в блок по его типу. */
    function commitBlockContent() {
        const match = /^(\d+)\s*=\s?([\s\S]*)$/.exec(commandInput.value);
        if (!match) return false;

        const number = Number(match[1]);
        const value = match[2];
        const block = DocView.getBlock(number);
        if (!block) {
            showCommandError('Блок ' + number + ' не найден');
            return false;
        }

        const type = DocView.blockTypeName(block);

        try {
            if (type === 'cut') {
                const indices = parseBlockIndices(value);
                DocView.assignCutChildren(number, indices);
                setStatus('В cut ' + number + ' вложено блоков: ' + indices.length, 'saved');
            } else if (type === 'table') {
                const table = MarkdownDoc.firstTable(value);
                if (!table) {
                    showCommandError('Для таблицы выберите источник: «' +
                        number + ' = » и пробел');
                    return false;
                }
                DocView.setTableRows(number, table.rows, { rich: table.rich });
                setStatus('Таблица в блоке ' + number + ' обновлена', 'saved');
            } else if (type === 'img') {
                showCommandError('Для изображения выберите файл: «' +
                    number + ' = » и пробел');
                return false;
            } else {
                // Маркер конца cut — только отображение, в текст не сохраняем
                const clean = value.replace(/\n?\{%\s*endcut\s*%\}\s*$/, '');
                const before = String(block.text == null ? '' : block.text);
                const command = commandInput.value;

                DocView.setBlockText(number, clean);

                if (before !== clean) {
                    // before нужен «Откату»: log.json хранит только изменения
                    addLog({ operation: 'change', block: number, content: command, before });
                }

                setStatus('Блок ' + number + ' сохранён', 'saved');
            }

            hideCommandError();
            selectedBlockNumber = null;
            clearCommandInput();
            return true;
        } catch (e) {
            showCommandError(e.message);
            return false;
        }
    }

    function cancelBlockCode() {
        editingBlockNumber = null;
        selectedBlockNumber = null;
        clearCommandInput();
        hideCommandError();
    }

    /** Ctrl+Enter в режиме кода non-text блока: разобрать и применить. */
    function commitBlockCode() {
        const number = editingBlockNumber;
        if (number == null) return false;

        const block = DocView.getBlock(number);
        if (!block) {
            showCommandError('Блок ' + number + ' не найден');
            cancelBlockCode();
            return false;
        }

        const code = commandInput.value
            .replace(/\n?\{%\s*endcut\s*%\}\s*$/, '')
            .trimEnd();

        try {
            if (block.type === 'cut') {
                const match = /^\s*\{%\s*cut\s+"([\s\S]*?)"\s*%\}\s*$/.exec(code);
                if (!match) throw new Error('ожидается {% cut "..." %}');
                const title = match[1]
                    .replace(/^\*\*\{blue\}\(([\s\S]*)\)\*\*$/, '$1')
                    .trim();
                DocView.setBlockHeader(number, title);
            } else if (block.type === 'note') {
                const parsed = MarkdownDoc.parse(code, { type: 'markdown' });
                const note = parsed.blocks.find(item => item.type === 'note');
                if (!note) throw new Error('ожидается {% note ... %}');
                DocView.setNoteSubtype(number, note.kind === 'tip' ? 'tip' : 'info');
                DocView.setBlockHeader(number, note.title || 'Примечание');
                DocView.setBlockText(number, note.text || '');
            } else if (block.type === 'table') {
                const parsed = MarkdownDoc.parse(code, { type: 'markdown' });
                const table = parsed.blocks.find(item => item.type === 'table');
                if (!table) throw new Error('ожидается markdown-таблица');
                DocView.setTableRows(number, table.rows, { rich: table.rich === true });
            } else if (block.type === 'toc') {
                if (!/^\s*\{%\s*toc\s*%\}\s*$/.test(code)) {
                    throw new Error('ожидается {% toc %}');
                }
                DocView.setBlockType(number, 'preview');
            } else if (block.type === 'image') {
                const match = /^!\[([^\]]*)\]\(([^)]+)\)\s*$/.exec(code);
                if (!match) throw new Error('ожидается ![alt](src)');
                DocView.setImageBlock(number, match[2], match[1]);
            } else {
                DocView.setBlockText(number, code);
            }

            editingBlockNumber = null;
            selectedBlockNumber = null;
            clearCommandInput();
            hideCommandError();
            setStatus('Блок ' + number + ' обновлён', 'saved');
            return true;
        } catch (e) {
            showCommandError(e.message);
            return false;
        }
    }

    function createBlock() {
        const number = DocView.addParagraphBlock('');
        selectedBlockNumber = number;
        commandInput.value = number + ' = ';
        commandInput.setSelectionRange(commandInput.value.length, commandInput.value.length);
        autoGrowCommandInput();
        hideCommandError();
        setStatus('Создан блок ' + number +
            '. Введите текст; Enter — абзац, Ctrl+Enter — сохранить.', 'saved');
    }

    /**
     * Разобрать «delete 1, 2, 5» / «delete 1->5» / смесь.
     * @returns {number[]|null} null — это не команда delete
     */
    function parseDeleteList(command) {
        const match = /^delete\s+(.+)$/i.exec(command);
        if (!match) return null;
        return parseBlockIndices(match[1]);
    }

    function deleteBlocksCommand(command) {
        try {
            const indices = parseDeleteList(command);
            const removed = DocView.deleteBlocks(indices);
            hideCommandError();
            setStatus('Удалено блоков: ' + removed, 'saved');
        } catch (e) {
            showCommandError(e.message);
        }
    }

    /** Источник содержимого для блока table/img (модалка/файл). */
    async function openBlockSource(number, type) {
        if (!DocView.getBlock(number)) {
            showCommandError('Блок ' + number + ' не найден');
            clearCommandInput();
            return;
        }

        // «N = » больше не нужно: источник выбирается в модалке/диалоге.
        // При отмене строка остаётся пустой.
        clearCommandInput();

        if (type === 'table') {
            const source = await Dialog.chooseTableSource();
            if (!source) {
                clearCommandInput();
                return;
            }

            if (source === 'create') {
                applyBlockNumber = number;
                enteringApplyMode = true;
                SheetView.setWorkbook(SheetView.emptyWorkbook());
                Core.setViewMode('sheet');
                enteringApplyMode = false;
                setStatus('Таблица для блока ' + number +
                    ': заполните и нажмите «Применить»', 'saved');
                updateButtons();
                return;
            }

            if (source === 'md') {
                let code = '';
                try {
                    code = DocView.blockMarkdown(number);
                } catch (e) {
                    code = '';
                }
                selectedBlockNumber = number;
                editingBlockNumber = null;
                commandInput.value = number + ' = ' + code;
                autoGrowCommandInput();
                commandInput.focus();
                commandInput.setSelectionRange(
                    commandInput.value.length, commandInput.value.length);
                setStatus('Блок ' + number +
                    ': вставьте markdown-таблицу после «=» и нажмите Ctrl+Enter', 'saved');
                return;
            }

            if (source === 'device') {
                pendingTableBlock = number;
                if (tableInput) {
                    tableInput.value = '';
                    tableInput.click();
                }
                return;
            }

            try {
                const items = await ensureTreeItems(true);
                const path = await Dialog.chooseRepoTable(items);
                if (!path) {
                    clearCommandInput();
                    return;
                }

                const table = await Core.readTableSource(path);
                DocView.setTableRows(number, table.rows, { rich: table.rich });
                clearCommandInput();
                hideCommandError();
                setStatus('Таблица вставлена: ' + path, 'saved');
            } catch (e) {
                showCommandError(e.message);
            }
            return;
        }

        pendingImageBlock = number;
        if (imageInput) {
            imageInput.value = '';
            imageInput.click();
        }
    }

    /**
     * Заполнить активный лист разобранной markdown-таблицей.
     * @returns {boolean} — распознана ли таблица
     */
    function applyMarkdownTable(table) {
        if (!table || !Array.isArray(table.rows) || !table.rows.length) return false;

        const replaced = SheetView.hasContent();
        const size = SheetView.replaceRows(table.rows);
        clearCommandInput();
        hideCommandError();
        setStatus('Markdown-таблица: ' + size.rows + ' строк × ' + size.cols +
            ' столбцов — ' + (replaced ? 'данные листа заменены' : 'таблица вставлена'),
            'saved');
        return true;
    }

    /** Markdown-таблица в строке команд табличного режима → ячейки листа. */
    function importMarkdownTable(text) {
        if (splitMode || viewMode !== 'sheet') return false;
        return applyMarkdownTable(MarkdownDoc.firstTable(text));
    }

    if (commandInput) {
        commandInput.addEventListener('input', autoGrowCommandInput);

        // Табличный режим: вставка markdown-таблицы сразу раскладывает ячейки
        commandInput.addEventListener('paste', (e) => {
            if (splitMode || viewMode !== 'sheet') return;
            // Не перехватываем вставку внутрь уже набранной команды
            if (commandInput.value.trim()) return;

            const clipboard = e.clipboardData || window.clipboardData;
            const text = clipboard && clipboard.getData
                ? clipboard.getData('text') : '';
            if (!text) return;

            const table = MarkdownDoc.firstTable(text);
            if (!table) return;

            e.preventDefault();
            applyMarkdownTable(table);
        });

        commandInput.addEventListener('scroll', () => {
            if (splitMode && docContainer) syncSplitScroll(commandInput, docContainer);
        });

        commandInput.addEventListener('keydown', (e) => {
            // Enter/Ctrl+Enter — граница события: команда или правка блока
            if (e.key === 'Enter' && !e.shiftKey) {
                const commit = !!(e.ctrlKey || e.metaKey);
                setTimeout(() => flushEvent(commit ? 'edit' : 'command'),
                    commit ? 0 : 60);
            }

            // Esc снимает выбор блока (и в текстовом, и в режиме кода)
            if (e.key === 'Escape' && !splitMode && selectedBlockNumber != null) {
                e.preventDefault();
                e.stopPropagation();
                selectedBlockNumber = null;
                editingBlockNumber = null;
                clearCommandInput();
                hideCommandError();
                return;
            }

            // Правка блоков идёт через Ctrl+Enter — в режиме просмотра она
            // запрещена до любых ветвлений, иначе гость накопит изменения.
            if (!currentCanEdit && (e.ctrlKey || e.metaKey) && commandInput.value.trim()) {
                e.preventDefault();
                showCommandError(editDeniedMessage());
                return;
            }

            // Режим кода non-text блока: Enter — новая строка, Ctrl+Enter — сохранить
            if (editingBlockNumber != null && !splitMode) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    cancelBlockCode();
                    return;
                }

                if (e.key === 'Enter') {
                    if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        commitBlockCode();
                        return;
                    }

                    // Если вместо кода ввели команду — выходим из режима
                    // кода и обрабатываем её как обычную команду
                    const current = commandInput.value.trim();
                    const isCommand =
                        /^(block|find|move|type|subtype|delete|split|help|add)\b/i.test(current);
                    if (!isCommand) {
                        e.preventDefault();
                        insertAtCursor('\n');
                        return;
                    }

                    editingBlockNumber = null;
                    selectedBlockNumber = null;
                } else {
                    return;
                }
            }

            // Пробел сразу после «N = » у table/img открывает выбор источника
            if (e.key === ' ' && !splitMode && viewMode === 'document') {
                const match = /^(\d+)\s*=\s*$/.exec(commandInput.value);
                if (match) {
                    const block = DocView.getBlock(Number(match[1]));
                    const type = DocView.blockTypeName(block);
                    if (type === 'table' || type === 'img') {
                        e.preventDefault();
                        openBlockSource(Number(match[1]), type);
                        return;
                    }
                }
            }

            if (e.key !== 'Enter') return;

            if (splitMode) {
                // Код .md в split только для чтения
                e.preventDefault();
                return;
            }

            const value = commandInput.value;

            if (e.ctrlKey || e.metaKey) {
                if (viewMode === 'document' && /^\d+\s*=/.test(value)) {
                    e.preventDefault();
                    commitBlockContent();
                    return;
                }
                // Пустой ввод — не попытка правки: просто убираем старую ошибку
                if (!value.trim()) hideCommandError();
                return;
            }

            // Shift+Enter — перенос строки внутри блока
            if (e.shiftKey) return;

            // Enter внутри текста блока — пустая строка (новый абзац)
            if (viewMode === 'document' && blockTextMatch(value)) {
                e.preventDefault();
                insertAtCursor('\n\n');
                return;
            }

            // cut/table/img: Enter применяет содержимое
            // (cut — список блоков; table/img — сообщение о выборе источника)
            if (viewMode === 'document') {
                const direct = /^(\d+)\s*=\s?/.exec(value);
                if (direct) {
                    const block = DocView.getBlock(Number(direct[1]));
                    const type = block && DocView.blockTypeName(block);
                    if (type === 'cut' || type === 'table' || type === 'img') {
                        e.preventDefault();
                        commitBlockContent();
                        return;
                    }
                }
            }

            e.preventDefault();
            const line = value;
            commandInput.value = '';
            autoGrowCommandInput();

            if (!line.trim()) {
                hideCommandError();
                return;
            }

            const command = line.trim();

            if (/^help\s*$/i.test(command)) {
                showHelp();
                return;
            }

            if (/^split\s*$/i.test(command)) {
                if (viewMode === 'document') enterSplit();
                else showCommandError('Команда split доступна в открытом документе .md');
                return;
            }

            // help и split только смотрят — всё остальное меняет данные
            if (!currentCanEdit) {
                showCommandError(editDeniedMessage());
                return;
            }

            if (/^block\s*$/i.test(command)) {
                if (viewMode === 'document') createBlock();
                else showCommandError('Команда block доступна в открытом документе .md');
                return;
            }

            if (/^delete\s*$/i.test(command)) {
                showCommandError('ошибка синтаксиса');
                return;
            }

            // Удаление блоков документа: delete 1, delete 1->5, delete 2, 4.
            // «delete column C» / «delete row 2» — табличные команды, их не трогаем.
            if (/^delete\s*\d/i.test(command)) {
                // Между delete и индексом обязателен минимум один пробел
                if (!/^delete\s+/i.test(command)) {
                    showCommandError('ошибка синтаксиса');
                    return;
                }
                if (viewMode === 'document') deleteBlocksCommand(command);
                else showCommandError('Команда delete доступна в открытом документе .md');
                return;
            }

            if (viewMode === 'document') {
                const typeMatch = /^type\s+(\d+)\s*=\s*(\S+)$/i.exec(command);
                if (typeMatch) {
                    try {
                        DocView.setBlockType(Number(typeMatch[1]), typeMatch[2]);
                        hideCommandError();
                        setStatus('Блок ' + typeMatch[1] + ': тип ' + typeMatch[2], 'saved');
                    } catch (e) {
                        showCommandError(e.message);
                    }
                    return;
                }

                const subtypeMatch = /^subtype\s+(\d+)\s*=\s*(\S+)$/i.exec(command);
                if (subtypeMatch) {
                    try {
                        DocView.setNoteSubtype(Number(subtypeMatch[1]), subtypeMatch[2]);
                        hideCommandError();
                        setStatus('Блок ' + subtypeMatch[1] + ': подтип ' +
                            subtypeMatch[2], 'saved');
                    } catch (e) {
                        showCommandError(e.message);
                    }
                    return;
                }

                if (/^find/i.test(command)) {
                    const findMatch = /^find\s+(\d+)$/i.exec(command);
                    if (!findMatch) {
                        showCommandError('ошибка синтаксиса');
                        return;
                    }
                    try {
                        const found = DocView.scrollToBlock(Number(findMatch[1]));
                        hideCommandError();
                        setStatus(found
                            ? 'Прокручено к блоку ' + findMatch[1]
                            : 'Блок ' + findMatch[1] + ' не отрисован',
                        found ? 'saved' : 'error');
                    } catch (e) {
                        showCommandError(e.message);
                    }
                    return;
                }

                if (/^move/i.test(command)) {
                    const toMatch = /^move\s+(\d+)\s+to\s+(start|end)$/i.exec(command);
                    const betweenMatch =
                        /^move\s+(\d+)\s+between\s+(\d+)\s+and\s+(\d+)$/i.exec(command);

                    try {
                        let movedTo = null;
                        if (toMatch) {
                            movedTo = DocView.moveBlock(Number(toMatch[1]), {
                                kind: toMatch[2].toLowerCase()
                            });
                        } else if (betweenMatch) {
                            movedTo = DocView.moveBlock(Number(betweenMatch[1]), {
                                kind: 'between',
                                after: Number(betweenMatch[2]),
                                before: Number(betweenMatch[3])
                            });
                        }

                        if (movedTo == null) {
                            showCommandError('ошибка синтаксиса');
                            return;
                        }

                        hideCommandError();
                        addLog({
                            operation: 'move',
                            block: Number((toMatch || betweenMatch)[1]),
                            to: movedTo,
                            content: command
                        });
                        setStatus('Блок ' + (toMatch || betweenMatch)[1] +
                            ' перемещён на позицию ' + movedTo, 'saved');
                    } catch (e) {
                        showCommandError(e.message);
                    }
                    return;
                }

                const assign = /^(\d+)\s*=/.exec(command);
                if (assign) {
                    showCommandError(DocView.getBlock(Number(assign[1]))
                        ? 'Содержимое не применено: неверный тип блока'
                        : 'Блок ' + assign[1] + ' не найден');
                    return;
                }
            }

            // Табличный режим: markdown-таблица, введённая или вставленная вручную
            if (viewMode === 'sheet' && line.indexOf('|') !== -1 &&
                importMarkdownTable(line)) {
                return;
            }

            hideHelp();

            try {
                const result = Commands.execute(line);
                hideCommandError();
                if (result && typeof result.then === 'function') {
                    result
                        .then(() => flushEvent('command'))
                        .catch(err => showCommandError(err.message || 'ошибка синтаксиса'));
                }
            } catch (err) {
                showCommandError(err.message || 'ошибка синтаксиса');
            }
        });
    }

    if (tableInput) {
        tableInput.addEventListener('change', async () => {
            const file = tableInput.files && tableInput.files[0];
            tableInput.value = '';
            const number = pendingTableBlock;
            pendingTableBlock = null;
            if (!file || number == null) return;

            try {
                let rows;
                let rich = false;
                if (/\.(md|markdown)$/i.test(file.name)) {
                    const table = MarkdownDoc.firstTable(await Converter.readText(file));
                    if (!table) throw new Error('в файле нет markdown-таблицы');
                    rows = table.rows;
                    rich = table.rich;
                } else if (/\.csv$/i.test(file.name)) {
                    rows = await Converter.csvToRows(file);
                } else {
                    const workbook = Converter.parse(
                        await Converter.xlsxToJson(await Converter.readFile(file)));
                    rows = DocView.rowsFromJson(workbook);
                }

                DocView.setTableRows(number, rows, { rich });
                clearCommandInput();
                hideCommandError();
                setStatus('Таблица вставлена: ' + file.name, 'saved');
            } catch (e) {
                showCommandError('Не удалось прочитать таблицу: ' + (e.message || e));
            }
        });
    }

    if (imageInput) {
        imageInput.addEventListener('change', async () => {
            const file = imageInput.files && imageInput.files[0];
            imageInput.value = '';
            const number = pendingImageBlock;
            pendingImageBlock = null;
            if (!file || number == null) return;

            if (ImageTools.isTooLarge(file)) {
                showCommandError('Изображение больше 2 МБ: base64 слишком раздует документ');
                return;
            }

            try {
                const dataUrl = await ImageTools.fileToDataUrl(file);
                DocView.setImageBlock(number, dataUrl, file.name);
                clearCommandInput();
                hideCommandError();
                setStatus('Изображение вставлено: ' + file.name, 'saved');
            } catch (e) {
                showCommandError('Не удалось прочитать изображение: ' + (e.message || e));
            }
        });
    }

    if (docContainer) {
        docContainer.addEventListener('scroll', () => {
            if (splitMode && commandInput) syncSplitScroll(docContainer, commandInput);
        });
    }

    function updateProviderHint() {
        if (!providerEl) return;
        const url = $('project-url');
        if (!url) return;
        url.placeholder = providerEl.value === 'github'
            ? 'owner/repo или https://github.com/owner/repo'
            : 'https://gitlab.example.com/group/project';
    }

    if (providerEl) providerEl.addEventListener('change', updateProviderHint);
    updateProviderHint();

    window.addEventListener('beforeunload', (e) => {
        if (currentHasChanges()) {
            e.preventDefault();
            e.returnValue = '';
        }
    });

    boot();
})();
