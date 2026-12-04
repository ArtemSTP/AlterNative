/**
 * Roles — правила видимости виртуального дерева.
 * Чистые функции: не читают сеть, не трогают DOM, не мутируют входные данные.
 */
const Roles = (() => {
    const ADMIN = 'administrator';
    const USER = 'user';
    const GUEST = 'guest';
    const CREATOR = 'creator';

    // Владелец общего репозитория (раздел «Общий» в tree.json)
    const SHARED = 'shared';

    const TITLES = {
        [ADMIN]: 'администратор',
        [USER]: 'пользователь',
        [GUEST]: 'гость',
        [CREATOR]: 'создатель'
    };

    /**
     * Разобрать пару «токен=user_id» по последнему разделителю.
     * user_id генерируется без «=», поэтому разделитель однозначен.
     * @param {string} text
     * @returns {{token: string, userId: string}|null}
     */
    function parsePair(text) {
        const raw = String(text == null ? '' : text).trim();
        const sep = raw.lastIndexOf('=');
        if (sep === -1) return null;

        const token = raw.slice(0, sep).trim();
        const userId = raw.slice(sep + 1).trim();
        if (!token || !userId) return null;

        return { token, userId };
    }

    function isAdmin(who) {
        return !!who && who.role === ADMIN;
    }

    /**
     * Пути документов, которыми админ управляет (поле adminOf в roles.json).
     * @param {{adminOf?: string[]}|null} who
     * @returns {string[]}
     */
    function adminOfPaths(who) {
        return who && Array.isArray(who.adminOf) ? who.adminOf.map(String) : [];
    }

    /**
     * Покрывает ли adminOf этот документ: точный путь или папка-префикс.
     * @param {{adminOf?: string[]}|null} who
     * @param {object} node
     * @returns {boolean}
     */
    function adminOfAllows(who, node) {
        const holder = String((node && node.holder) || '');
        if (!holder) return false;

        return adminOfPaths(who).some(path =>
            !!path && (holder === path || holder.indexOf(path + '/') === 0));
    }

    /**
     * Может ли роль управлять документом: аппрувить мержи и править его.
     * Создатель — весь общий репозиторий; админ — свой раздел и документы adminOf.
     * @param {object} node
     * @param {{role: string, name: string, adminOf?: string[]}|null} who
     * @returns {boolean}
     */
    function canAdminister(node, who) {
        if (!node || !who) return false;
        if (who.role === CREATOR) return true;
        if (who.role !== ADMIN) return false;
        if (node.owner && node.owner === who.name) return true;
        return adminOfAllows(who, node);
    }

    function title(role) {
        return TITLES[role] || String(role || '');
    }

    /**
     * Виден ли узел пользователю who.
     * Список view — единственный источник правды: администратор тоже должен
     * быть в нём перечислен, иначе чужие личные разделы он не увидит.
     * @param {string[]|undefined} view
     * @param {{role: string, name: string}|null} who
     * @returns {boolean}
     */
    function viewAllows(view, who) {
        if (!who || !Array.isArray(view) || view.length === 0) return false;

        const name = String(who.name || '');
        const role = String(who.role || '');
        return view.some(entry => entry === role || (!!name && entry === name));
    }

    function filterNode(node, who, isRoot, parentOwner, parentPath) {
        if (!node || typeof node !== 'object') return null;

        // Скрытый родитель скрывает всё поддерево.
        if (!isRoot && !viewAllows(node.view, who)) return null;

        // Владелец пространства наследуется вниз: он определяет право на правку.
        const owner = node.owner || parentOwner || null;
        const vpath = (parentPath || []).concat(String(node.name == null ? '' : node.name));

        const source = Array.isArray(node.children) ? node.children : null;
        const children = source
            ? source.map(child => filterNode(child, who, false, owner, vpath)).filter(Boolean)
            : null;

        // Пустые папки не показываем: они не несут информации. Исключение —
        // собственное пространство: в него пользователь будет добавлять узлы.
        if (!node.file && (!children || children.length === 0)) {
            const own = !!owner && !!who && owner === who.name;
            if (!own) return null;
        }

        const result = Object.assign({}, node);
        result.owner = owner;
        result.vpath = vpath;
        result.children = node.file ? null : children;
        return result;
    }

    /**
     * Отфильтровать виртуальное дерево по роли и имени.
     * Корень проверять по view нельзя: у него нет записи о видимости.
     * @param {object} root — узел tree.json
     * @param {{role: string, name: string}|null} who
     * @returns {object|null}
     */
    function filterTree(root, who) {
        return filterNode(root, who, true, null, []);
    }

    /**
     * Можно ли менять содержимое узла.
     * Создатель правит только общий репозиторий и только там, где явно
     * перечислен в view: видимость в личном разделе записи не даёт.
     * @param {object} node — узел виртуального дерева (owner уже унаследован)
     * @param {{role: string, name: string}|null} who
     * @returns {boolean}
     */
    function canEdit(node, who) {
        if (!node || !who) return false;
        if (who.role === CREATOR) {
            return String(node.owner || '') === SHARED && viewAllows(node.view, who);
        }
        if (who.role === GUEST) return false;
        if (who.role === ADMIN) {
            if (node.owner && node.owner === who.name) return true;
            return adminOfAllows(who, node);
        }
        return !!node.owner && node.owner === who.name;
    }

    /**
     * Найти запись пользователя в roles.json по user_id.
     * Идентификатор лежит в поле userId: это непрозрачный id, НЕ токен доступа.
     * Настоящие токены в ролях не хранятся — см. правила входа.
     * @param {object} records — содержимое roles.json
     * @param {string} userId
     * @returns {object|null}
     */
    function findUser(records, userId) {
        const users = records && Array.isArray(records.users) ? records.users : [];
        const wanted = String(userId == null ? '' : userId);
        if (!wanted) return null;

        for (const record of users) {
            if (String(record && record.userId) === wanted) return record;
        }
        return null;
    }

    /**
     * Сколько файлов в отфильтрованном дереве.
     * @param {object|null} node
     * @returns {number}
     */
    function countFiles(node) {
        if (!node) return 0;
        let count = node.file ? 1 : 0;
        const children = Array.isArray(node.children) ? node.children : [];
        for (const child of children) count += countFiles(child);
        return count;
    }

    return {
        ADMIN, USER, GUEST, CREATOR, SHARED,
        parsePair, isAdmin, title, viewAllows, filterTree, canEdit, findUser, countFiles,
        adminOfPaths, adminOfAllows, canAdminister
    };
})();
