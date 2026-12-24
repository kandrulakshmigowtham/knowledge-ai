import { useCallback, useEffect, useRef, useState } from 'react';

// Loads data with `fetcher` whenever `key` changes.
//
//   key          a string that identifies the request; change it to load something else
//   shouldPoll   (data) => boolean. While it returns true the data is reloaded every
//                `pollMs`, quietly, without showing the loading state again.
//
// Returns { data, error, loading, reload }.
//   - `loading` is true only until the first result for the current key arrives.
//   - When a reload fails, the last good data is kept and `error` is set. Polling carries on,
//     so the screen recovers by itself when the backend comes back.
//   - A result that arrives after the key changed (or the screen closed) is ignored.
export function useFetch(fetcher, key, { shouldPoll, pollMs = 3000 } = {}) {
  const [state, setState] = useState({ key: null, data: null, error: null });
  const [round, setRound] = useState(0);

  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  useEffect(() => {
    let ignore = false;

    fetcherRef
      .current()
      .then((data) => {
        if (!ignore) setState({ key, data, error: null });
      })
      .catch((error) => {
        if (!ignore) setState((previous) => ({ key, data: previous.key === key ? previous.data : null, error }));
      });

    return () => {
      ignore = true;
    };
  }, [key, round]);

  const hasCurrentResult = state.key === key;
  const needsPolling =
    hasCurrentResult && state.data !== null && Boolean(shouldPoll?.(state.data));

  useEffect(() => {
    if (!needsPolling) return undefined;
    const timer = setTimeout(() => setRound((value) => value + 1), pollMs);
    return () => clearTimeout(timer);
  }, [needsPolling, state, pollMs]);

  const reload = useCallback(() => setRound((value) => value + 1), []);

  return {
    data: hasCurrentResult ? state.data : null,
    error: hasCurrentResult ? state.error : null,
    loading: !hasCurrentResult,
    reload,
  };
}
