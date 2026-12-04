/**
 * GitIdentity — вход в Git-режиме (GitHub/GitLab Pages).
 *
 * Роли и права берутся из roles.json репозитория. Настоящие токены в репозитории
 * не хранятся: пользователь вводит свой PAT, он остаётся в localStorage браузера.
 * Создатель входит по токену, остальные — по username.
 */
const GitIdentity = (() => {
    const TOKEN_PREFIX = 'excel-viewer:pat:';

    // repo: { readJson(path), verifyToken(token) -> login }
    let repo = null;

    function init(options) {
        const opts = options || {};
        repo = opts.repo || null;
    }

    function ensureRepo() {
        if (!repo) throw new Error('Репозиторий не подключён');
    }

    function storedToken(name) {
        try {
            return localStorage.getItem(TOKEN_PREFIX + name) || '';
        } catch (e) {
            return '';
        }
    }

    function storeToken(name, token) {
        try {
            if (token) localStorage.setItem(TOKEN_PREFIX + name, token);
            else localStorage.removeItem(TOKEN_PREFIX + name);
        } catch (e) { /* приватный режим браузера */ }
    }

    function tokenRequired(name) {
        const err = new Error('Нужен токен доступа для «' + name + '»');
        err.tokenRequired = true;
        err.username = name;
        return err;
    }

    function toUser(record, sessionToken) {
        return {
            name: record.name,
            role: record.role,
            userId: String(record.userId || ''),
            branch: record.branch || 'main',
            adminOf: Array.isArray(record.adminOf) ? record.adminOf.map(String) : [],
            sessionToken: sessionToken || ''
        };
    }

    async function loadRoles() {
        ensureRepo();
        return repo.readJson('roles.json');
    }

    /**
     * Вход по username. Токен нужен, чтобы писать в репозиторий: он либо
     * передан (secret), либо уже сохранён в браузере.
     * @returns {Promise<object|null>} null — имени нет, значит это может быть токен
     */
    async function identifyByName(name, secret) {
        const wanted = String(name || '').trim();
        if (!wanted) return null;

        const records = await loadRoles();
        const users = records && Array.isArray(records.users) ? records.users : [];
        const record = users.find(item => item && String(item.name) === wanted);

        if (!record) return null;
        if (record.role === Roles.CREATOR) return null;

        const entered = String(secret || '').trim();
        const token = entered || storedToken(wanted);
        if (!token) throw tokenRequired(wanted);

        try {
            await repo.verifyToken(token);
        } catch (e) {
            // Сохранённый токен мог протухнуть или быть отозван — просим новый
            if (!entered) {
                storeToken(wanted, '');
                throw tokenRequired(wanted);
            }
            throw e;
        }

        storeToken(wanted, token);
        return toUser(record, token);
    }

    /** Вход создателя по токену: сверяем gitUser из roles.json с владельцем токена. */
    async function identifyByToken(token) {
        const value = String(token || '').trim();
        if (!value) throw new Error('Введите токен создателя');

        const login = String(await repo.verifyToken(value) || '').toLowerCase();
        const records = await loadRoles();
        const users = records && Array.isArray(records.users) ? records.users : [];

        const record = users.find(item => item && item.role === Roles.CREATOR &&
            item.gitUser && String(item.gitUser).toLowerCase() === login);

        if (!record) throw new Error('Токен не принадлежит создателю репозитория');
        return toUser(record, value);
    }

    async function guest() {
        return {
            name: 'гость', role: Roles.GUEST, userId: null,
            branch: 'main', adminOf: [], sessionToken: ''
        };
    }

    async function loadTree() {
        ensureRepo();
        return repo.readJson('tree.json');
    }

    async function testHint() {
        try {
            const records = await loadRoles();
            const names = [];
            let hasCreator = false;

            (records.users || []).forEach(record => {
                if (!record) return;
                if (record.role === Roles.CREATOR) hasCreator = true;
                else names.push(String(record.name));
            });

            let text = names.length ? 'Имена для входа: ' + names.join(' · ') : '';
            if (hasCreator) text += (text ? ' · ' : '') + 'создатель — по токену';
            return text;
        } catch (e) {
            return '';
        }
    }

    return {
        init, identifyByName, identifyByToken, guest, loadTree,
        testHint, storedToken, storeToken
    };
})();
