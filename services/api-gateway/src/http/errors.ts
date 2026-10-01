import type { Request, Response } from 'express';

export function sendError(req: Request, res: Response, statusCode: number, errorCode: string, message: string) {
  res.status(statusCode).json({
    success: false,
    statusCode,
    message,
    errorCode,
    requestId: req.headers['x-request-id'],
  });
}