import { useEffect, useState } from 'react';
import { followMatch, type Feed } from './feed.ts';

export function useFeed() {
  const [feed, setFeed] = useState<Feed>({ balls: [], status: 'connecting' });
  useEffect(() => followMatch(location.origin, setFeed), []);
  return feed;
}
