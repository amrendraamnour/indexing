import express from 'express';
import type { Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const MAX_RAW_BYTES = 5 * 1024 * 1024; // 5 MB raw download cap
const MAX_DECOMPRESSED_BYTES = 10 * 1024 * 1024; // 10 MB gunzip cap
const MAX_URLS_LIMIT = 2000;
const MAX_SUB_SITEMAPS_LIMIT = 10;

interface SitemapUrlEntry {
  loc: string;
  lastmod?: string;
  changefreq?: string;
  priority?: string;
  title?: string;
  sourceSitemap?: string;
}

interface SitemapIndexEntry {
  loc: string;
  lastmod?: string;
}

interface ParsedSitemap {
  kind: 'urlset' | 'sitemapindex' | 'feed' | 'unknown';
  urls: SitemapUrlEntry[];
  sitemaps: SitemapIndexEntry[];
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const version = net.isIP(ip);
  if (version === 4) {
    return isBlockedIpv4(ip);
  }
  if (version === 6) {
    if (ip === '::' || ip === '::1') return true;
    // IPv4-mapped IPv6 dotted form: ::ffff:127.0.0.1
    if (ip.startsWith('::ffff:')) {
      const rest = ip.slice('::ffff:'.length);
      if (net.isIP(rest) === 4) {
        return isBlockedIpv4(rest);
      }
      // Hex form ::ffff:7f00:1
      const hexParts = rest.split(':');
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
          return isBlockedIpv4(ipv4);
        }
      }
      return true;
    }
    const firstSegment = ip.split(':')[0];
    const firstWord = parseInt(firstSegment || '0', 16);
    if (Number.isNaN(firstWord)) return true;
    // fc00::/7 unique local
    if ((firstWord & 0xfe00) === 0xfc00) return true;
    // fe80::/10 link-local
    if ((firstWord & 0xffc0) === 0xfe80) return true;
    // ff00::/8 multicast
    if ((firstWord & 0xff00) === 0xff00) return true;
    // 2001:db8::/32 documentation
    if (ip.startsWith('2001:db8:')) return true;
    return false;
  }
  return true;
}

async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0 || rawUrl.length > 2048) {
    throw new Error('Please provide a valid sitemap URL.');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid URL format. Include https:// (e.g., https://example.com/sitemap.xml).');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed.');
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Only standard web ports (80 and 443) are allowed.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Private or local network addresses cannot be fetched.');
  }

  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new Error('Private or reserved IP addresses cannot be fetched.');
    }
    return parsed;
  }

  let records: { address: string; family: number }[];
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error(`Could not resolve domain "${hostname}". Please check the sitemap URL.`);
  }

  if (!records || records.length === 0) {
    throw new Error(`No DNS records found for "${hostname}".`);
  }

  for (const record of records) {
    if (isBlockedIp(record.address)) {
      throw new Error('Target domain resolves to a restricted network address.');
    }
  }

  return parsed;
}

async function readLimitedBuffer(response: globalThis.Response, maxBytes: number): Promise<Buffer> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error('Sitemap file exceeds the 5 MB size limit.');
    }
  }

  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          throw new Error('Sitemap file exceeds the 5 MB size limit.');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

async function fetchXmlSafely(initialUrl: string): Promise<{ xml: string; finalUrl: string }> {
  let currentUrl = (await assertSafePublicUrl(initialUrl)).toString();

  for (let attempt = 0; attempt <= MAX_REDIRECTS; attempt++) {
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': 'IndexMasterPro/1.0 (Sitemap Fetcher)',
        Accept: 'application/xml, text/xml, application/rss+xml, application/atom+xml, */*;q=0.8',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Redirect response (${response.status}) missing Location header.`);
      }
      if (attempt === MAX_REDIRECTS) {
        throw new Error('Too many redirects while fetching sitemap.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = (await assertSafePublicUrl(nextUrl)).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`Failed to fetch sitemap (HTTP ${response.status} ${response.statusText || ''}).`.trim());
    }

    const rawBuf = await readLimitedBuffer(response, MAX_RAW_BYTES);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const isGzip =
      (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b) ||
      currentUrl.toLowerCase().endsWith('.gz') ||
      contentType.includes('application/x-gzip') ||
      contentType.includes('application/gzip');

    let textBuf = rawBuf;
    if (isGzip && rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b) {
      try {
        textBuf = zlib.gunzipSync(rawBuf, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
      } catch {
        throw new Error('Failed to decompress gzipped sitemap or file exceeds size limit.');
      }
    }

    return {
      xml: textBuf.toString('utf-8'),
      finalUrl: currentUrl,
    };
  }

  throw new Error('Too many redirects while fetching sitemap.');
}

function unescapeXml(value: string): string {
  let cleaned = value.trim();
  const cdataMatch = cleaned.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (cdataMatch) {
    cleaned = cdataMatch[1].trim();
  }
  return cleaned
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractTag(block: string, tagName: string): string | undefined {
  const regex = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`, 'i');
  const match = block.match(regex);
  if (!match) return undefined;
  const val = unescapeXml(match[1]);
  return val.length > 0 ? val : undefined;
}

