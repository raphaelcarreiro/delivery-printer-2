import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useActiveRestaurantPreference } from '../useActiveRestaurantPreference';

describe('useActiveRestaurantPreference', () => {
  beforeEach(() => {
    vi.mocked(window.electron.activeRestaurant).mockReset().mockResolvedValue(null);
    vi.mocked(window.electron.setActiveRestaurant).mockReset().mockResolvedValue(undefined);
    vi.mocked(window.electron.log).mockClear();
  });

  it('reads the saved store when it mounts', async () => {
    vi.mocked(window.electron.activeRestaurant).mockResolvedValue('uuid-2');

    const { result } = renderHook(() => useActiveRestaurantPreference());

    expect(result.current.loaded).toBe(false);
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.uuid).toBe('uuid-2');
    expect(window.electron.activeRestaurant).toHaveBeenCalledTimes(1);
  });

  it('is loaded with no store when nobody ever chose', async () => {
    const { result } = renderHook(() => useActiveRestaurantPreference());

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.uuid).toBeNull();
  });

  it('resolves to null, logs and does not throw when the read rejects', async () => {
    vi.mocked(window.electron.activeRestaurant).mockRejectedValue(new Error('boom'));

    const { result } = renderHook(() => useActiveRestaurantPreference());

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.uuid).toBeNull();
    expect(window.electron.log).toHaveBeenCalledWith('error', 'read active restaurant failed', expect.anything());
  });

  it('save writes through the channel and adopts the value once it is written', async () => {
    const { result } = renderHook(() => useActiveRestaurantPreference());
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.save('uuid-3');
    });

    expect(window.electron.setActiveRestaurant).toHaveBeenCalledTimes(1);
    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith('uuid-3');
    expect(result.current.uuid).toBe('uuid-3');
  });

  it('save keeps the old value and rejects when the write fails', async () => {
    vi.mocked(window.electron.activeRestaurant).mockResolvedValue('uuid-1');
    vi.mocked(window.electron.setActiveRestaurant).mockRejectedValue(new Error('disk'));
    const { result } = renderHook(() => useActiveRestaurantPreference());
    await waitFor(() => expect(result.current.uuid).toBe('uuid-1'));

    await act(async () => {
      await expect(result.current.save('uuid-3')).rejects.toThrow('disk');
    });

    expect(result.current.uuid).toBe('uuid-1');
  });

  it('clear writes null through the channel', async () => {
    vi.mocked(window.electron.activeRestaurant).mockResolvedValue('uuid-1');
    const { result } = renderHook(() => useActiveRestaurantPreference());
    await waitFor(() => expect(result.current.uuid).toBe('uuid-1'));

    await act(async () => {
      await result.current.clear();
    });

    expect(window.electron.setActiveRestaurant).toHaveBeenCalledWith(null);
    expect(result.current.uuid).toBeNull();
  });

  it('two readers mounted together see the same choice after a save (the gate and the Store section)', async () => {
    vi.mocked(window.electron.activeRestaurant).mockResolvedValue('uuid-1');
    const gate = renderHook(() => useActiveRestaurantPreference());
    const section = renderHook(() => useActiveRestaurantPreference());
    await waitFor(() => expect(section.result.current.uuid).toBe('uuid-1'));

    await act(async () => {
      await section.result.current.save('uuid-2');
    });

    expect(gate.result.current.uuid).toBe('uuid-2');
    expect(section.result.current.uuid).toBe('uuid-2');
    expect(window.electron.activeRestaurant).toHaveBeenCalledTimes(1);
  });
});
