import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Rejects browser state-changing requests from origins outside the allowlist.
 * Requests without an Origin header (CLI, server-to-server, tests) are allowed;
 * cookie-authenticated browser requests always carry Origin.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();

    if (SAFE_METHODS.has(request.method.toUpperCase())) {
      return true;
    }

    const origin = request.headers.origin;

    if (!origin) {
      return true;
    }

    const allowed = (this.config.get<string>('CORS_ORIGINS') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);

    if (allowed.includes(this.normalize(origin))) {
      return true;
    }

    throw new ForbiddenException('Request origin is not allowed');
  }

  private normalize(origin: string): string {
    try {
      return new URL(origin).origin;
    } catch {
      return origin;
    }
  }
}
