/**
 * VirtualTree — правка tree.json: добавление файлов и папок в личный раздел.
 * Хранилище подставляет оркестратор (сейчас — LocalAPI, позже — API репозитория).
 */
const VirtualTree = (() => {
    let store = null;
    let path = 'tree.json';

    /**
     * @param {{store?: {read: function, save: function}, path?: string}} options
     */
    function init(options) {
        const opts = options || {};
        if (opts.store) store = opts.store;
        if (opts.path) path = opts.path;
    }

    function ensureStore() {
        if (!store) throw new Error('Хранилище tree.json не настроено');
    }

    async function read() {
        ensureStore();
        const file = await store.read(path);
        let json;
        try {
            json = JSON.parse(file.content);
        } catch (e) {
            throw new Error('Не удалось разобрать ' + path);
        }
        return { json, commitId: file.lastCommitId };
    }

    /**
     * Записать дерево с защитой от перезаписи чужой версии.
     */
    async function write(json, commitId, message) {
        ensureStore();
        return store.save(
            path,
            JSON.stringify(json, null, 2) + '\n',
            message || 'tree.json: виртуальная структура',
            commitId
        );
    }

    function sections(json) {
        return json && Array.isArray(json.children) ? json.children : [];
    }

    /**
     * Личный раздел пользователя — узел, чей owner совпадает с именем.
     * @param {object} json — содержимое tree.json
     * @param {{name: string}} user
     * @returns {object|null}
     */
    function findOwnSection(json, user) {
        if (!user) return null;
        return sections(json).find(node => node && node.owner === user.name) || null;
    }

    function uniqueName(list, desired) {
        const names = new Set((list || []).map(node => String(node && node.name)));
        const base = String(desired || '').trim() || 'Без имени';
        if (!names.has(base)) return base;

        let index = 2;
        while (names.has(base + ' ' + index)) index += 1;
        return base + ' ' + index;
    }

    /**
     * Найти папку, в которую попадает путь: самая глубокая папка с holder,
     * являющимся префиксом пути. Нет такой — корень раздела.
     * @param {object} section
     * @param {string} dir — папка пути файла (без имени файла)
     */
    function findContainer(section, dir) {
        if (!dir) return section;

        let best = null;
        (function walk(node) {
            if (!node || node.file) return;
            const holder = String(node.holder || '');
            if (holder && (dir === holder || dir.indexOf(holder + '/') === 0)) {
                if (!best || holder.length > String(best.holder || '').length) best = node;
            }
            (node.children || []).forEach(walk);
        })(section);

        return best || section;
    }

    function collectDirs(node, out) {
        if (!node || typeof node !== 'object') return;

        const holder = String(node.holder || '');
        if (node.file) {
            if (holder && holder.indexOf('/') !== -1) {
                out.add(holder.slice(0, holder.lastIndexOf('/')));
            }
            return;
        }

        if (holder) out.add(holder);
        (node.children || []).forEach(child => collectDirs(child, out));
    }

    /**
     * Папки, в которые пользователь вправе писать: все каталоги его личного
     * раздела. Признак «моя папка» — owner раздела и путь holder.
     * @param {object} json — содержимое tree.json
     * @param {{name: string}} user
     * @returns {Set<string>}
     */
    function ownedDirs(json, user) {
        const section = findOwnSection(json, user);
        return section ? dirsOf(section) : new Set();
    }

    /**
     * Каталоги внутри раздела, включая сам раздел.
     * Нужны ролям без личного пространства (создателю): они пишут в
     * общий раздел, а не в свой.
     * @param {object} section
     * @returns {Set<string>}
     */
    function dirsOf(section) {
        const out = new Set();
        if (!section || typeof section !== 'object') return out;

        const holder = String(section.holder || '');
        if (holder) out.add(holder);
        (section.children || []).forEach(child => collectDirs(child, out));
        return out;
    }

    /**
     * Найти узел по цепочке имён от корня (vpath из отфильтрованного дерева).
     */
    function findByPath(root, vpath) {
        let node = root;
        (vpath || []).forEach(name => {
            if (!node) return;
            if (String(node.name) === String(name)) return;
            node = Array.isArray(node.children)
                ? node.children.find(child => String(child.name) === String(name))
                : null;
        });
        return node || null;
    }

    /**
     * Добавить узел внутрь конкретной папки (по цепочке имён).
     * @param {string[]} vpath — путь узлов от корня
     * @param {object} node — готовый узел
     * @param {{name: string}} user
     * @param {{holderFor?: function(string): string}} [options]
     */
    async function addUnder(vpath, node, user, options) {
        const opts = options || {};
        const file = await read();
        const parent = findByPath(file.json, vpath);

        if (!parent) throw new Error('Папка не найдена в tree.json');
        if (parent.file) throw new Error('Это файл, а не папка');
        if (!Array.isArray(parent.children)) parent.children = [];

        const added = Object.assign({}, node);
        added.name = uniqueName(parent.children, node && node.name);

        // Новый узел повторяет аудиторию родителя, если она задана
        if (!Array.isArray(added.view)) {
            added.view = Array.isArray(parent.view) ? parent.view.slice() : [user.name];
        }
        if (typeof opts.holderFor === 'function') added.holder = opts.holderFor(added.name);

        parent.children.push(added);
        await write(file.json, file.commitId,
            'tree.json: добавлен узел «' + added.name + '»');
        return added;
    }

    /**
     * Добавить узел в личный раздел пользователя.
     * @param {object} node — готовый узел tree.json
     * @param {{name: string}} user
     * @param {{containerHolder?: string, holderFor?: function(string): string}} [options]
     * @returns {Promise<object>} добавленный узел (с уникальным именем)
     */
    async function addNode(node, user, options) {
        const opts = options || {};
        const file = await read();
        // Роль без личного раздела (создатель) передаёт раздел явно через vpath
        const section = opts.sectionPath
            ? findByPath(file.json, opts.sectionPath)
            : findOwnSection(file.json, user);
        if (!section) {
            throw new Error('У пользователя ' + (user && user.name) +
                ' нет личного раздела в tree.json');
        }

        const target = findContainer(section, opts.containerHolder || '');
        if (!Array.isArray(target.children)) target.children = [];

        const added = Object.assign({}, node);
        // Файл роли без личного раздела попадает в общий раздел и повторяет
        // его аудиторию: иначе он был бы виден только автору
        if (opts.sectionPath && Array.isArray(section.view)) {
            added.view = section.view.slice();
        }
        added.name = uniqueName(target.children, node && node.name);
        if (typeof opts.holderFor === 'function') added.holder = opts.holderFor(added.name);

        target.children.push(added);

        await write(file.json, file.commitId,
            'tree.json: добавлен узел «' + added.name + '»');
        return added;
    }

    /**
     * Добавить файловый узел, привязанный к реальному пути.
     * Если путь лежит в созданной папке, узел попадает внутрь неё.
     * @param {{name: string, holder: string, type: string}} file
     * @param {{name: string}} user
     * @param {{sectionPath?: string[]}} [options] — раздел для ролей без личного
     */
    async function addFile(file, user, options) {
        const opts = options || {};
        const holder = String(file.holder || '');
        const dir = holder.indexOf('/') === -1
            ? ''
            : holder.slice(0, holder.lastIndexOf('/'));

        return addNode({
            file: true,
            type: file.type || 'docx',
            name: file.name,
            holder,
            view: [user.name],
            children: null
        }, user, { containerHolder: dir, sectionPath: opts.sectionPath });
    }

    /**
     * Добавить папку в личный раздел. Папка получает путь, по которому
     * сохранённые в неё файлы будут привязываться.
     * @param {string} name
     * @param {{name: string}} user
     */
    async function addFolder(name, user) {
        return addNode({
            file: false,
            type: null,
            name,
            view: [user.name],
            owner: user.name,
            children: []
        }, user, {
            holderFor: (finalName) => String(user.name) + '/' + finalName
        });
    }

    /**
     * Изменить дерево одной транзакцией: прочитать, применить mutator, записать.
     * @param {function(object)} mutator — получает json и меняет его
     * @param {string} [message] — текст коммита
     */
    async function update(mutator, message) {
        const file = await read();
        const result = mutator ? mutator(file.json) : null;
        await write(file.json, file.commitId, message || 'tree.json: изменение');
        return result;
    }

    /**
     * Найти узел по holder и его родителя.
     * @returns {{node: object, parent: object|null}|null}
     */
    function findByHolder(root, holder) {
        const wanted = String(holder || '');
        if (!wanted) return null;

        let found = null;
        (function walk(node, parent) {
            if (!node || found) return;
            if (node.holder && String(node.holder) === wanted) {
                found = { node, parent };
                return;
            }
            (node.children || []).forEach(child => walk(child, node));
        })(root, null);

        return found;
    }

    /**
     * Глубокая копия узла с заменой префикса holder.
     */
    function cloneNode(node, fromPrefix, toPrefix) {
        const copy = Object.assign({}, node);
        const holder = String(node.holder || '');

        if (holder) {
            copy.holder = (holder === fromPrefix || holder.indexOf(fromPrefix + '/') === 0)
                ? toPrefix + holder.slice(fromPrefix.length)
                : holder;
        }
        copy.children = Array.isArray(node.children)
            ? node.children.map(child => cloneNode(child, fromPrefix, toPrefix))
            : node.children;
        return copy;
    }

    /**
     * Добавить узел в контейнер с уникальным именем.
     */
    function addChild(container, node) {
        if (!Array.isArray(container.children)) container.children = [];
        const added = Object.assign({}, node);
        added.name = uniqueName(container.children, node.name);
        container.children.push(added);
        return added;
    }

    /**
     * Удалить узел по цепочке имён от корня.
     * @returns {boolean}
     */
    function removeByPath(root, vpath) {
        if (!Array.isArray(vpath) || !vpath.length) return false;

        const parent = findByPath(root, vpath.slice(0, -1));
        if (!parent || !Array.isArray(parent.children)) return false;

        const name = String(vpath[vpath.length - 1]);
        const index = parent.children.findIndex(child => String(child.name) === name);
        if (index === -1) return false;

        parent.children.splice(index, 1);
        return true;
    }

    /**
     * Удалить узел по holder.
     * @returns {boolean}
     */
    function removeByHolder(root, holder) {
        const found = findByHolder(root, holder);
        if (!found || !found.parent || !Array.isArray(found.parent.children)) return false;

        const index = found.parent.children.indexOf(found.node);
        if (index === -1) return false;

        found.parent.children.splice(index, 1);
        return true;
    }

    return {
        init, read, write, update, addNode, addFile, addFolder, addUnder,
        findOwnSection, findByPath, findByHolder, cloneNode, addChild,
        removeByHolder, removeByPath, ownedDirs, dirsOf
    };
})();
