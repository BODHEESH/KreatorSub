import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import type { AppRequest } from './context.js';

/** An expected failure with a stable code and a message that is safe to show. */
export class AppError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message, status);
  }
}
export const notFound = (what = 'That page') => new AppError(404, 'NOT_FOUND', `${what} was not found`);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const forbidden = (message = 'You do not have access to this', code = 'FORBIDDEN') =>
  new AppError(403, code, message);

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<AppRequest>();
    const res = http.getResponse<Response>();
    if (res.headersSent) return void res.end();
    let status = 500;
    let code = 'INTERNAL';
    let message = 'Something went wrong on our side. Try again.';
    let fields: Record<string, string> | undefined;
    if (e instanceof AppError) {
      ({ code, message, fields } = e);
      status = e.getStatus();
    } else if (e instanceof HttpException) {
      status = e.getStatus();
      code = status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST';
      message = status === 404 ? 'That page was not found' : 'The request was not valid';
    } else if ((e as { type?: string })?.type === 'entity.too.large')
      [status, code, message] = [413, 'TOO_LARGE', 'That is too large'];
    else if ((e as { type?: string })?.type === 'entity.parse.failed')
      [status, code, message] = [400, 'BAD_REQUEST', 'The request was not valid JSON'];
    if (status >= 500) {
      console.error(
        JSON.stringify({
          level: 'error',
          correlationId: req.correlationId,
          path: req.path,
          error: (e as Error)?.stack ?? String(e),
        }),
      );
    }
    res.status(status).json({ error: { code, message, fields, correlationId: req.correlationId } });
  }
}
