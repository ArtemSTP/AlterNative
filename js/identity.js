/**
 * Identity — текущая сессия SPA.
 * Провайдер входа подставляет оркестратор (в локальном режиме — тестовый),
 * поэтому экран входа и фильтрация дерева работают одинаково для любого провайдера.
 */
const Identity = (() => {
    let provider = null;
    let current = null;

    function setProvider(next) {
        provider = next || null;
        current = null;
    }

    function getProvider() {
        return provider;
    }

    function getCurrent() {
        return current;
    }

    function isAuthenticated() {
        return !!current;
    }

    /**
     * Вход: username пользователя или токен создателя.
     * Старый формат «токен=user_id» поддержан, чтобы прежние пары работали.
     * @param {string} value — username, токен создателя или пара «токен=user_id»
     * @param {string} [secret] — токен доступа пользователя (Git-режим)
     */
    async function login(value, secret) {
        if (!provider) throw new Error('Провайдер входа не настроен');

        const raw = String(value == null ? '' : value).trim();
        if (!raw) throw new Error('Введите имя пользователя или токен');

        if (raw.indexOf('=') !== -1) {
            const pair = Roles.parsePair(raw);
            if (!pair) throw new Error('Введите пару «токен=user_id»');

            current = await provider.identify(pair);
            return current;
        }

        if (typeof provider.identifyByName === 'function') {
            const named = await provider.identifyByName(raw, secret);
            if (named) {
                current = named;
                return current;
            }
        }

        if (typeof provider.identifyByToken === 'function') {
            current = await provider.identifyByToken(raw);
            return current;
        }

        throw new Error('Пользователь не найден');
    }

    async function loginAsGuest() {
        if (!provider || !provider.guest) throw new Error('Гостевой вход недоступен');

        current = await provider.guest();
        return current;
    }

    function logout() {
        current = null;
    }

    return {
        setProvider, getProvider, getCurrent, isAuthenticated,
        login, loginAsGuest, logout
    };
})();
