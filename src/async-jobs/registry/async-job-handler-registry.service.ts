import { Injectable } from '@nestjs/common';
import type { AsyncJobHandler } from '../handlers/async-job-handler';

@Injectable()
export class AsyncJobHandlerRegistry {
  private readonly handlers = new Map<string, AsyncJobHandler>();

  register(handler: AsyncJobHandler): void {
    if (this.handlers.has(handler.kind)) {
      throw new Error(
        `Async job handler already registered for kind "${handler.kind}"`,
      );
    }
    this.handlers.set(handler.kind, handler);
  }

  get(kind: string): AsyncJobHandler | undefined {
    return this.handlers.get(kind);
  }

  kinds(): string[] {
    return [...this.handlers.keys()].sort();
  }
}
