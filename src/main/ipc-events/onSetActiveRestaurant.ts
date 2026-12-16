import { describeError } from 'shared/describeError';
import { logger } from '../logger';
import { writeActiveRestaurantUuid } from '../uiPreferences';

// The renderer is untyped at runtime, so the value is checked here: a string or null, nothing else.
export function onSetActiveRestaurant(_event: unknown, uuid: unknown): void {
  if (uuid !== null && (typeof uuid !== 'string' || uuid === '')) {
    logger.warn('preferences: the renderer asked to save an invalid active restaurant', { uuid: String(uuid) });
    throw new Error('invalid active restaurant');
  }

  try {
    writeActiveRestaurantUuid(uuid);
  } catch (err: unknown) {
    logger.error('preferences: could not save the active restaurant', describeError(err));
    throw err;
  }
}
