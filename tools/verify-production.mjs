import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const origin = 'https://bydcamau.online';
const root = fileURLToPath(new URL('..', import.meta.url));
const sitemapUrls = text => [...text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1].trim());
const expectedUrls = sitemapUrls(readFileSync(join(root, 'sitemap.xml'), 'utf8'));
const jsonLd = source => JSON.parse(source.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i)?.[1]);
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [m[1].toLowerCase(), m[2] ?? m[3]]));
const stylesheets = source => [...source.matchAll(/<link\b[^>]*>/gi)].map(m => attrs(m[0])).filter(m => m.rel === 'stylesheet' && m.href?.startsWith('/assets/css/')).map(m => m.href);
const canonical = source => [...source.matchAll(/<link\b[^>]*>/gi)].map(m => attrs(m[0])).find(m => m.rel === 'canonical')?.href;
const metadata = (source, name) => [...source.matchAll(/<meta\b[^>]*>/gi)].map(m => attrs(m[0])).find(m => m.name === name)?.content;
const title = source => source.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
const scripts = source => [...source.matchAll(/<script\b[^>]*>/gi)].map(m => attrs(m[0]))
  .filter(m => m.src?.startsWith('/assets/js/')).map(m => ({ src: m.src, integrity: m.integrity }));
const readRemote = async url => {
  const response = await fetch(url, { signal: AbortSignal.timeout(25000), redirect: 'follow', headers: { 'user-agent': 'BYDCaMau-Production-SEO-Audit/1.0' } });
  if (response.status !== 200 || response.url !== url) throw new Error('HTTP ' + response.status + ' (' + response.url + ')');
  return response.text();
};

const productionRobots = await readRemote(origin + '/robots.txt');
if (productionRobots.trim() !== readFileSync(join(root, 'robots.txt'), 'utf8').trim()) throw new Error('Production robots.txt differs from the repository.');
console.log('Production robots.txt matches the repository.');
const actualUrls = sitemapUrls(await readRemote(origin + '/sitemap.xml'));
if ([...actualUrls].sort().join('\n') !== [...expectedUrls].sort().join('\n')) throw new Error('Production sitemap differs from the repository.');
let passed = 0, products = 0;
const failures = [];
async function check(url) {
  try {
    const path = new URL(url).pathname.replace(/^\//, '');
    const local = readFileSync(join(root, path, 'index.html'), 'utf8');
    const remote = await readRemote(url);
    if (canonical(remote) !== url || title(remote) !== title(local) || metadata(remote, 'description') !== metadata(local, 'description') || metadata(remote, 'robots') !== metadata(local, 'robots')) throw new Error('Canonical or metadata mismatch');
    if (JSON.stringify(stylesheets(remote)) !== JSON.stringify(stylesheets(local))) throw new Error('CSS version mismatch');
    if (JSON.stringify(scripts(remote)) !== JSON.stringify(scripts(local))) throw new Error('JavaScript version or SRI mismatch');
    if (JSON.stringify(jsonLd(remote)) !== JSON.stringify(jsonLd(local))) throw new Error('Structured data mismatch');
    const product = local.match(/data-prerendered-vehicle="([^"]+)"/)?.[1];
    if (product) {
      if (!remote.includes('data-prerendered-vehicle="' + product + '"')) throw new Error('Product HTML missing');
      products++;
    }
    if (url === origin + '/') {
      for (const name of ['technology-grid', 'service-grid', 'news-grid', 'faq-list', 'floating-contact']) {
        if (!remote.includes('<!-- prerender:' + name + ' -->')) throw new Error('Static home region missing: ' + name);
      }
    }
    if (url === origin + '/' && !/<div class="vehicle-grid" data-vehicle-grid="">\s*<article class="vehicle-card/.test(remote)) throw new Error('Initial vehicle cards missing');
    passed++;
  } catch (error) { failures.push(url + ' – ' + error.message); }
}
for (let i = 0; i < expectedUrls.length; i += 6) await Promise.all(expectedUrls.slice(i, i + 6).map(check));
console.log('Production verification: ' + passed + '/' + expectedUrls.length + ' sitemap URLs matched; ' + products + ' product pages pre-rendered.');
if (failures.length) { failures.forEach(message => console.error(message)); process.exitCode = 1; }

const assetList = new Map();
for (const file of ['index.html', 'san-pham/byd-atto-2/index.html']) {
  for (const asset of scripts(readFileSync(join(root, file), 'utf8'))) assetList.set(asset.src, asset.integrity);
}
for (const [src, integrity] of assetList) {
  const body = await readRemote(origin + src);
  const digest = 'sha256-' + createHash('sha256').update(body, 'utf8').digest('base64');
  if (digest !== integrity) throw new Error('Production script does not match HTML SRI: ' + src);
}
console.log('Production SRI: ' + assetList.size + ' scripts matched their declared SHA-256 hash.');

// Edge redirects are intentionally maintained in Cloudflare Redirect Rules (not
// in Pages _redirects, which cannot match source query strings). Verify first
// response, exact destination, and that ordinary catalog URLs still serve 200.
const modelSlugs = expectedUrls.filter(url => /\/san-pham\/[^/]+\/$/.test(url)).map(url => new URL(url).pathname.split('/')[2]);
const redirectCases = modelSlugs.flatMap(slug => [
  ['/san-pham/?slug=' + slug, origin + '/san-pham/' + slug + '/'],
  ['/vehicle.html?slug=' + slug, origin + '/san-pham/' + slug + '/'],
  ['/san-pham/' + slug + '/?slug=' + slug, origin + '/san-pham/' + slug + '/']
]);
redirectCases.push(['https://www.bydcamau.online/san-pham/?utm_source=seo-check', origin + '/san-pham/?utm_source=seo-check']);
for (let i = 0; i < redirectCases.length; i += 6) {
  await Promise.all(redirectCases.slice(i, i + 6).map(async ([path, expected]) => {
    const url = path.startsWith('https:') ? path : origin + path;
    const res = await fetch(url, { signal: AbortSignal.timeout(25000), redirect: 'manual', headers: { 'user-agent': 'BYDCaMau-Production-SEO-Audit/1.0' } });
    const actual = new URL(res.headers.get('location') || '', url).href;
    if (res.status !== 301 || actual !== expected) throw new Error('Redirect mismatch: ' + url + ' → ' + res.status + ' ' + actual);
  }));
}
console.log('Production redirects: ' + redirectCases.length + '/' + redirectCases.length + ' HTTP 301 targets matched.');
