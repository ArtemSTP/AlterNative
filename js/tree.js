/**
 * Tree — рендер дерева JSON-файлов из результатов API
 * Поддерживает несколько независимых экземпляров (панель + модальное окно).
 */
const TreeView = (() => {

    /**
     * Создать экземпляр дерева
     * @param {HTMLElement} container
     * @param {function(string)} onSelect — вызывается при клике на файл, передаёт path
     */
    function create(container, onSelect) {

        function render(items) {
            // Фильтруем: таблицы/документы (JSON, markdown) и папки
            const filtered = items.filter(i =>
                i.type === 'tree' || /\.(json|md)$/i.test(i.name)
            );

            // Строим вложенную структуру из path
            const root = { children: {}, name: '' };
            for (const item of filtered) {
                const parts = item.path.split('/');
                let node = root;
                for (let i = 0; i < parts.length - 1; i++) {
                    if (!node.children[parts[i]]) {
                        node.children[parts[i]] = { children: {}, name: parts[i], type: 'tree' };
                    }
                    node = node.children[parts[i]];
                    if (!node.children) node.children = {};
                }
                const fileName = parts[parts.length - 1];
                // Папка может прийти отдельной записью раньше файлов:
                // сохраняем уже собранных потомков.
                const existing = node.children[fileName];
                node.children[fileName] = {
                    children: item.type === 'tree' ? (existing && existing.children) || {} : undefined,
                    name: fileName,
                    type: item.type,
                    path: item.path
                };
            }

            container.innerHTML = '';
            container.appendChild(buildNode(root));
        }

        function buildNode(node) {
            const frag = document.createDocumentFragment();

            const keys = Object.keys(node.children).sort((a, b) => {
                const aIsFolder = node.children[a].type === 'tree';
                const bIsFolder = node.children[b].type === 'tree';
                if (aIsFolder && !bIsFolder) return -1;
                if (!aIsFolder && bIsFolder) return 1;
                return a.localeCompare(b);
            });

            for (const key of keys) {
                const child = node.children[key];
                if (child.type === 'tree') {
                    const folder = document.createElement('div');
                    folder.className = 'tree-folder';

                    const toggle = document.createElement('div');
                    toggle.className = 'tree-toggle';
                    toggle.textContent = child.name;
                    toggle.addEventListener('click', () => {
                        folder.classList.toggle('open');
                    });

                    const childrenDiv = document.createElement('div');
                    childrenDiv.className = 'tree-children';
                    childrenDiv.appendChild(buildNode(child));

                    folder.appendChild(toggle);
                    folder.appendChild(childrenDiv);
                    frag.appendChild(folder);
                } else {
                    const fileEl = document.createElement('div');
                    fileEl.className = 'tree-file';
                    fileEl.textContent = child.name;
                    fileEl.dataset.path = child.path;
                    fileEl.addEventListener('click', () => {
                        container.querySelectorAll('.tree-file.active').forEach(el =>
                            el.classList.remove('active')
                        );
                        fileEl.classList.add('active');
                        if (onSelect) onSelect(child.path);
                    });
                    frag.appendChild(fileEl);
                }
            }
            return frag;
        }

        /**
         * Отрисовать виртуальное дерево из tree.json.
         * Узлы приходят готовыми (уже отфильтрованными) и сохраняют порядок файла.
         * @param {Array<object>} nodes
         * @param {function(object)} select — клик по файлу, передаёт узел
         */
        function buildVirtualNodes(nodes, select, selectFolder) {
            const frag = document.createDocumentFragment();
            const list = Array.isArray(nodes) ? nodes : [];

            // Сначала папки со всем содержимым, затем файлы уровня
            const ordered = list.filter(node => node && !node.file)
                .concat(list.filter(node => node && node.file));

            for (const node of ordered) {
                if (node.file) {
                    const fileEl = document.createElement('div');
                    fileEl.className = 'tree-file';
                    fileEl.textContent = node.name;
                    fileEl.dataset.type = node.type || '';
                    // Звезда рисуется через ::before, чтобы не менять textContent
                    if (node.star) {
                        fileEl.dataset.star = '1';
                        fileEl.title = 'Вы администратор этого документа';
                    }

                    if (node.mergeIcon) {
                        const icon = document.createElement('span');
                        icon.className = 'tree-merge ' + node.mergeIcon;
                        icon.textContent = node.mergeIcon === 'alert' ? '!'
                            : node.mergeIcon === 'ok' ? '✓'
                                : node.mergeIcon === 'reject' ? '✕' : '◷';
                        icon.title = node.mergeIcon === 'alert'
                            ? 'Есть запрос на мерж от пользователя'
                            : 'Мерж отправлен, ожидает администратора';
                        fileEl.appendChild(icon);
                    }
                    fileEl.addEventListener('click', () => {
                        container.querySelectorAll('.tree-file.active').forEach(el =>
                            el.classList.remove('active')
                        );
                        fileEl.classList.add('active');
                        if (select) select(node);
                    });
                    frag.appendChild(fileEl);
                } else {
                    const folder = document.createElement('div');
                    folder.className = 'tree-folder';

                    const toggle = document.createElement('div');
                    toggle.className = 'tree-toggle';

                    const label = document.createElement('span');
                    label.className = 'tree-label';
                    label.textContent = node.name;
                    toggle.appendChild(label);

                    if (node.mergeIcon) {
                        const icon = document.createElement('span');
                        icon.className = 'tree-merge ' + node.mergeIcon;
                        icon.textContent = node.mergeIcon === 'alert' ? '!'
                            : node.mergeIcon === 'ok' ? '✓'
                                : node.mergeIcon === 'reject' ? '✕' : '◷';
                        icon.title = node.mergeIcon === 'alert'
                            ? 'Есть запрос на мерж от пользователя'
                            : 'Мерж отправлен, ожидает администратора';
                        toggle.appendChild(icon);
                    }

                    toggle.addEventListener('click', () => {
                        container.querySelectorAll('.tree-toggle.selected').forEach(el =>
                            el.classList.remove('selected')
                        );
                        toggle.classList.add('selected');
                        folder.classList.toggle('open');
                        if (selectFolder) selectFolder(node);
                    });

                    const childrenDiv = document.createElement('div');
                    childrenDiv.className = 'tree-children';
                    childrenDiv.appendChild(buildVirtualNodes(node.children, select, selectFolder));

                    folder.appendChild(toggle);
                    folder.appendChild(childrenDiv);
                    frag.appendChild(folder);
                }
            }
            return frag;
        }

        function renderVirtual(nodes, select, selectFolder) {
            container.innerHTML = '';
            container.appendChild(buildVirtualNodes(nodes, select || onSelect, selectFolder || null));
        }

        function clear() {
            container.innerHTML = '';
        }

        return { render, renderVirtual, clear };
    }

    // Обратная совместимость: один экземпляр через init/render
    let singleton = null;

    function init(el, callback) {
        singleton = create(el, callback);
    }

    function render(items) {
        if (singleton) singleton.render(items);
    }

    function clear() {
        if (singleton) singleton.clear();
    }

    function renderVirtual(nodes, onSelectNode, onSelectFolder) {
        if (singleton) singleton.renderVirtual(nodes, onSelectNode, onSelectFolder);
    }

    return { create, init, render, renderVirtual, clear };
})();
