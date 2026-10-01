import { HttpException } from '@nestjs/common';

/** Business error with a stable machine-readable errorCode. */
export class AppException extends HttpException {
  constructor(
    public readonly errorCode: string,
    message: string,
    status: number,
  ) {
    super({ message, errorCode }, status);
  }
}