import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';

const root = resolve(new URL('..', import.meta.url).pathname);
const origin = 'https://bydcamau.online';
const errors = [];
const titles = new Map();
const descriptions = new Map();
const expectedUrls = new Set();
const crawlLinks = new Map();
const schemaTypes = ['WebPage', 'AboutPage', 'CollectionPage', 'ItemPage'];
const dealerId = origin + '/#organization';
const homeGraph = JSON.parse(readFileSync(join(root, 'index.html'), 'utf8').match(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/)[1])['@graph'];
const dealer = homeGraph.find(node => node['@id'] === dealerId);
if (!dealer?.hasMap) errors.push('index.html: thiếu liên kết địa điểm showroom trong schema.');
const hotline = '0848525352';
const internationalHotline = '+84' + hotline.slice(1);
if (dealer?.telephone !== internationalHotline || (dealer?.contactPoint || []).some(contact => contact.telephone !== internationalHotline)) errors.push('index.html: hotline schema không đúng số đã được xác nhận.');
const config = readFileSync(join(root, 'assets/js/config.js'), 'utf8');
for (const key of ['hotlineSales', 'confirmationHotline', 'hotlineService']) {
  if (!config.includes(key + ": '" + hotline + "'")) errors.push('config.js: sai hotline ' + key);
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : entry.isFile() && entry.name.endsWith('.html') ? [path] : [];
  });
}
const decode = s => (s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [m[1].toLowerCase(), decode(m[2] ?? m[3])]));
}
function tags(text, name) {
  return [...text.matchAll(new RegExp('<' + name + '\\b[^>]*>', 'gi'))].map(m => attrs(m[0]));
}
function error(path, detail) { errors.push(path + ': ' + detail); }
function checkUnique(map, value, path, label) {
  if (map.has(value)) error(path, label + ' trùng với ' + map.get(value));
  else map.set(value, path);
}
function documentUrl(path) {
  return origin + (path === 'index.html' ? '/' : '/' + path.replace(/\/index\.html$/, '/'));
}

