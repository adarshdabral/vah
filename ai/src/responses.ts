export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_ERROR'
  | 'INGESTION_ERROR'
  | 'NO_DATASETS'
  | 'DATASET_NOT_FOUND'
  | 'INVALID_ANALYTICS_QUERY'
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
