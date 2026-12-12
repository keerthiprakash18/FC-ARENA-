import { BadRequestException, InternalServerErrorException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const { isInitialized, captureException } = vi.hoisted(() => ({
  isInitialized: vi.fn(() => true),
  captureException: vi.fn(),
}));

vi.mock('@sentry/nestjs', () => ({
  isInitialized,
  captureException,
  withScope: (cb: (scope: { setTag: () => void; setExtra: () => void }) => void) =>
    cb({ setTag: vi.fn(), setExtra: vi.fn() }),
}));

import { SafeExceptionFilter } from './safe-exception.filter.js';
import { PublicServiceUnavailableException } from './public-service-unavailable.exception.js';

describe('Safe API errors', () => {
  it('preserves fixed, actionable OCR availability errors without reporting expected 503s to Sentry', () => {
    captureException.mockClear();
    const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    new SafeExceptionFilter().catch(new PublicServiceUnavailableException('OCR_STORAGE_UNAVAILABLE'), {
      switchToHttp: () => ({ getResponse: () => response, getRequest: () => undefined }),
    } as never);
    expect(response.status).toHaveBeenCalledWith(503);
    expect(captureException).not.toHaveBeenCalled();
    expect(response.json).toHaveBeenCalledWith({ success: false, data: null, error: {
      code: 'OCR_STORAGE_UNAVAILABLE',
      message: expect.stringContaining('enter the scores manually'),
    } });
  });
  it.each([new Error('private-provider-value'), new InternalServerErrorException('private-provider-value')])('masks internal errors', (error) => {
    captureException.mockClear();
    const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    new SafeExceptionFilter().catch(error, { switchToHttp: () => ({ getResponse: () => response, getRequest: () => undefined }) } as never);
    expect(response.status).toHaveBeenCalledWith(500);
    expect(captureException).toHaveBeenCalledOnce();
    expect(JSON.stringify(response.json.mock.calls)).not.toContain('private-provider-value');
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ error: expect.objectContaining({ code: 'SERVICE_UNAVAILABLE' }) }));
  });
  it('preserves actionable DTO validation responses', () => {
    const response = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const body = { error: { code: 'VALIDATION_ERROR', message: 'Invalid input' } };
    new SafeExceptionFilter().catch(new BadRequestException(body), { switchToHttp: () => ({ getResponse: () => response, getRequest: () => undefined }) } as never);
    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith(body);
  });

  it('logs a structured error with the request correlation ID', () => {
    const response = {
      locals: { requestId: 'req-42' },
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const loggerError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    new SafeExceptionFilter().catch(new Error('private-provider-value'), {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({ method: 'GET', originalUrl: '/api/private' }),
      }),
    } as never);

    const [message] = loggerError.mock.calls[0] ?? [];
    expect(JSON.parse(String(message))).toEqual({
      event: 'api_request_failed',
      requestId: 'req-42',
      method: 'GET',
      path: '/api/private',
      status: 500,
    });
    loggerError.mockRestore();
  });
});
