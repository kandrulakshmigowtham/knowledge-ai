import { useEffect, useState } from 'react';
import { parseRoute } from '../utils/routes.js';

// The screen the address bar points at, updated when the address changes.
export function useHashRoute() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));

  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return route;
}
