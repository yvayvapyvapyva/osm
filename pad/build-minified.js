const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = __dirname;
const output = path.join(root, 'deploy-2files');
const scripts = [
    'report.js',
    'pad-core.js',
    'mapEngine.js',
    'pdd.js',
    'padtext.js',
    'recplay.js',
    'trafficlights.js',
    'saveState.js',
];
// Вьювер — отдельная страница для учеников: справочник ПДД (pdd.js,
// ~228 КБ) ему не нужен. Остальные модули общие — они рисуют сцену,
// проигрывают запись и показывают районы.
const viewerScripts = ['viewer.js'].concat(scripts.filter(file => file !== 'pdd.js'));

// Файлы вьювера лежат в pad/viewer/, общие модули — в pad/.
function resolvedPath(file) {
    const candidates = [path.join(root, file), path.join(root, 'viewer', file)];
    for (const candidate of candidates) {
        if (fs.existsSync(candidate)) return candidate;
    }
    throw new Error('Не найден файл: ' + file);
}

function minifyJavaScript(source, file) {
    const result = spawnSync(
        'terser',
        ['--compress', '--mangle', '--format', 'comments=false'],
        { input: source, encoding: 'utf8' }
    );
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(`terser failed for ${file}: ${result.stderr}`);
    }
    return result.stdout;
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const directory of ['pic', 'znaki']) {
    fs.cpSync(path.join(root, directory), path.join(output, directory), {
        recursive: true,
        filter: file => path.basename(file) !== '.DS_Store',
    });
}

for (const page of ['pad.html', 'viewer.html']) {
    // Вьювер — отдельная страница в pad/viewer/ со своей разметкой и
    // инициализацией, без редакторских панелей и справочника ПДД.
    const sourcePage = page === 'viewer.html' ? 'viewer/viewer.html' : 'pad.html';
    let html = fs.readFileSync(path.join(root, sourcePage), 'utf8');
    const pageScripts = page === 'viewer.html' ? viewerScripts : scripts;

    // Общий CSS (pad.css) встраиваем в обе страницы.
    const cssHref = page === 'viewer.html' ? '../pad.css' : 'pad.css';
    const cssPattern = new RegExp(
        `<link\\b[^>]*href=["']${cssHref.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\?[^"']*)?["'][^>]*>`,
        'i'
    );
    const css = fs.readFileSync(path.join(root, 'pad.css'), 'utf8');
    html = html.replace(cssPattern, () => `<style>${css}</style>`);

    for (const file of pageScripts) {
        const source = fs.readFileSync(resolvedPath(file), 'utf8');
        const minified = minifyJavaScript(source, file);
        const escaped = file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp(
            `<script\\b([^>]*src=["'][^"']*${escaped}(?:\\?[^"']*)?["'][^>]*)><\\/script\\s*>`,
            'i'
        );
        html = html.replace(pattern, () => `<script>${minified}</script>`);
    }

    html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (tag, attributes, source) => {
        if (/\bsrc\s*=/i.test(attributes) || !source.trim()) return tag;
        return `<script${attributes}>${minifyJavaScript(source, `${page} inline script`)}</script>`;
    });
    fs.writeFileSync(path.join(output, page), html);
}

console.log(`Minified PAD deploy bundle created: ${output}`);
