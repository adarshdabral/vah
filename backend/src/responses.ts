export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'STALE_DATASET'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'INGESTION_ERROR'
  | 'INTERNAL_ERROR';

export type ApiError = {
  code: ErrorCode;
  message: string;
  details?: unknown;
};

export function success<T>(requestId: string, data: T) {
  return { requestId, data };
}

export function failure(requestId: string, error: ApiError) {
  return { requestId, error };
}
