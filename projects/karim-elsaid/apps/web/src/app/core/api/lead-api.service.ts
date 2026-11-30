import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';
import { ApiSuccessResponse } from './api.models';
import { LeadSubmission, LeadSubmissionResult } from './content.models';

@Injectable({ providedIn: 'root' })
export class LeadApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  submit(payload: LeadSubmission): Observable<LeadSubmissionResult> {
    return this.http
      .post<ApiSuccessResponse<LeadSubmissionResult>>(
        `${this.baseUrl}/public/project-requests`,
        payload,
      )
      .pipe(map((response) => response.data));
  }
}
