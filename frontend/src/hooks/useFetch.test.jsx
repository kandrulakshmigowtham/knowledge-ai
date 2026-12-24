import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useFetch } from './useFetch.js';

afterEach(() => vi.useRealTimers());

describe('useFetch', () => {
  it('is loading, then returns the data', async () => {
    const fetcher = vi.fn().mockResolvedValue({ n: 1 });

    const { result } = renderHook(() => useFetch(fetcher, 'a'));
    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual({ n: 1 });
    expect(result.current.error).toBeNull();
  });

  it('reports an error and has no data', async () => {
    const failure = new Error('nope');
    const { result } = renderHook(() => useFetch(() => Promise.reject(failure), 'a'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe(failure);
    expect(result.current.data).toBeNull();
  });

  it('loads again when the key changes and shows loading in between', async () => {
    const fetcher = vi.fn((value) => Promise.resolve(value));
    const { result, rerender } = renderHook(({ key }) => useFetch(() => fetcher(key), key), {
      initialProps: { key: 'one' },
    });
    await waitFor(() => expect(result.current.data).toBe('one'));

    rerender({ key: 'two' });
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeNull();

    await waitFor(() => expect(result.current.data).toBe('two'));
  });

  it('ignores a slow answer for a key that is no longer wanted', async () => {
    let finishFirst;
    const fetcher = vi.fn((value) =>
      value === 'first' ? new Promise((resolve) => (finishFirst = () => resolve('first'))) : Promise.resolve('second')
    );
    const { result, rerender } = renderHook(({ key }) => useFetch(() => fetcher(key), key), {
      initialProps: { key: 'first' },
    });

    rerender({ key: 'second' });
    await waitFor(() => expect(result.current.data).toBe('second'));

    await act(async () => finishFirst());

    expect(result.current.data).toBe('second');
  });

  it('reloads on request', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');
    const { result } = renderHook(() => useFetch(fetcher, 'a'));
    await waitFor(() => expect(result.current.data).toBe('old'));

    act(() => result.current.reload());

    await waitFor(() => expect(result.current.data).toBe('new'));
  });

  it('keeps the last good data when a reload fails', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('good').mockRejectedValueOnce(new Error('down'));
    const { result } = renderHook(() => useFetch(fetcher, 'a'));
    await waitFor(() => expect(result.current.data).toBe('good'));

    act(() => result.current.reload());

    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.data).toBe('good');
  });

  describe('polling', () => {
    it('reloads on a timer while shouldPoll says so, then stops', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const answers = [{ busy: true }, { busy: true }, { busy: false }];
      const fetcher = vi.fn(() => Promise.resolve(answers.shift()));

      const { result } = renderHook(() => useFetch(fetcher, 'a', { shouldPoll: (d) => d.busy, pollMs: 1000 }));
      await waitFor(() => expect(result.current.data).toEqual({ busy: true }));

      await act(() => vi.advanceTimersByTimeAsync(1000));
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      await waitFor(() => expect(result.current.data).toEqual({ busy: false }));

      await act(() => vi.advanceTimersByTimeAsync(10000));
      expect(fetcher).toHaveBeenCalledTimes(3);
    });

    it('does not poll when shouldPoll is not given', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const fetcher = vi.fn().mockResolvedValue('x');
      const { result } = renderHook(() => useFetch(fetcher, 'a'));
      await waitFor(() => expect(result.current.data).toBe('x'));

      await act(() => vi.advanceTimersByTimeAsync(20000));

      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('keeps polling after a failed reload, so it recovers by itself', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce({ busy: true })
        .mockRejectedValueOnce(new Error('blip'))
        .mockResolvedValueOnce({ busy: false });
      const { result } = renderHook(() => useFetch(fetcher, 'a', { shouldPoll: (d) => d.busy, pollMs: 1000 }));
      await waitFor(() => expect(result.current.data).toEqual({ busy: true }));

      await act(() => vi.advanceTimersByTimeAsync(1000));
      await waitFor(() => expect(result.current.error).not.toBeNull());
      await act(() => vi.advanceTimersByTimeAsync(1000));

      await waitFor(() => expect(result.current.data).toEqual({ busy: false }));
      expect(result.current.error).toBeNull();
    });

    it('stops polling when the screen is closed', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const fetcher = vi.fn().mockResolvedValue({ busy: true });
      const { result, unmount } = renderHook(() => useFetch(fetcher, 'a', { shouldPoll: () => true, pollMs: 1000 }));
      await waitFor(() => expect(result.current.data).not.toBeNull());

      unmount();
      await vi.advanceTimersByTimeAsync(10000);

      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  });
});
