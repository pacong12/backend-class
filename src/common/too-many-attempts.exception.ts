import { HttpException, HttpStatus } from '@nestjs/common';

/** 429 yang membawa lama tunggu; ProblemDetailsFilter mengirimnya sebagai header Retry-After (RFC 9110 §10.2.3). */
export class TooManyAttemptsException extends HttpException {
  constructor(
    readonly retryAfterSeconds: number,
    message = 'Terlalu banyak percobaan. Coba lagi nanti.',
  ) {
    super(message, HttpStatus.TOO_MANY_REQUESTS);
  }
}
