import {
  AsyncJobTerminalError,
  isTerminalAsyncJobError,
  type AsyncJobHandler,
} from '../handlers/async-job-handler';
import { AsyncJobHandlerRegistry } from '../registry/async-job-handler-registry.service';

function createHandler(kind: string): AsyncJobHandler {
  return {
    kind,
    handleItem: jest.fn(),
  };
}

describe('AsyncJobHandlerRegistry', () => {
  it('registers and resolves handlers by kind', () => {
    const registry = new AsyncJobHandlerRegistry();
    const handler = createHandler('import-concerts');

    registry.register(handler);

    expect(registry.get('import-concerts')).toBe(handler);
    expect(registry.get('unknown')).toBeUndefined();
    expect(registry.kinds()).toEqual(['import-concerts']);
  });

  it('sorts registered kinds', () => {
    const registry = new AsyncJobHandlerRegistry();
    registry.register(createHandler('b-kind'));
    registry.register(createHandler('a-kind'));

    expect(registry.kinds()).toEqual(['a-kind', 'b-kind']);
  });

  it('rejects a duplicate kind registration', () => {
    const registry = new AsyncJobHandlerRegistry();
    registry.register(createHandler('import-concerts'));

    expect(() => registry.register(createHandler('import-concerts'))).toThrow(
      'already registered',
    );
  });
});

describe('isTerminalAsyncJobError', () => {
  it('classifies terminal errors explicitly marked by handlers', () => {
    expect(isTerminalAsyncJobError(new AsyncJobTerminalError('bad'))).toBe(
      true,
    );
    expect(new AsyncJobTerminalError('bad').name).toBe('AsyncJobTerminalError');
  });

  it('treats regular errors as retryable', () => {
    expect(isTerminalAsyncJobError(new Error('timeout'))).toBe(false);
    expect(isTerminalAsyncJobError('timeout')).toBe(false);
    expect(isTerminalAsyncJobError(null)).toBe(false);
    expect(isTerminalAsyncJobError({ terminal: 'yes' })).toBe(false);
  });
});
