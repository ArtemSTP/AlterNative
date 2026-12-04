/**
 * ImageTools — кодирование png/jpg/svg (и других изображений) в base64
 * для вставки в markdown как <img src="data:...;base64,...">.
 */
const ImageTools = (() => {
    const MAX_BYTES = 2 * 1024 * 1024;

    const MIME = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        svg: 'image/svg+xml',
        gif: 'image/gif',
        webp: 'image/webp'
    };

    function mimeFor(file) {
        const name = String(file && file.name || '');
        const ext = name.indexOf('.') !== -1 ? name.split('.').pop().toLowerCase() : '';
        return MIME[ext] || (file && file.type) || 'application/octet-stream';
    }

    function bytesToBase64(bytes) {
        let binary = '';
        const chunk = 0x8000;

        for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(binary);
    }

    function escapeAttr(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    async function fileToDataUrl(file) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        return 'data:' + mimeFor(file) + ';base64,' + bytesToBase64(bytes);
    }

    async function fileToHtml(file) {
        const dataUrl = await fileToDataUrl(file);
        return '<img src="' + dataUrl + '" alt="' + escapeAttr(file.name || '') + '" />';
    }

    function isTooLarge(file) {
        return !!file && Number(file.size) > MAX_BYTES;
    }

    return {
        MAX_BYTES,
        mimeFor,
        bytesToBase64,
        escapeAttr,
        fileToDataUrl,
        fileToHtml,
        isTooLarge
    };
})();
