import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const request = host.switchToHttp().getRequest<Request>();
    const response = host.switchToHttp().getResponse<Response>();

    if (response.headersSent) {
      response.end();
      return;
    }

    const statusCode = exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
    const payload = exception instanceof HttpException ? exception.getResponse() : undefined;
    const body = typeof payload === 'string' ? { message: payload } : payload;
    const publicError = statusCode < 500 || statusCode === HttpStatus.SERVICE_UNAVAILABLE;

    if (!publicError) {
      this.logger.error(`${request.method} ${request.path} returned ${statusCode}`);
    }

    response.status(statusCode).json({
      error: {
        ...(publicError ? body : { message: 'Internal server error' }),
        statusCode,
        path: request.path,
      },
    });
  }
}
