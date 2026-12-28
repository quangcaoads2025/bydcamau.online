import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

// Generate initial navigation and the first page of home vehicle cards from
// the same data and templates used by the browser. Client interactions remain unchanged.
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const checkOnly = process.argv.includes('--check');
const context = createContext({
  window: { matchMedia: () => ({ matches: false }) },
  document: { documentElement: { classList: { add() {}, remove() {} } } }
});
for (const path of ['assets/js/config.js', 'assets/js/data-summary.js', 'assets/js/core.js', 'assets/js/components.js']) {
  runInContext(readFileSync(join(root, path), 'utf8'), context, { filename: path });
}
const components = context.window.BYD_COMPONENTS;
if (!components?.renderHeader || !components?.renderFooter) throw new Error('Missing shared navigation templates.');

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : entry.name.endsWith('.html') ? [path] : [];
  });
}
function replaceRegion(html, name, markup, path) {
  const pattern = new RegExp('<div data-site-' + name + '="">(?:\\s*|[\\s\\S]*?</' + name + '>\\s*)</div>', 'g');
  const matches = [...html.matchAll(pattern)];
  if (matches.length !== 1) throw new Error(path + ': expected one ' + name + ' shell, found ' + matches.length);
  const replacement = '<div data-site-' + name + '="">\n' + markup.trim() + '\n</div>';
  return html.replace(pattern, () => replacement);
}
function replaceHomeGrid(html, path) {
  const vehicles = [...context.window.BYD_DATA.vehicles]
    .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0))
    .slice(0, 6);
  const pattern = /(<div class="vehicle-grid" data-vehicle-grid="">)[\s\S]*?(<\/div>\s*)(?=<div[^>]*\bdata-vehicle-pagination="")/g;
  const matches = [...html.matchAll(pattern)];
  if (matches.length !== 1) throw new Error(path + ': expected one home vehicle grid.');
  const cards = vehicles.map(components.renderVehicleCard).join('').trim();
  return html.replace(pattern, (_, opening, closing) => opening + '\n' + cards + '\n' + closing);
}
let pages = 0;
const stale = [];
for (const file of walk(root)) {
  const html = readFileSync(file, 'utf8');
  if (!html.includes('data-site-header') && !html.includes('data-site-footer')) continue;
  const page = html.match(/<body\b[^>]*\bdata-page="([^"]+)"/)?.[1];
  if (!page) throw new Error(relative(root, file) + ': missing data-page.');
  const activePage = page === 'vehicle' ? 'vehicles' : page;
  const path = relative(root, file);
  let generated = replaceRegion(html, 'header', components.renderHeader(activePage), path);
  generated = replaceRegion(generated, 'footer', components.renderFooter(), path);
  if (path === 'index.html') generated = replaceHomeGrid(generated, path);
  if (generated !== html) {
    if (checkOnly) stale.push(path);
    else writeFileSync(file, generated, 'utf8');
  }
  pages++;
}
if (stale.length) {
  console.error('Navigation/home cards pre-render must be regenerated using npm run build:html:\n' + stale.join('\n'));
  process.exit(1);
}
console.log('SEO navigation and home cards: ' + pages + ' HTML pages ' + (checkOnly ? 'verified.' : 'generated.'));
