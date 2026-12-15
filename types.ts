export enum IndexingStatus {
  PENDING = 'PENDING',
  SUBMITTED = 'SUBMITTED',
  FAILED = 'FAILED',
  PROCESSING = 'PROCESSING'
}

export enum NotificationType {
  URL_UPDATED = 'URL_UPDATED',
  URL_DELETED = 'URL_DELETED'
}

export enum IndexCheckStatus {
  UNKNOWN = 'UNKNOWN',
  INDEXED = 'INDEXED',
  NOT_INDEXED = 'NOT_INDEXED'
}

export interface GSCResponse {
  url?: string;
  latestUpdate?: {
    url?: string;
    type?: string;
    notifyTime?: string;
  };
  urlNotificationMetadata?: {
    url?: string;
    latestUpdate?: {
      url?: string;
      type?: string;
      notifyTime?: string;
    };
    latestRemove?: {
      url?: string;
      type?: string;
      notifyTime?: string;
    };
  };
  error?: {
    code: number;
    message: string;
    status: string;
  };
}

export interface UrlInspectionResult {
  indexStatus: IndexCheckStatus;
  verdict?: string;
  coverageState?: string;
  indexingState?: string;
  robotsTxtState?: string;
  lastCrawlTime?: string;
  googleCanonical?: string;
  inspectionLink?: string;
  checkedAt: string;
  siteUrl: string;
  error?: {
    code: number;
    message: string;
    status: string;
  };
}

export interface PerformanceRow {
  keys: string[]; // Usually [query] or [page]
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface SearchPerformanceData {
  rows: PerformanceRow[];
}

export interface GSCCredentials {
  client_email?: string;
  private_key?: string;
  project_id?: string;
  access_token?: string;
}

export interface IndexingRequest {
  id: string;
  ownerId?: string;
  url: string;
  status: IndexingStatus;
  timestamp: number;
  updatedAt?: number;
  type: NotificationType;
  lastResponse?: GSCResponse;
  apiCode?: number;
  apiMessage?: string;
  notifyTime?: string;
  indexStatus: IndexCheckStatus;
  inspection?: UrlInspectionResult;
}

export interface UserSettingsData {
  siteUrl?: string;
  lastSitemapUrl?: string;
}

export interface SitemapUrlEntry {
  loc: string;
  lastmod?: string;
  changefreq?: string;
  priority?: string;
  title?: string;
  sourceSitemap?: string;
}

export interface SitemapIndexEntry {
  loc: string;
  lastmod?: string;
}

export interface SitemapFetchResult {
  kind: 'urlset' | 'sitemapindex' | 'feed';
  sourceUrl: string;
  sitemaps: SitemapIndexEntry[];
  urls: SitemapUrlEntry[];
  totalFound: number;
  truncated: boolean;
  subSitemapsFetched: number;
  subSitemapErrors: { url: string; error: string }[];
}
