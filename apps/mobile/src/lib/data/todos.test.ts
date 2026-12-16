// setTodoDone tells its caller whether the write went through, so a caller
// such as the Today widget's Mark done never says "done" for a failed write.
import { setTodoDone } from './todos';

const mockCoreSetTodoDone = jest.fn();
jest.mock('@cisa/core', () => ({
  setTodoDone: (...args: unknown[]) => mockCoreSetTodoDone(...args),
}));
jest.mock('../firebase', () => ({
  db: {},
  handleFirestoreError: jest.fn(),
  OperationType: { CREATE: 'CREATE', UPDATE: 'UPDATE', DELETE: 'DELETE' },
  sendNotification: jest.fn(),
}));

import { handleFirestoreError } from '../firebase';

beforeEach(() => jest.clearAllMocks());

describe('setTodoDone', () => {
  it('is true once the write has gone through', async () => {
    mockCoreSetTodoDone.mockResolvedValue(undefined);

    await expect(setTodoDone('t1', true)).resolves.toBe(true);
    expect(mockCoreSetTodoDone).toHaveBeenCalledWith({}, 't1', true, undefined, expect.any(Function));
  });

  it('is false, and reports the error, when the write fails', async () => {
    const error = new Error('permission-denied');
    mockCoreSetTodoDone.mockRejectedValue(error);

    await expect(setTodoDone('t1', true)).resolves.toBe(false);
    expect(handleFirestoreError).toHaveBeenCalledWith(error, 'UPDATE', 'tasks', { rethrow: false });
  });
});
