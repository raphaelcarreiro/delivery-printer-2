import { describe, expect, it } from 'vitest';
import { hasStoreToChoose, resolveStoreChoice } from '../storeDecision';
import { AccountRestaurant } from 'renderer/types/accountRestaurant';

function store(uuid: string, active = false): AccountRestaurant {
  return {
    uuid,
    name: uuid,
    alias: null,
    image: null,
    rule: 'admin-admin',
    profile: null,
    is_active_view: active,
    is_root: false,
  };
}

const TWO = [store('a', true), store('b')];

describe('resolveStoreChoice', () => {
  it.each([null, 'a', 'zzz'])('is ready with a single store whatever is saved (%s)', saved => {
    expect(resolveStoreChoice([store('a', true)], saved)).toEqual({ kind: 'ready', uuid: 'a' });
  });

  it('is ready on an empty list, so a truncated body does not lock the PDV', () => {
    expect(resolveStoreChoice([], null)).toEqual({ kind: 'ready', uuid: null });
  });

  it('asks to choose with two stores and nothing saved', () => {
    expect(resolveStoreChoice(TWO, null)).toEqual({ kind: 'choose', discardSaved: false });
  });

  it('asks to choose and discards a saved store that left the list', () => {
    expect(resolveStoreChoice(TWO, 'gone')).toEqual({ kind: 'choose', discardSaved: true });
  });

  it('is ready when the saved store is already the active view', () => {
    expect(resolveStoreChoice(TWO, 'a')).toEqual({ kind: 'ready', uuid: 'a' });
  });

  it('switches when the saved store is in the list but is not the active view', () => {
    expect(resolveStoreChoice(TWO, 'b')).toEqual({ kind: 'switch', uuid: 'b' });
  });

  it('only has something to choose from two stores up', () => {
    expect(hasStoreToChoose([])).toBe(false);
    expect(hasStoreToChoose([store('a')])).toBe(false);
    expect(hasStoreToChoose(TWO)).toBe(true);
  });
});
