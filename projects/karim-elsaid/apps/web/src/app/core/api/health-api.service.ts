import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';
import { ApiSuccessResponse, HealthReadiness } from './api.models';

@Injectable({ providedIn: 'root' })
export class HealthApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  getReadiness(): Observable<HealthReadiness> {
    return this.http
      .get<ApiSuccessResponse<HealthReadiness>>(`${this.baseUrl}/health/ready`)
      .pipe(map((response) => response.data));
  }
}
