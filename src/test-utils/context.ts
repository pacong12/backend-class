import type { ExecutionContext } from '@nestjs/common';

/** ExecutionContext tiruan untuk menguji guard. */
export function httpContext(req: Record<string, any>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => () => undefined,
    getClass: () => class {},
  } as unknown as ExecutionContext;
}
