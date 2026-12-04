/**
 * Dialog — модальные окна: выбор JSON, сохранение как, несохранённые изменения
 */
const Dialog = (() => {

    function normalizePath(value) {
        let path = String(value || '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
        path = path.replace(/^\/+/, '');
        if (!path) return '';

        // Запрещаем выход за пределы папки проекта
        const parts = path.split('/');
        if (parts.some(p => !p || p === '.' || p === '..')) return '';

        if (!/\.json$/i.test(path)) path += '.json';
        return path;
    }

    function foldersFrom(items) {
        const folders = new Set(['']);
        for (const item of items || []) {
            if (item.type !== 'tree') continue;
            folders.add(item.path);
        }
        return Array.from(folders).sort();
    }

    function buildModal(title, bodyNodes, actions) {
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';

        const modal = document.createElement('div');
        modal.className = 'modal';

        const heading = document.createElement('h2');
        heading.className = 'modal-title';
        heading.textContent = title;
        modal.appendChild(heading);

        const body = document.createElement('div');
        body.className = 'modal-body';
        bodyNodes.forEach(n => body.appendChild(n));
        modal.appendChild(body);

        const footer = document.createElement('div');
        footer.className = 'modal-actions';
        modal.appendChild(footer);

        overlay.appendChild(modal);
        document.body.appendChild(overlay);

        let closed = false;
        function close(result) {
            if (closed) return;
            closed = true;
            document.removeEventListener('keydown', onKey);
            overlay.remove();
            resolve(result);
        }

        let resolve;
        const promise = new Promise(r => { resolve = r; });

        function onKey(e) {
            if (e.key === 'Escape') close(null);
        }
        document.addEventListener('keydown', onKey);

        actions.forEach(action => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.textContent = action.label;
            btn.className = 'btn' + (action.kind ? ' btn-' + action.kind : '');
            if (action.disabled) btn.disabled = true;
            btn.addEventListener('click', () => {
                const result = action.onClick ? action.onClick(close) : null;
                if (result !== false) close(result !== undefined ? result : null);
            });
            footer.appendChild(btn);
            action.element = btn;
        });

        return { overlay, modal, body, footer, close, promise, actions };
    }

    /**
     * Выбор JSON-файла из дерева
     * @param {Array} items — элементы API
     * @returns {Promise<string|null>} — путь выбранного файла
     */
    async function openJson(items) {
        let selected = null;

        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Выберите JSON- или markdown-файл и нажмите «Открыть».';

        const treeEl = document.createElement('div');
        treeEl.className = 'modal-tree';

        const ui = buildModal('Открыть файл', [hint, treeEl], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            {
                label: 'Открыть', kind: 'primary', disabled: true,
                onClick: () => selected
            }
        ]);

        const tree = TreeView.create(treeEl, (path) => {
            selected = path;
            ui.actions[1].element.disabled = false;
        });
        tree.render(items);

        return ui.promise;
    }

    function pathField(defaultPath, folders) {
        const wrap = document.createElement('label');
        wrap.className = 'modal-field';

        const caption = document.createElement('span');
        caption.textContent = 'Путь в репозитории';
        wrap.appendChild(caption);

        const input = document.createElement('input');
        input.type = 'text';
        input.value = defaultPath || '';
        input.placeholder = 'например: отчёты/продажи.json';
        input.className = 'modal-input';
        wrap.appendChild(input);

        if (folders && folders.length) {
            const datalist = document.createElement('datalist');
            datalist.id = 'folder-list-' + Math.random().toString(36).slice(2);
            folders.filter(Boolean).forEach(f => {
                const opt = document.createElement('option');
                opt.value = f + '/';
                datalist.appendChild(opt);
            });
            input.setAttribute('list', datalist.id);
            wrap.appendChild(datalist);
        }

        const error = document.createElement('div');
        error.className = 'modal-error';
        wrap.appendChild(error);

        return { wrap, input, error };
    }

    /**
     * Сохранить как — путь в репозитории
     * @returns {Promise<string|null>}
     */
    async function saveAs(defaultPath, folders) {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Укажите имя файла и, при необходимости, вложенную папку.';

        const field = pathField(defaultPath, folders);

        const ui = buildModal('Сохранить таблицу', [hint, field.wrap], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            {
                label: 'Сохранить', kind: 'primary',
                onClick: () => {
                    const path = normalizePath(field.input.value);
                    if (!path) {
                        field.error.textContent = 'Укажите имя файла';
                        return false;
                    }
                    return path;
                }
            }
        ]);

        field.input.focus();
        field.input.select();

        return ui.promise;
    }

    /**
     * Несохранённые изменения: сохранить / удалить / отмена
     * @returns {Promise<{action: 'save'|'discard'|'cancel', path?: string}>}
     */
    async function unsavedChanges(defaultPath, folders, message, onDecision) {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = message ||
            'В таблице есть несохранённые изменения. Сохраните их в папку json или удалите.';

        const field = pathField(defaultPath, folders);

        const decided = (result) => {
            // Синхронный вызов внутри клика сохраняет user activation
            // (нужно для открытия выбора файла сразу после диалога).
            if (onDecision) onDecision(result);
            return result;
        };

        const ui = buildModal('Несохранённые изменения', [hint, field.wrap], [
            {
                label: 'Отмена', kind: 'secondary',
                onClick: () => decided({ action: 'cancel' })
            },
            {
                label: 'Удалить', kind: 'danger',
                onClick: () => decided({ action: 'discard' })
            },
            {
                label: 'Сохранить', kind: 'primary',
                onClick: () => {
                    const path = normalizePath(field.input.value);
                    if (!path) {
                        field.error.textContent = 'Укажите имя файла';
                        return false;
                    }
                    return decided({ action: 'save', path });
                }
            }
        ]);

        field.input.focus();
        field.input.select();

        return ui.promise;
    }

    /**
     * Подтверждение полной замены общего документа версией пользователя,
     * когда состав блоков различается и поэлементный мерж невозможен.
     * @returns {Promise<boolean>}
     */
    async function confirmMergeReplace(fromName, toName) {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Состав блоков у «' + fromName + '» и «' + toName +
            '» различается. Заменить общий документ версией пользователя?';

        const ui = buildModal('Мерж документов', [hint], [
            { label: 'Отмена', kind: 'secondary', onClick: () => false },
            { label: 'Заменить', kind: 'danger', onClick: () => true }
        ]);

        return !!(await ui.promise);
    }

    /**
     * Конфликт имён при клонировании.
     * @returns {Promise<'rename'|'replace'|'cancel'|null>}
     */
    async function conflictClone(name) {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = '«' + name + '» уже есть в вашем репозитории. Что сделать?';

        const ui = buildModal('Конфликт имён', [hint], [
            { label: 'Отмена', kind: 'secondary', onClick: () => 'cancel' },
            { label: 'Переименовать', kind: 'primary', onClick: () => 'rename' },
            { label: 'Заменить', kind: 'danger', onClick: () => 'replace' }
        ]);

        return ui.promise;
    }

    /**
     * Предупреждение: имена связанных документов различаются.
     * @param {string} fromName
     * @param {string} toName
     * @returns {Promise<boolean>}
     */
    async function confirmMergeMismatch(fromName, toName) {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Имена различаются: «' + fromName + '» → «' + toName +
            '». Связать эти документы?';

        const ui = buildModal('Мерж документов', [hint], [
            { label: 'Отмена', kind: 'secondary', onClick: () => false },
            { label: 'Связать', kind: 'primary', onClick: () => true }
        ]);

        return !!(await ui.promise);
    }

    /**
     * Подтверждение перезаписи существующего файла
     * @returns {Promise<boolean>}
     */
    async function confirmOverwrite(path) {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = `Файл ${path} уже существует. Перезаписать его?`;

        const ui = buildModal('Перезапись файла', [hint], [
            { label: 'Отмена', kind: 'secondary', onClick: () => false },
            { label: 'Перезаписать', kind: 'danger', onClick: () => true }
        ]);

        return !!(await ui.promise);
    }

    /**
     * Выбор типа нового элемента: папка, таблица или документ .md.
     * @returns {Promise<'table'|'document'|'folder'|null>}
     */
    async function createDocument() {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Выберите тип создаваемого документа.';

        const ui = buildModal('Создать документ', [hint], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            { label: 'Папка', kind: 'primary', onClick: () => 'folder' },
            { label: 'Таблица', kind: 'primary', onClick: () => 'table' },
            { label: 'Документ', kind: 'primary', onClick: () => 'document' }
        ]);

        return ui.promise;
    }

    /**
     * Запросить имя — например, для папки виртуального дерева.
     * @param {{title?: string, caption?: string, placeholder?: string, submit?: string}} options
     * @returns {Promise<string|null>}
     */
    async function promptName(options) {
        const opts = options || {};

        const wrap = document.createElement('label');
        wrap.className = 'modal-field';

        const caption = document.createElement('span');
        caption.textContent = opts.caption || 'Имя';
        wrap.appendChild(caption);

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'modal-input';
        input.placeholder = opts.placeholder || '';
        wrap.appendChild(input);

        const error = document.createElement('div');
        error.className = 'modal-error';
        wrap.appendChild(error);

        const ui = buildModal(opts.title || 'Имя', [wrap], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            {
                label: opts.submit || 'Создать', kind: 'primary',
                onClick: () => {
                    const value = input.value.trim();
                    if (!value) {
                        error.textContent = 'Введите имя';
                        return false;
                    }
                    return value;
                }
            }
        ]);

        input.focus();
        return ui.promise;
    }

    /**
     * Подтверждение действия.
     * @param {{title?: string, text?: string, submit?: string}} options
     * @returns {Promise<boolean|null>}
     */
    async function confirmAction(options) {
        const opts = options || {};

        const text = document.createElement('p');
        text.className = 'modal-hint';
        text.textContent = opts.text || '';

        const ui = buildModal(opts.title || 'Подтвердите действие', [text], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            { label: opts.submit || 'Продолжить', kind: 'primary', onClick: () => true }
        ]);

        return ui.promise;
    }

    /**
     * Выбор документов чекбоксами (для администрирования).
     * Возвращает пути (holder) отмеченных файлов и папок.
     * @param {object[]} sections — уже отфильтрованные разделы дерева
     * @returns {Promise<string[]|null>}
     */
    async function pickDocuments(sections) {
        const list = document.createElement('div');
        list.className = 'modal-tree admin-browse';

        function row(node, depth) {
            if (!node) return;

            const wrap = document.createElement('div');
            wrap.className = 'admin-row';
            wrap.style.paddingLeft = (depth * 14) + 'px';

            const label = document.createElement('label');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.value = String(node.holder || '');
            if (!box.value) box.disabled = true;

            const text = document.createElement('span');
            text.textContent = node.name;

            label.appendChild(box);
            label.appendChild(text);
            wrap.appendChild(label);
            list.appendChild(wrap);

            (node.children || []).forEach(child => row(child, depth + 1));
        }

        (sections || []).forEach(section => row(section, 0));

        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Отметьте документы или папки, которыми управляет администратор.';

        const ui = buildModal('Обзор общего репозитория', [hint, list], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            {
                label: 'Готово', kind: 'primary',
                onClick: () => Array.from(list.querySelectorAll('input[type="checkbox"]:checked'))
                    .map(box => box.value)
                    .filter(Boolean)
            }
        ]);

        return ui.promise;
    }

    /**
     * Ввод токена (поле скрытого ввода).
     * @param {{title?: string, caption?: string, placeholder?: string, submit?: string}} options
     * @returns {Promise<string|null>}
     */
    async function promptToken(options) {
        const opts = options || {};

        const wrap = document.createElement('label');
        wrap.className = 'modal-field';

        const caption = document.createElement('span');
        caption.textContent = opts.caption || 'Новый токен';
        wrap.appendChild(caption);

        const input = document.createElement('input');
        input.type = 'password';
        input.className = 'modal-input';
        input.placeholder = opts.placeholder || '';
        wrap.appendChild(input);

        const error = document.createElement('div');
        error.className = 'modal-error';
        wrap.appendChild(error);

        const ui = buildModal(opts.title || 'Обновить токен', [wrap], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            {
                label: opts.submit || 'Обновить', kind: 'primary',
                onClick: () => {
                    const value = input.value.trim();
                    if (!value) {
                        error.textContent = 'Введите токен';
                        return false;
                    }
                    return value;
                }
            }
        ]);

        input.focus();
        return ui.promise;
    }

    /**
     * Отрисовать узлы дерева в панели выбора.
     * Порядок: папка со всем содержимым, затем файлы этого уровня.
     * @param {HTMLElement} container
     * @param {Array<object>} nodes — узлы дерева (с vpath)
     * @param {{allowFiles?: boolean, onPick?: function(object)}} options
     * @param {HTMLElement} [rootEl] — панель для снятия выделения
     * @param {number} [depth]
     */
    function renderNodeTree(container, nodes, options, rootEl, depth) {
        const opts = options || {};
        const root = rootEl || container;
        const level = depth || 0;
        const list = Array.isArray(nodes) ? nodes : [];

        const ordered = list.filter(node => node && !node.file)
            .concat(list.filter(node => node && node.file));

        for (const node of ordered) {
            if (node.file && opts.allowFiles === false) continue;

            // Режим «только файлы»: папки не показываем, но внутрь заходим
            if (!node.file && opts.onlyFiles) {
                renderNodeTree(container, node.children, opts, root, level);
                continue;
            }

            const vpath = Array.isArray(node.vpath)
                ? node.vpath.slice(1)
                : [String(node.name || '')];

            const row = document.createElement('div');
            row.className = 'picker-row ' + (node.file ? 'file' : 'folder');
            row.style.paddingLeft = (level * 14 + 8) + 'px';
            row.dataset.path = vpath.join('/');

            const label = document.createElement('span');
            label.className = 'picker-label';
            label.textContent = node.name;
            row.appendChild(label);

            if (!node.file) {
                const arrow = document.createElement('span');
                arrow.className = 'picker-arrow';
                arrow.textContent = '▾';
                row.insertBefore(arrow, label);

                const kids = document.createElement('div');
                kids.className = 'picker-children';
                renderNodeTree(kids, node.children, opts, root, level + 1);

                arrow.addEventListener('click', (event) => {
                    event.stopPropagation();
                    kids.hidden = !kids.hidden;
                    arrow.textContent = kids.hidden ? '▸' : '▾';
                });

                container.appendChild(row);
                container.appendChild(kids);
            } else {
                container.appendChild(row);
            }

            row.addEventListener('click', () => {
                root.querySelectorAll('.picker-row.selected').forEach(el =>
                    el.classList.remove('selected'));
                row.classList.add('selected');
                if (opts.onPick) opts.onPick(node);
            });
        }
    }

    /**
     * Окно выбора источника и назначения.
     * @param {{mode: 'copy'|'move'|'merge'|'clone', fromNodes: Array, toNodes: Array}} options
     * @returns {Promise<{source: object, target: object}|null>}
     */
    async function transfer(options) {
        const opts = options || {};
        const fromNodes = Array.isArray(opts.fromNodes) ? opts.fromNodes : [];
        const toNodes = Array.isArray(opts.toNodes) ? opts.toNodes : [];

        if (!fromNodes.length || !toNodes.length) return null;

        const labels = {
            copy: 'Копировать',
            move: 'Переместить',
            merge: 'Смержить',
            clone: 'Клонировать'
        };
        const submit = labels[opts.mode] || 'Копировать';
        const toFiles = opts.mode === 'merge';

        function pane(title) {
            const wrap = document.createElement('div');
            wrap.className = 'picker-pane';

            const caption = document.createElement('div');
            caption.className = 'picker-title';
            caption.textContent = title;

            const tree = document.createElement('div');
            tree.className = 'picker-tree';

            wrap.appendChild(caption);
            wrap.appendChild(tree);
            return { wrap, tree };
        }

        const left = pane('Откуда');
        left.wrap.dataset.pane = 'from';

        const right = pane('Куда');
        right.wrap.dataset.pane = 'to';

        const panes = document.createElement('div');
        panes.className = 'picker';
        panes.appendChild(left.wrap);
        panes.appendChild(right.wrap);

        const error = document.createElement('div');
        error.className = 'modal-error';

        let source = null;
        let target = null;

        renderNodeTree(left.tree, fromNodes, {
            allowFiles: true,
            onPick: (node) => { source = node; }
        });
        renderNodeTree(right.tree, toNodes, {
            // В мерже можно выбрать и папку «Общий», и конкретный файл
            allowFiles: opts.mode === 'merge',
            onlyFiles: false,
            onPick: (node) => { target = node; }
        });

        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = opts.mode === 'merge'
            ? 'Выберите свой файл и общий файл, в который его смержить.'
            : opts.mode === 'clone'
                ? 'Выберите, что клонировать из общего репозитория, и свою папку.'
                : opts.mode === 'move'
                    ? 'Выберите, что переместить, и папку назначения.'
                    : 'Выберите, что скопировать, и папку назначения.';

        const ui = buildModal(submit, [hint, panes, error], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            {
                label: submit, kind: 'primary',
                onClick: () => {
                    if (!source) {
                        error.textContent = 'Выберите источник';
                        return false;
                    }
                    if (!target) {
                        error.textContent = 'Выберите папку назначения';
                        return false;
                    }
                    return { source, target };
                }
            }
        ]);

        return ui.promise;
    }

    /**
     * Источник таблицы для блока: устройство или репозиторий.
     * @returns {Promise<'device'|'repo'|null>}
     */
    async function chooseTableSource() {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Выберите источник для указываемой таблицы';

        const ui = buildModal('Источник таблицы', [hint], [
            { label: 'Создать', kind: 'primary', onClick: () => 'create' },
            { label: 'Вставить md код', kind: 'primary', onClick: () => 'md' },
            { label: 'На устройстве', kind: 'primary', onClick: () => 'device' },
            { label: 'Репозиторий', kind: 'primary', onClick: () => 'repo' },
            { label: 'Отмена', kind: 'secondary', onClick: () => null }
        ]);

        return ui.promise;
    }

    /**
     * Выбрать JSON-таблицу из дерева репозитория.
     * @param {Array} items — элементы API
     * @returns {Promise<string|null>}
     */
    async function chooseRepoTable(items) {
        let selected = null;

        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Выберите таблицу из репозитория: JSON или markdown (.md).';

        const treeEl = document.createElement('div');
        treeEl.className = 'modal-tree';

        const ui = buildModal('Таблица из репозитория', [hint, treeEl], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            {
                label: 'Выбрать', kind: 'primary', disabled: true,
                onClick: () => selected
            }
        ]);

        const RE_TABLE_FILE = /\.(json|md|markdown)$/i;

        const files = (items || []).filter(item =>
            item.type === 'tree' || RE_TABLE_FILE.test(item.path || item.name || ''));

        const tree = TreeView.create(treeEl, (path) => {
            selected = path;
            ui.actions[1].element.disabled = !RE_TABLE_FILE.test(String(path || ''));
        });
        tree.render(files);

        return ui.promise;
    }

    /**
     * Подтверждение удаления файла из репозитория.
     * @param {string} path
     * @returns {Promise<boolean>}
     */
    async function confirmDelete(path) {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Удалить файл ' + path +
            ' из репозитория? Действие необратимо.';

        const ui = buildModal('Удалить документ', [hint], [
            { label: 'Отмена', kind: 'secondary', onClick: () => false },
            { label: 'Удалить', kind: 'danger', onClick: () => true }
        ]);

        return !!(await ui.promise);
    }

    /**
     * Формат скачивания markdown-документа.
     * @returns {Promise<'md'|'docx'|'pdf'|null>}
     */
    async function downloadFormat() {
        const hint = document.createElement('p');
        hint.className = 'modal-hint';
        hint.textContent = 'Выберите формат файла для скачивания.';

        const ui = buildModal('Скачать документ', [hint], [
            { label: 'Отмена', kind: 'secondary', onClick: () => null },
            { label: 'Markdown (.md)', kind: 'primary', onClick: () => 'md' },
            { label: 'Word (.docx)', kind: 'primary', onClick: () => 'docx' },
            { label: 'PDF (.pdf)', kind: 'primary', onClick: () => 'pdf' }
        ]);

        return ui.promise;
    }

    return {
        normalizePath,
        foldersFrom,
        openJson,
        saveAs,
        unsavedChanges,
        confirmOverwrite,
        createDocument,
        promptName,
        promptToken,
        pickDocuments,
        confirmAction,
        transfer,
        chooseTableSource,
        chooseRepoTable,
        confirmMergeMismatch,
        confirmMergeReplace,
        conflictClone,
        confirmDelete,
        downloadFormat
    };
})();
