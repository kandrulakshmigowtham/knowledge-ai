import { useEffect, useState } from 'react';

// Follows `value`, but only after it has stopped changing for `delayMs`. Used for the
// search box so a request is not sent for every key press.
export function useDebouncedValue(value, delayMs = 300) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
