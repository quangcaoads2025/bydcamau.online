import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const origin = 'https://bydcamau.online';
const root = fileURLToPath(new URL('..', import.meta.url));
const sitemapUrls = text => [...text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1].trim());
const expectedUrls = sitemapUrls(readFileSync(join(root, 'sitemap.xml'), 'utf8'));
const jsonLd = source => JSON.parse(source.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i)?.[1]);
const attrs = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m => [m[1].toLowerCase(), m[2] ?? m[3]]));
const canonical = source => [...source.matchAll(/<link\b[^>]*>/gi)].map(m => attrs(m[0])).find(m => m.rel === 'canonical')?.href;
const metadata = (source, name) => [...source.matchAll(/<meta\b[^>]*>/gi)].map(m => attrs(m[0])).find(m => m.name === name)?.content;
const title = source => source.match(/<title>([\s\S]*?)<\/title>/i)?.[1];
const readRemote = async url => {
  const response = await fetch(url, { signal: AbortSignal.timeout(25000), redirect: 'follow', headers: { 'user-agent': 'BYDCaMau-Production-SEO-Audit/1.0' } });
  if (response.status !== 200 || response.url !== url) throw new Error('HTTP ' + response.status + ' (' + response.url + ')');
  return response.text();
};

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
    if (JSON.stringify(jsonLd(remote)) !== JSON.stringify(jsonLd(local))) throw new Error('Structured data mismatch');
    const product = local.match(/data-prerendered-vehicle="([^"]+)"/)?.[1];
    if (product) {
      if (!remote.includes('data-prerendered-vehicle="' + product + '"')) throw new Error('Product HTML missing');
      products++;
    }
    if (url === origin + '/' && !/<div class="vehicle-grid" data-vehicle-grid="">\s*<article class="vehicle-card/.test(remote)) throw new Error('Initial vehicle cards missing');
    passed++;
  } catch (error) { failures.push(url + ' – ' + error.message); }
}
for (let i = 0; i < expectedUrls.length; i += 6) await Promise.all(expectedUrls.slice(i, i + 6).map(check));
console.log('Production verification: ' + passed + '/' + expectedUrls.length + ' sitemap URLs matched; ' + products + ' product pages pre-rendered.');
if (failures.length) { failures.forEach(message => console.error(message)); process.exitCode = 1; }
