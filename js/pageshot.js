/**
 * PageShot — снимок отрендеренной страницы документа в JPEG.
 *
 * Используется html2canvas (vendor/html2canvas.min.js, MIT): подход через
 * SVG foreignObject в Chromium «пачкает» canvas, и getImageData/toBlob
 * падают с SecurityError. Снимок делается с клона страницы без CSS zoom,
 * поэтому размеры всегда внутренние A4 (794×1123), независимо от масштаба
 * отображения на экране.
 */
const PageShot = (() => {
    const DEFAULT_SCALE = 2;
    const DEFAULT_QUALITY = 0.92;

    function pageSize(element) {
        const width = parseFloat(element.style.width) || element.offsetWidth || 794;
        const height = parseFloat(element.style.height) || element.offsetHeight || 1123;
        return { width: Math.round(width), height: Math.round(height) };
    }

    // Клон живёт вне видимой области, но внутри документа: html2canvas
    // считает стили и размеры, а пользователь не видит подмены.
    function makeStage(element) {
        const stage = document.createElement('div');
        stage.setAttribute('aria-hidden', 'true');
        stage.style.cssText = 'position:fixed;left:0;top:0;z-index:-1;' +
            'pointer-events:none;background:#fff;';

        const clone = element.cloneNode(true);
        clone.classList.add('doc-capture');
        clone.style.zoom = '';
        clone.style.transform = '';
        clone.style.outline = 'none';
        clone.style.margin = '0';
        clone.style.setProperty('--doc-scale', '1');
        stage.appendChild(clone);
        document.body.appendChild(stage);
        return { stage, clone };
    }

    function rasterize(element, options) {
        if (typeof html2canvas !== 'function') {
            return Promise.reject(new Error('html2canvas не загружен'));
        }

        const opts = options || {};
        const size = pageSize(element);
        const { stage, clone } = makeStage(element);

        return html2canvas(clone, {
            backgroundColor: opts.background || '#ffffff',
            scale: opts.scale || DEFAULT_SCALE,
            logging: false,
            useCORS: true,
            width: size.width,
            height: size.height,
            windowWidth: Math.max(size.width, window.innerWidth),
            windowHeight: Math.max(size.height, window.innerHeight)
        }).finally(() => { stage.remove(); });
    }

    function toJpeg(canvas, quality) {
        return new Promise((resolve, reject) => {
            const q = quality || DEFAULT_QUALITY;

            if (canvas.toBlob) {
                canvas.toBlob(blob => {
                    if (!blob) {
                        reject(new Error('Не удалось снять страницу в JPEG'));
                        return;
                    }
                    blob.arrayBuffer().then(
                        buffer => resolve(new Uint8Array(buffer)),
                        reject);
                }, 'image/jpeg', q);
                return;
            }

            // Запасной путь для старых браузеров без canvas.toBlob
            try {
                const data = canvas.toDataURL('image/jpeg', q);
                const binary = atob(data.split(',')[1]);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) {
                    bytes[i] = binary.charCodeAt(i);
                }
                resolve(bytes);
            } catch (e) {
                reject(e);
            }
        });
    }

    /**
     * Снять страницу.
     * @param {HTMLElement} element — .doc-page
     * @param {{scale?: number, quality?: number, background?: string}} [options]
     * @returns {Promise<{data: Uint8Array, width: number, height: number}>}
     */
    async function capture(element, options) {
        const canvas = await rasterize(element, options);
        const data = await toJpeg(canvas, options && options.quality);
        return { data, width: canvas.width, height: canvas.height };
    }

    return { capture, pageSize };
})();
