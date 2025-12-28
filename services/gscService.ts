
import { GSCResponse, NotificationType, GSCCredentials } from "../types";
import * as jose from 'jose';

/**
 * Exchanges the Service Account JSON credentials for a short-lived Access Token.
 * Note: This might fail in some browsers due to CORS restrictions on googleapis.com/token.
 */
export const getAutoAccessToken = async (credentials: GSCCredentials): Promise<string> => {
  if (!credentials.private_key || !credentials.client_email) {
    throw new Error("Incomplete JSON credentials");
  }

  try {
    const pkcs8 = credentials.private_key;
    const key = await jose.importPKCS8(pkcs8, 'RS256');

    const jwt = await new jose.SignJWT({
      scope: 'https://www.googleapis.com/auth/indexing'
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuedAt()
      .setIssuer(credentials.client_email)
      .setAudience('https://oauth2.googleapis.com/token')
      .setExpirationTime('1h')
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
    if (!response.ok) throw new Error(data.error_description || data.error || "Token exchange failed");
    
    return data.access_token;
  } catch (error: any) {
    console.error("Token Exchange Error:", error);
    throw error;
  }
};

export const submitToGSC = async (
  url: string, 
  type: NotificationType = NotificationType.URL_UPDATED,
  credentials: GSCCredentials | null
): Promise<GSCResponse> => {
  if (!credentials || !credentials.access_token) {
    return {
      error: {
        code: 401,
        message: 'No Access Token. Please provide a token in Settings or try Auto-Generate.',
        status: 'UNAUTHENTICATED'
      }
    };
  }

  try {
    const endpoint = 'https://indexing.googleapis.com/v3/urlNotifications:publish';
    
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${credentials.access_token}`, 
      },
      body: JSON.stringify({
        url: url,
        type: type
      })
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
    return {
      error: {
        code: 500,
        message: error.message || 'Network error (Check CORS or Internet).',
        status: 'CLIENT_ERROR'
      }
    };
  }
};
