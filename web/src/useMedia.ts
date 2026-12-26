import { useSyncExternalStore } from 'react';

/** Whether a media query is true now. For the few things that CSS cannot do, such as two lists of tabs instead of one. */
export function useMedia(query: string) {
  const media = matchMedia(query);
  return useSyncExternalStore((tell) => { media.addEventListener('change', tell); return () => media.removeEventListener('change', tell); }, () => media.matches);
}
