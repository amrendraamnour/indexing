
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

export interface GSCResponse {
  url?: string;
  latestUpdate?: {
    url?: string;
    type?: string;
    notifyTime?: string;
  };
  error?: {
    code: number;
    message: string;
    status: string;
  };
}

export interface GSCCredentials {
  client_email?: string;
  private_key?: string;
  project_id?: string;
  access_token?: string; // Users can provide a temporary access token for browser-side calls
}

export interface IndexingRequest {
  id: string;
  url: string;
  status: IndexingStatus;
  timestamp: number;
  type: NotificationType;
  lastResponse?: GSCResponse;
}