function normalizeHttpUrl(candidate: string | undefined): string | null {
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseSitemapXml(xml: string, sourceSitemap: string): ParsedSitemap {
  const trimmed = xml.trim();
  if (!trimmed.includes('<')) {
    return { kind: 'unknown', urls: [], sitemaps: [] };
  }

  // 1. Sitemap Index (<sitemapindex> with <sitemap> children)
  if (/<(?:[a-zA-Z0-9_-]+:)?sitemapindex[\s>]/i.test(trimmed)) {
    const sitemaps: SitemapIndexEntry[] = [];
    const seen = new Set<string>();
    const blockRegex = /<(?:[a-zA-Z0-9_-]+:)?sitemap(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?sitemap>/gi;
    let match: RegExpExecArray | null;
    while ((match = blockRegex.exec(trimmed)) !== null) {
      const loc = normalizeHttpUrl(extractTag(match[1], 'loc'));
      if (loc && !seen.has(loc)) {
        seen.add(loc);
        sitemaps.push({
          loc,
          lastmod: extractTag(match[1], 'lastmod'),
        });
      }
    }
    return { kind: 'sitemapindex', urls: [], sitemaps };
  }

  // 2. Standard URL Set (<urlset> with <url> children)
  if (/<(?:[a-zA-Z0-9_-]+:)?urlset[\s>]/i.test(trimmed) || /<(?:[a-zA-Z0-9_-]+:)?url[\s>]/i.test(trimmed)) {
    const urls: SitemapUrlEntry[] = [];
    const seen = new Set<string>();
    const blockRegex = /<(?:[a-zA-Z0-9_-]+:)?url(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?url>/gi;
    let match: RegExpExecArray | null;
    while ((match = blockRegex.exec(trimmed)) !== null) {
      const loc = normalizeHttpUrl(extractTag(match[1], 'loc'));
      if (loc && !seen.has(loc)) {
        seen.add(loc);
        urls.push({
          loc,
          lastmod: extractTag(match[1], 'lastmod'),
          changefreq: extractTag(match[1], 'changefreq'),
          priority: extractTag(match[1], 'priority'),
          title: extractTag(match[1], 'title'),
          sourceSitemap,
        });
      }
    }
    if (urls.length > 0) {
      return { kind: 'urlset', urls, sitemaps: [] };
    }
  }

  // 3. RSS Feed fallback (<item>)
  if (/<rss[\s>]/i.test(trimmed) || /<item[\s>]/i.test(trimmed)) {
    const urls: SitemapUrlEntry[] = [];
    const seen = new Set<string>();
    const itemRegex = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
    let match: RegExpExecArray | null;
    while ((match = itemRegex.exec(trimmed)) !== null) {
      const loc = normalizeHttpUrl(extractTag(match[1], 'link'));
      if (loc && !seen.has(loc)) {
        seen.add(loc);
        urls.push({
          loc,
          lastmod: extractTag(match[1], 'pubDate') || extractTag(match[1], 'date'),
          title: extractTag(match[1], 'title'),
          sourceSitemap,
        });
      }
    }
    if (urls.length > 0) {
      return { kind: 'feed', urls, sitemaps: [] };
    }
  }

  // 4. Atom Feed fallback (<entry>)
  if (/<feed[\s>]/i.test(trimmed) || /<entry[\s>]/i.test(trimmed)) {
    const urls: SitemapUrlEntry[] = [];
    const seen = new Set<string>();
    const entryRegex = /<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi;
    let match: RegExpExecArray | null;
    while ((match = entryRegex.exec(trimmed)) !== null) {
      const block = match[1];
      const hrefMatch =
        block.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i) ||
        block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
      const loc = normalizeHttpUrl(hrefMatch ? unescapeXml(hrefMatch[1]) : undefined);
      if (loc && !seen.has(loc)) {
        seen.add(loc);
        urls.push({
          loc,
          lastmod: extractTag(block, 'updated') || extractTag(block, 'published'),
          title: extractTag(block, 'title'),
          sourceSitemap,
        });
      }
    }
    if (urls.length > 0) {
      return { kind: 'feed', urls, sitemaps: [] };
    }
  }

  return { kind: 'unknown', urls: [], sitemaps: [] };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/sitemap', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        url?: unknown;
        expandIndex?: unknown;
        maxSubSitemaps?: unknown;
        maxUrls?: unknown;
      };

      if (!body || typeof body.url !== 'string') {
        res.status(400).json({ error: 'A valid sitemap URL is required.' });
        return;
      }

      const expandIndex = body.expandIndex === true;
      const maxSubSitemaps = Math.min(
        Math.max(typeof body.maxSubSitemaps === 'number' ? Math.floor(body.maxSubSitemaps) : 5, 1),
        MAX_SUB_SITEMAPS_LIMIT
      );
      const maxUrls = Math.min(
        Math.max(typeof body.maxUrls === 'number' ? Math.floor(body.maxUrls) : 1000, 1),
        MAX_URLS_LIMIT
      );

      const { xml, finalUrl } = await fetchXmlSafely(body.url);
      const parsed = parseSitemapXml(xml, finalUrl);

      if (parsed.kind === 'unknown') {
        res.status(422).json({
          error:
            'No valid XML sitemap or feed URLs were found at this address. Make sure the URL points directly to a sitemap XML file (e.g., /sitemap.xml or /post-sitemap.xml).',
        });
        return;
      }

      if (parsed.kind === 'sitemapindex') {
        if (!expandIndex) {
          res.json({
            kind: 'sitemapindex',
            sourceUrl: finalUrl,
            sitemaps: parsed.sitemaps,
            urls: [],
            totalFound: 0,
            truncated: false,
            subSitemapsFetched: 0,
            subSitemapErrors: [],
          });
          return;
        }

        // Expand child sitemaps (prioritize post/blog sitemaps first when slicing)
        const sortedChildren = [...parsed.sitemaps].sort((a, b) => {
          const aPost = /post|blog|article|news/i.test(a.loc) ? 0 : 1;
          const bPost = /post|blog|article|news/i.test(b.loc) ? 0 : 1;
          return aPost - bPost;
        });

        const toFetch = sortedChildren.slice(0, maxSubSitemaps);
        const aggregated: SitemapUrlEntry[] = [];
        const seen = new Set<string>();
        const subSitemapErrors: { url: string; error: string }[] = [];
        let subSitemapsFetched = 0;

        for (const child of toFetch) {
          if (aggregated.length >= maxUrls) break;
          try {
            const childRes = await fetchXmlSafely(child.loc);
            const childParsed = parseSitemapXml(childRes.xml, childRes.finalUrl);
            subSitemapsFetched++;
            for (const entry of childParsed.urls) {
              if (!seen.has(entry.loc)) {
                seen.add(entry.loc);
                aggregated.push(entry);
                if (aggregated.length >= maxUrls) break;
              }
            }
          } catch (err: unknown) {
            subSitemapErrors.push({
              url: child.loc,
              error: err instanceof Error ? err.message : 'Failed to fetch child sitemap',
            });
          }
        }

        res.json({
          kind: 'sitemapindex',
          sourceUrl: finalUrl,
          sitemaps: parsed.sitemaps,
          urls: aggregated,
          totalFound: aggregated.length,
          truncated: parsed.sitemaps.length > maxSubSitemaps || aggregated.length >= maxUrls,
          subSitemapsFetched,
          subSitemapErrors,
        });
        return;
      }

      const truncated = parsed.urls.length > maxUrls;
      const sliced = parsed.urls.slice(0, maxUrls);

      res.json({
        kind: parsed.kind,
        sourceUrl: finalUrl,
        sitemaps: [],
        urls: sliced,
        totalFound: parsed.urls.length,
        truncated,
        subSitemapsFetched: 1,
        subSitemapErrors: [],
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to fetch sitemap.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/analyze-error', async (req: Request, res: Response) => {
    try {
      const body = req.body as { errorMsg?: unknown; url?: unknown };
      if (typeof body?.errorMsg !== 'string' || typeof body?.url !== 'string') {
        res.status(400).json({ error: 'Both errorMsg and url are required.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(503).json({
          error: 'Gemini API key is not configured. Check your key in Settings > Secrets.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `You are an expert SEO Technical Analyst.
Analyze the following Google Search Console Indexing API error for the URL: ${body.url.slice(0, 2048)}
Error Details: ${body.errorMsg.slice(0, 2000)}

Provide:
1. A simplified technical explanation.
2. 3 concrete steps to fix this (e.g., checking Service Account permissions in Search Console, verifying URL ownership).
3. A proactive SEO tip for this specific page.`,
      });

      res.json({ analysis: response.text || 'No analysis generated.' });
    } catch (err: unknown) {
      console.error('Gemini Analysis Error:', err);
      const message = err instanceof Error ? err.message : 'AI analysis failed.';
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // HMR is disabled in this environment; serve a no-op /@vite/client shim
    // so the browser never attempts a failing HMR WebSocket connection.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`IndexMaster Pro server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
