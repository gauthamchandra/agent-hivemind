import { expect, test } from 'bun:test';
import { AskNotAccepted } from '@/domain/human-channel.ts';
import { requireHumanAskId } from '@/domain/ids.ts';

const attemptId = requireHumanAskId('hask_01ARZ3NDEKTSV4RRFFQ69G5FAV');

test('a failure code that is not a code is not stored on the error', () => {
  const address = 'https://people.example/ask';
  const error = new AskNotAccepted(attemptId, address);

  expect(error.failureCode).toBe('unknown');
  expect(error.message).toBe(`Human ask ${attemptId} was not accepted (unknown).`);
  expect(error.message).not.toContain(address);
});
