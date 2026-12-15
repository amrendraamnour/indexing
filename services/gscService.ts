import {
  GSCResponse,
  NotificationType,
  GSCCredentials,
  SearchPerformanceData,
  UrlInspectionResult,
  IndexCheckStatus,
} from "../types";
import * as jose from 'jose';

/**
 * Exchanges JSON credentials for an Access Token with BOTH Indexing and Webmasters scopes.
 */
export const getAutoAccessToken = async (credentials: GSCCredentials): Promise<string> => {
  if (!credentials.private_key || !credentials.client_email) {
    throw new Error("Incomplete JSON credentials");
  }

  try {
    const pkcs8 = credentials.private_key;
    const key = await jose.importPKCS8(pkcs8, 'RS256');

    const now = Math.floor(Date.now() / 1000);
    const iat = now - 60;
    const exp = iat + 3600;

    const jwt = await new jose.SignJWT({
      // Includes both Indexing API and Search Console (Analytics + URL Inspection) scopes
      scope: 'https://www.googleapis.com/auth/indexing https://www.googleapis.com/auth/webmasters.readonly'
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuedAt(iat)
      .setIssuer(credentials.client_email)
      .setAudience('https://oauth2.googleapis.com/token')
      .setExpirationTime(exp)
      .sign(key);

    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt
      })
    });

    const data = await response.json();
    if (!response.ok) {
      const errorMsg = data.error_description || data.error || "Token exchange failed";
      throw new Error(errorMsg);
    }

    return data.access_token;
  } catch (error: any) {
    console.error("Token Exchange Error:", error);
    throw error;
  }
};

/**
 * Derives a valid Search Console property URL when the user hasn't explicitly configured one.
 */
export const inferSiteUrl = (targetUrl: string, preferredSiteUrl?: string): string => {
  const trimmed = preferredSiteUrl?.trim();
  if (trimmed) return trimmed;
  try {
    const parsed = new URL(targetUrl);
    return `${parsed.origin}/`;
  } catch {
    return '';
  }
};

/**
 * Inspects a URL via Google Search Console URL Inspection API to determine if it is indexed or not.
 */
export const inspectUrlIndexStatus = async (
  url: string,
  siteUrl: string,
  credentials: GSCCredentials | null
): Promise<UrlInspectionResult> => {
  const checkedAt = new Date().toISOString();
  const resolvedSiteUrl = inferSiteUrl(url, siteUrl);

  if (!credentials?.access_token) {
    return {
      indexStatus: IndexCheckStatus.UNKNOWN,
      checkedAt,
      siteUrl: resolvedSiteUrl,
      error: {
        code: 401,
        message: 'No Access Token. Connect your Service Account in Settings first.',
        status: 'UNAUTHENTICATED',
      },
    };
  }

  if (!resolvedSiteUrl) {
    return {
      indexStatus: IndexCheckStatus.UNKNOWN,
      checkedAt,
      siteUrl: '',
      error: {
        code: 400,
        message: 'Please provide a valid URL and Search Console Site Property (e.g., https://example.com/ or sc-domain:example.com).',
        status: 'INVALID_ARGUMENT',
      },
    };
  }

  try {
    const endpoint = 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${credentials.access_token}`,
      },
      body: JSON.stringify({
        inspectionUrl: url.trim(),
        siteUrl: resolvedSiteUrl,
        languageCode: 'en-US',
      }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        indexStatus: IndexCheckStatus.UNKNOWN,
        checkedAt,
        siteUrl: resolvedSiteUrl,
        error: {
          code: data.error?.code || response.status,
          message:
            data.error?.message ||
            'URL Inspection failed. Verify your Site Property (https://domain.com/ or sc-domain:domain.com) and Service Account permissions.',
          status: data.error?.status || 'ERROR',
        },
      };
    }

    const indexResult = data.inspectionResult?.indexStatusResult || {};
    const verdict: string = indexResult.verdict || 'VERDICT_UNSPECIFIED';
    let indexStatus = IndexCheckStatus.UNKNOWN;
    if (verdict === 'PASS') {
      indexStatus = IndexCheckStatus.INDEXED;
    } else if (verdict === 'NEUTRAL' || verdict === 'FAIL') {
      indexStatus = IndexCheckStatus.NOT_INDEXED;
    }

    return {
      indexStatus,
      verdict,
      coverageState: indexResult.coverageState,
      indexingState: indexResult.indexingState,
      robotsTxtState: indexResult.robotsTxtState,
      lastCrawlTime: indexResult.lastCrawlTime,
      googleCanonical: indexResult.googleCanonical,
      inspectionLink: data.inspectionResult?.inspectionResultLink,
      checkedAt,
      siteUrl: resolvedSiteUrl,
    };
  } catch (error: any) {
    return {
      indexStatus: IndexCheckStatus.UNKNOWN,
      checkedAt,
      siteUrl: resolvedSiteUrl,
      error: {
        code: 500,
        message: error?.message || 'Network error while inspecting URL.',
        status: 'CLIENT_ERROR',
      },
    };
  }
};

/**
 * Fetches search performance data (keywords, clicks, impressions)
 */
export const fetchSearchPerformance = async (
  siteUrl: string,
  credentials: GSCCredentials | null,
  days: number = 30
): Promise<SearchPerformanceData> => {
  if (!credentials?.access_token) throw new Error("No Access Token available");

  const today = new Date();
  const startDate = new Date();
  startDate.setDate(today.getDate() - days);

  const formattedEnd = today.toISOString().split('T')[0];
  const formattedStart = startDate.toISOString().split('T')[0];

  // Note: siteUrl must include protocol (e.g., sc-domain:example.com or https://example.com/)
  const encodedSiteUrl = encodeURIComponent(siteUrl);
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodedSiteUrl}/searchAnalytics/query`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${credentials.access_token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      startDate: formattedStart,
      endDate: formattedEnd,
      dimensions: ['query'],
      rowLimit: 25
    })
  });

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error?.message || "Failed to fetch performance data");
  }

  return await response.json();
};

export const checkApiHealth = async (credentials: GSCCredentials | null): Promise<boolean> => {
  if (!credentials?.access_token) return false;
  try {
    const response = await fetch(`https://indexing.googleapis.com/v3/urlNotifications/metadata?url=https://example.com`, {
      headers: { 'Authorization': `Bearer ${credentials.access_token}` }
    });
    return response.status !== 401 && response.status !== 403;
  } catch {
    return false;
  }
};

export const submitToGSC = async (
  url: string,
  type: NotificationType = NotificationType.URL_UPDATED,
  credentials: GSCCredentials | null
): Promise<GSCResponse> => {
  if (!credentials || !credentials.access_token) {
    return { error: { code: 401, message: 'No Access Token.', status: 'UNAUTHENTICATED' } };
  }

  try {
    const endpoint = 'https://indexing.googleapis.com/v3/urlNotifications:publish';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${credentials.access_token}`,
      },
      body: JSON.stringify({ url, type })
    });

    const data = await response.json();
    if (!response.ok) {
      return {
        error: {
          code: data.error?.code || response.status,
          message: data.error?.message || 'API Error from Google',
          status: data.error?.status || 'ERROR'
        }
      };
    }
    return data as GSCResponse;
  } catch (error: any) {
    return { error: { code: 500, message: error.message || 'Network error.', status: 'CLIENT_ERROR' } };
  }
};
