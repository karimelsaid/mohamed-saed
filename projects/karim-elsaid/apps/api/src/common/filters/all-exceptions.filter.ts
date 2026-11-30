import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { ApiErrorResponse } from '../interfaces/api-response.interface.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const requestId = (request as Request & { id?: string }).id;

    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    const message =
      exception instanceof HttpException
        ? this.extractMessage(exception)
        : 'An unexpected error occurred';

    const errors = exception instanceof HttpException ? this.extractErrors(exception) : [];

    const details = exception instanceof HttpException ? this.extractDetails(exception) : undefined;

    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        exception instanceof Error ? exception.message : 'Unknown exception',
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const body: ApiErrorResponse = {
      success: false,
      message,
      code: this.toErrorCode(status),
      errors,
      ...(details === undefined ? {} : { details }),
      requestId,
    };

    response.status(status).json(body);
  }

  private extractMessage(exception: HttpException): string {
    const payload = exception.getResponse();

    if (typeof payload === 'string') {
      return payload;
    }

    if (typeof payload === 'object' && payload !== null) {
      const message = (payload as { message?: unknown }).message;

      if (typeof message === 'string') {
        return message;
      }
    }

    return exception.message;
  }

  private extractErrors(exception: HttpException): string[] {
    const payload = exception.getResponse();

    if (typeof payload === 'object' && payload !== null) {
      const message = (payload as { message?: unknown }).message;

      if (Array.isArray(message)) {
        return message.filter((item): item is string => typeof item === 'string');
      }
    }

    return [];
  }

  private extractDetails(exception: HttpException): unknown {
    const payload = exception.getResponse();

    if (typeof payload === 'object' && payload !== null) {
      return (payload as { details?: unknown }).details;
    }

    return undefined;
  }

  private toErrorCode(status: number): string {
    const codes: Record<number, string> = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      422: 'UNPROCESSABLE_ENTITY',
      429: 'RATE_LIMITED',
      503: 'SERVICE_UNAVAILABLE',
    };

    return codes[status] ?? 'INTERNAL_ERROR';
  }
}
