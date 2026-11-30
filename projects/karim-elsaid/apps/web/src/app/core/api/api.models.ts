export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  message: string;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  code: string;
  errors: string[];
  requestId?: string;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface HealthReadiness {
  status: 'ok';
  database: {
    status: 'up' | 'down';
    latencyMs: number;
  };
  timestamp: string;
}
