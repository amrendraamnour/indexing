import { SitemapFetchResult } from '../types';

export interface FetchSitemapOptions {
  expandIndex?: boolean;
  maxSubSitemaps?: number;
  maxUrls?: number;
}

/**
 * Fetches posts/URLs from an XML sitemap, sitemap index, or RSS/Atom feed
 * via the server-side proxy to avoid browser CORS restrictions.
 */
export const fetchSitemapUrls = async (
  rawUrl: string,
  options: FetchSitemapOptions = {}
): Promise<SitemapFetchResult> => {
  let normalized = rawUrl.trim();
  if (!normalized) {
    throw new Error('Please enter a sitemap URL.');
  }

  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  const response = await fetch('/api/sitemap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      url: normalized,
      expandIndex: options.expandIndex ?? false,
      maxSubSitemaps: options.maxSubSitemaps ?? 5,
      maxUrls: options.maxUrls ?? 1000,
    }),
  });

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(data?.error || `Failed to fetch sitemap (HTTP ${response.status}).`);
  }

  return data as SitemapFetchResult;
};
