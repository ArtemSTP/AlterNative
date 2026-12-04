/**
 * LocalIdentity — тестовый провайдер входа для локального стенда.
 * Подменяется только проверка токена: дальше идёт настоящий путь
 * user_id → запись в roles.json. Токены фиктивные, реальные PAT сюда не попадают.
 */
const LocalIdentity = (() => {
    const TOKENS = {
        'TEST-ADMIN-0001': 'a0001',
        'TEST-ADMIN2-0001': 'a0002',
        'TEST-CREATOR-0001': 'c0001',
        'TEST-USER-0001': 'u0001'
    };

    let baseUrl = '';

    function init(url) {
        baseUrl = String(url || '').replace(/\/+$/, '');
        if (baseUrl) LocalAPI.init(baseUrl);
    }

    /**
     * Сверить пару с эталонной таблицей токенов.
     * Вынесено отдельно: тестируется без сети.
     * @param {object} tokens — карта «токен → user_id»
     * @param {{token: string, userId: string}} pair
     * @returns {string} user_id
     */
    function verifyPair(tokens, pair) {
        const expected = tokens[pair.token];
        if (!expected) throw new Error('Токен не принят');
        if (expected !== pair.userId) throw new Error('user_id не совпадает с токеном');
        return expected;
    }

    function parseJson(text, what) {
        try {
            return JSON.parse(text);
        } catch (e) {
            throw new Error('Не удалось разобрать ' + what);
        }
    }

    async function readJson(path, what) {
        let file;
        try {
            file = await LocalAPI.readFile(path);
        } catch (e) {
            if (e && e.status === 404) {
                throw new Error(what + ' не найден в sandbox/json');
            }
            throw e;
        }
        return parseJson(file.content, what);
    }

    /**
     * roles.json читается при каждом входе без кэша: создатель регистрирует
     * пользователей на ходу, и закэшированный список не должен мешать входу.
     */
    async function loadRoles() {
        return readJson('roles.json', 'roles.json');
    }

    function toUser(record) {
        return {
            name: record.name,
            role: record.role,
            userId: String(record.userId || ''),
            branch: record.branch || 'main',
            adminOf: Array.isArray(record.adminOf) ? record.adminOf.map(String) : []
        };
    }

    async function identify(pair) {
        const userId = verifyPair(TOKENS, pair);
        const record = Roles.findUser(await loadRoles(), userId);
        if (!record) throw new Error('Пользователь не зарегистрирован в roles.json');
        return toUser(record);
    }

    /**
     * Вход по username. Создатель username не имеет — он входит по токену,
     * поэтому его запись здесь не находится (это не ошибка).
     * @param {string} name
     * @returns {Promise<object|null>} null — имени нет, значит это может быть токен
     */
    async function identifyByName(name) {
        const wanted = String(name || '').trim();
        if (!wanted) return null;

        const records = await loadRoles();
        const users = records && Array.isArray(records.users) ? records.users : [];
        const record = users.find(item => item && String(item.name) === wanted);

        if (!record) return null;
        if (record.role === Roles.CREATOR) return null;
        return toUser(record);
    }

    /** Вход по токену: так входит создатель. */
    async function identifyByToken(token) {
        const userId = TOKENS[String(token || '').trim()];
        if (!userId) throw new Error('Пользователь не найден или токен не принят');

        const record = Roles.findUser(await loadRoles(), userId);
        if (!record) throw new Error('Пользователь не зарегистрирован в roles.json');
        return toUser(record);
    }

    async function guest() {
        return { name: 'гость', role: Roles.GUEST, userId: null, branch: 'main' };
    }

    async function loadTree() {
        return readJson('tree.json', 'tree.json');
    }

    /**
     * Пары для подсказки на экране входа в локальном режиме.
     * @returns {Array<{token: string, userId: string}>}
     */
    function testPairs() {
        return Object.keys(TOKENS).map(token => ({ token, userId: TOKENS[token] }));
    }

    /**
     * Подсказка для экрана входа: имена пользователей и токен создателя.
     * @returns {Promise<string>}
     */
    async function testHint() {
        const names = [];
        let creatorToken = '';

        try {
            const records = await loadRoles();
            (records.users || []).forEach(record => {
                if (!record) return;

                if (record.role === Roles.CREATOR) {
                    creatorToken = Object.keys(TOKENS)
                        .find(token => TOKENS[token] === String(record.userId)) || '';
                } else {
                    names.push(String(record.name));
                }
            });
        } catch (e) { /* roles.json мог не прочитаться */ }

        let text = names.length ? 'Имена для входа: ' + names.join(' · ') : '';
        if (creatorToken) {
            text += (text ? ' · ' : '') + 'создатель — по токену ' + creatorToken;
        }
        return text;
    }

    return {
        init, identify, identifyByName, identifyByToken, guest, loadTree,
        testPairs, testHint, verifyPair, TOKENS
    };
})();