const files = walk(root);
let indexed = 0;
let graphCount = 0;
for (const file of files) {
  const path = relative(root, file).replace(/\\/g, '/');
  const source = readFileSync(file, 'utf8');
  const head = source.split(/<\/head>/i)[0];
  const metadata = tags(head, 'meta');
  const links = tags(head, 'link');
  const values = (key, name) => metadata.filter(m => m[key] === name).map(m => m.content);
  const robots = values('name', 'robots');
  if (robots.length !== 1) error(path, 'phải khai báo đúng một robots.');
  const noindex = robots.some(value => /\bnoindex\b/i.test(value));
  const url = documentUrl(path);
  const canonical = links.filter(m => m.rel === 'canonical').map(m => m.href);
  // Non-indexed redirects and the 404 page do not need a page graph.
  if (noindex && canonical[0] !== url) continue;
  if (!noindex) {
    indexed++;
    expectedUrls.add(url);
    const outgoing = new Set();
    for (const { href } of tags(source, 'a')) {
      if (!href || href.startsWith('#')) continue;
      try {
        const target = new URL(href, url);
        if (target.origin !== origin || target.search) continue;
        outgoing.add(target.origin + target.pathname);
      } catch { /* Non-URL attribute; checked separately by site validation. */ }
    }
    crawlLinks.set(url, outgoing);
  }
  const phoneLinks = tags(source, 'a').filter(a => a.href?.startsWith('tel:'));
  if (!phoneLinks.some(a => a.href === 'tel:' + hotline)) error(path, 'thiếu liên kết hotline đã xác nhận.');
  if (canonical.length !== 1 || canonical[0] !== url) error(path, 'canonical không khớp URL chính.');
  if (values('name', 'geo.region').length !== 1 || values('name', 'geo.region')[0] !== 'VN-59' ||
      values('name', 'geo.placename').length !== 1 || values('name', 'geo.placename')[0] !== 'Cà Mau') error(path, 'khai báo địa phương phải thống nhất Cà Mau (VN-59).');
  const titleTags = [...head.matchAll(/<title>([\s\S]*?)<\/title>/gi)];
  const title = decode(titleTags[0]?.[1] || '').trim();
  const desc = values('name', 'description')[0];
  if (titleTags.length !== 1 || !title) error(path, 'title thiếu hoặc trùng.');
  if (values('name', 'description').length !== 1 || !desc) error(path, 'description thiếu hoặc trùng.');
  if (!noindex) {
    checkUnique(titles, title, path, 'Title');
    checkUnique(descriptions, desc, path, 'Description');
    if ([...source.matchAll(/<h1\b[^>]*>/gi)].length !== 1) error(path, 'cần đúng một H1.');
  }
  for (const [key, name, expected] of [
    ['property', 'og:url', url], ['property', 'og:title', title],
    ['property', 'og:description', desc], ['name', 'twitter:title', title],
    ['name', 'twitter:description', desc]
  ]) {
    const actual = values(key, name);
    if (actual.length !== 1 || actual[0] !== expected) error(path, name + ' thiếu, trùng hoặc không đồng nhất.');
  }
  const socialImage = values('property', 'og:image');
  const imageSrc = links.filter(m => m.rel === 'image_src').map(m => m.href);
  if (socialImage.length !== 1 || !socialImage[0]?.startsWith(origin + '/') ||
      imageSrc.length !== 1 || imageSrc[0] !== socialImage[0] ||
      values('name', 'twitter:image')[0] !== socialImage[0]) error(path, 'ảnh social không đồng nhất.');
  const blocks = [...head.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  if (blocks.length !== 1) { error(path, 'cần đúng một khối JSON-LD.'); continue; }
  try {
    const data = JSON.parse(blocks[0][1]);
    const graph = data['@graph'];
    if (data['@context'] !== 'https://schema.org' || !Array.isArray(graph)) {
      error(path, 'JSON-LD phải là một @graph hợp lệ.'); continue;
    }
    graphCount++;
    const dealers = graph.filter(node => node['@id'] === dealerId);
    if (dealers.length !== 1 || JSON.stringify(dealers[0]) !== JSON.stringify(dealer)) error(path, 'schema đại lý không đồng nhất với trang chủ.');
    const ids = graph.map(node => node['@id']).filter(Boolean);
    if (new Set(ids).size !== ids.length) error(path, '@id bị trùng.');
    const pages = graph.filter(node => schemaTypes.includes(node['@type']));
    if (pages.length !== 1 || pages[0].url !== url || pages[0].name !== title || pages[0].description !== desc) error(path, 'schema trang chưa đồng nhất.');
    const breadcrumbs = graph.filter(node => node['@type'] === 'BreadcrumbList');
    if (breadcrumbs.length !== (path === 'index.html' ? 0 : 1)) error(path, 'BreadcrumbList bị thiếu hoặc trùng.');
    if (graph.some(node => node['@type'] === 'ArticlePage')) error(path, 'ArticlePage không phải kiểu schema được dùng.');
    const definitions = new Set();
    const references = [];
    function visit(node) {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node || typeof node !== 'object') return;
      if (node['@id'] && node['@type']) definitions.add(node['@id']);
      else if (node['@id']) references.push(node['@id']);
      Object.values(node).forEach(visit);
    }
    visit(graph);
    for (const id of references) {
      if (id.startsWith(origin + '/') && !definitions.has(id)) error(path, 'tham chiếu schema chưa được khai báo: ' + id);
    }
  } catch (e) { error(path, 'JSON-LD không hợp lệ: ' + e.message); }
}

const sitemap = readFileSync(join(root, 'sitemap.xml'), 'utf8');
const sitemapList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].trim());
const sitemapUrls = new Set(sitemapList);
if (sitemapUrls.size !== sitemapList.length) error('sitemap.xml', 'URL bị trùng.');
for (const url of expectedUrls) if (!sitemapUrls.has(url)) error('sitemap.xml', 'thiếu URL indexable ' + url);
for (const url of sitemapUrls) if (!expectedUrls.has(url)) error('sitemap.xml', 'URL không phải trang indexable ' + url);
// Every indexable page must be discoverable through ordinary HTML links from home.
const depth = new Map([[origin + '/', 0]]);
const queue = [origin + '/'];
for (let i = 0; i < queue.length; i++) {
  for (const target of crawlLinks.get(queue[i]) || []) {
    if (!expectedUrls.has(target) || depth.has(target)) continue;
    depth.set(target, depth.get(queue[i]) + 1);
    queue.push(target);
  }
}
for (const url of expectedUrls) if (!depth.has(url)) error('crawl', 'không có đường dẫn HTML từ trang chủ tới ' + url);
console.log('Crawl graph: ' + depth.size + '/' + expectedUrls.size + ' indexable URLs reachable; maximum depth ' + Math.max(...depth.values()) + '.');
const robotsTxt = readFileSync(join(root, 'robots.txt'), 'utf8');
if (!robotsTxt.includes('Sitemap: ' + origin + '/sitemap.xml')) error('robots.txt', 'thiếu sitemap.');
console.log('SEO: ' + files.length + ' HTML; ' + indexed + ' trang indexable; ' + graphCount + ' JSON-LD graph; ' + sitemapUrls.size + ' URL sitemap.');
if (errors.length) {
  errors.forEach(e => console.error('LỖI SEO: ' + e));
  process.exit(1);
}
console.log('KẾT QUẢ SEO: tất cả kiểm tra đã đạt.');
