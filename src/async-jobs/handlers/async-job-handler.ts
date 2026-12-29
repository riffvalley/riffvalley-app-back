export type AsyncJobItemContext = {
  jobId: string;
  kind: string;
  jobPayload: Record<string, unknown>;
  itemId: string;
  inputIndex: number;
  itemPayload: Record<string, unknown>;
  attemptCount: number;
  workerId: string;
};

export interface AsyncJobHandler {
  readonly kind: string;
  handleItem(context: AsyncJobItemContext): Promise<void>;
}

export class AsyncJobTerminalError extends Error {
  readonly terminal = true as const;

  constructor(message: string) {
    super(message);
    this.name = 'AsyncJobTerminalError';
  }
}

export function isTerminalAsyncJobError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'terminal' in error &&
    (error as { terminal?: unknown }).terminal === true
  );
}
