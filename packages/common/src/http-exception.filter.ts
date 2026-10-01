import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { HEADERS } from './constants';

const DEFAULT_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'TOO_MANY_REQUESTS',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ExceptionFilter');

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  catch(exception: any, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse();
    const req = http.getRequest();

    let statusCode: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errorCode = 'INTERNAL_ERROR';

    if (typeof exception?.getStatus === 'function') {
      statusCode = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
        errorCode = DEFAULT_CODES[statusCode] ?? 'ERROR';
      } else {
        message = Array.isArray(body.message) ? body.message.join('; ') : (body.message ?? message);
        errorCode =
          body.errorCode ?? (statusCode === 400 ? 'VALIDATION_ERROR' : (DEFAULT_CODES[statusCode] ?? 'ERROR'));
      }
    } else if (exception?.code === 'P2002') {
      statusCode = HttpStatus.CONFLICT;
      message = 'Resource already exists';
      errorCode = 'CONFLICT';
    } else if (exception?.code === 'P2025') {
      statusCode = HttpStatus.NOT_FOUND;
      message = 'Resource not found';
      errorCode = 'NOT_FOUND';
    } else {
      this.logger.error(exception?.stack ?? String(exception));
    }

    res.status(statusCode).json({
      success: false,
      statusCode,
      message,
      errorCode,
      requestId: req.headers?.[HEADERS.REQUEST_ID],
    });
  }
}