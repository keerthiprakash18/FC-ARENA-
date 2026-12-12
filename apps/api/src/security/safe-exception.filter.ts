import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { Request, Response } from 'express';
import { REQUEST_ID_HEADER } from './request-correlation.js';
import { PublicServiceUnavailableException } from './public-service-unavailable.exception.js';

@Catch()
export class SafeExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(SafeExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const request = host.switchToHttp().getRequest<Request | undefined>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500) {
      // Provider/database errors may include credentials, SQL or request bodies.
      // Never serialize the exception or its cause/stack to logs or responses.
      const requestId = response.locals?.requestId
        ?? request?.get?.(REQUEST_ID_HEADER)
        ?? 'unknown';
      const rawPath = request?.originalUrl ?? request?.url;
      const safePath = rawPath ? rawPath.split('?')[0] : undefined;
      this.logger.error(JSON.stringify({
        event: 'api_request_failed',
        requestId,
        method: request?.method,
        path: safePath ?? rawPath,
        status,
      }));
      // Handled feature-unavailable 503 responses (e.g. unconfigured push/OCR)
      // are intentional client feedback, not unexpected server crashes.
      if (!(exception instanceof PublicServiceUnavailableException) && Sentry.isInitialized()) {
        Sentry.withScope((scope) => {
          scope.setTag('requestId', String(requestId));
          if (request?.method) {
            scope.setTag('http.method', request.method);
          }
          if (safePath) {
            scope.setExtra('path', safePath);
          }
          Sentry.captureException(exception);
        });
      }
      response.status(status).json(exception instanceof PublicServiceUnavailableException ? exception.getResponse() : {
        success: false, data: null,
        error: { code: 'SERVICE_UNAVAILABLE', message: 'Unable to complete this request right now. Please try again.' },
      });
      return;
    }
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      response.status(status).json(typeof body === 'string' ? { statusCode: status, message: body } : body);
    }
  }
}
