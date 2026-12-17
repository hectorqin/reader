import { Link, useLocation } from 'react-router-dom';
import { channelCategories, channelLabels } from '../hooks/use-media-channel.ts';
import type { MediaChannel } from '../api/media-api.ts';
import { useI18n } from '../../../shared/i18n/index.ts';

/** The three media channels (`label` is a message key). Reading, home and the account page live in the app navigation. */
export const mediaChannels = [
  { id: 'video', label: channelLabels.video, icon: 'video' },
  { id: 'music', label: channelLabels.music, icon: 'music' },
  { id: 'audiobook', label: channelLabels.audiobook, icon: 'audiobook' },
] as const;

export const channelPath = (id: string) => `/media/${id}`;

/**
 * Phone channel switch: three always-visible segments instead of a hidden menu.
 * On wider screens the sidebar lists the same channels, so this is hidden there.
 */
export function ChannelSegments({ current }: { current: string }) {
  const { t } = useI18n();
  return (
    <nav className="media-channel-segments" aria-label={t('media.channel.switch')}>
      {mediaChannels.map(({ id, label }) => (
        <a key={id} href={'#' + channelPath(id)} aria-current={id === current ? 'page' : undefined}>
          {t(label)}
        </a>
      ))}
    </nav>
  );
}

/**
 * A channel's category tabs (影视: 首页 电影 剧集; 有声书: 有声书 演播者 …), shared by the
 * generic catalog and the narrator page so both draw the same row.
 */
export function CatalogTabs({ channel }: { channel: MediaChannel }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const categories = channelCategories[channel];
  return (
    <nav className="media-tabs" aria-label={t('media.channel.categories', { channel: t(channelLabels[channel]) })}>
      {categories.map((item, index) => {
        const isDefault = index === 0;
        // The first category answers at both the channel's bare path and its own one
        // (/media/music redirects to /media/music/albums), so either marks it current.
        const own = item.path ? `/media/${channel}/${item.path}` : `/media/${channel}`;
        const selected = pathname === own || (isDefault && pathname === `/media/${channel}`);
        return (
          <Link
            key={item.path}
            className="media-tab-link"
            to={isDefault ? `/media/${channel}` : own}
            aria-current={selected ? 'page' : undefined}
          >
            {t(item.label)}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Every catalog tab on one line, channel by channel: 影视（首页 电影 剧集）, 音乐（专辑
 * 歌手 曲目）, 有声书（有声书 演播者）. A swipe past a channel's last category is
 * the next channel's first, which is where the channel switch above would go.
 */
const catalogTabs = mediaChannels.flatMap(({ id }) =>
  channelCategories[id].map((category, index) => ({
    channel: id,
    path: category.path ? `/media/${id}/${category.path}` : `/media/${id}`,
    // A channel's bare path is its first category: /media/music redirects to albums.
    alias: index === 0 ? `/media/${id}` : undefined,
  })),
);

/**
 * The catalog tab a swipe from `pathname` lands on, or null at either end and on
 * any page that is not a catalog tab. Library and sort carry over within a channel
 * (they name that channel's libraries); a new channel starts unfiltered.
 *
 * `step: 'channel'` is for a channel with no library at all: its categories are all
 * the same empty page with no tab row to show which one is current, so stepping
 * through them looks like the swipe did nothing. The swipe then moves a whole
 * channel, to its first category — what the channel switch above would do.
 */
export function swipeCatalogTarget(
  pathname: string,
  search: string,
  direction: 'next' | 'previous',
  step: 'category' | 'channel' = 'category',
): string | null {
  const index = catalogTabs.findIndex((tab) => tab.path === pathname || tab.alias === pathname);
  const from = catalogTabs[index];
  if (from && step === 'channel') {
    const channel = mediaChannels.findIndex((item) => item.id === from.channel);
    const to = mediaChannels[channel + (direction === 'next' ? 1 : -1)];
    return to ? catalogTabs.find((tab) => tab.channel === to.id)!.path : null;
  }
  const to = catalogTabs[index + (direction === 'next' ? 1 : -1)];
  if (!from || !to) return null;
  if (from.channel !== to.channel) return to.path;
  const params = new URLSearchParams(search),
    kept = new URLSearchParams();
  for (const key of ['library', 'sort']) {
    const value = params.get(key);
    if (value) kept.set(key, value);
  }
  const query = kept.toString();
  return query ? `${to.path}?${query}` : to.path;
}
