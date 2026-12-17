import { Fragment, useEffect, useState } from 'react';
import type { MediaApi } from '../api/media-api.ts';
import { MediaLoading } from './loading.tsx';
import { MediaScreenError } from './screen-error.tsx';
import { formatApiError, useI18n } from '../../../shared/i18n/index.ts';

interface Resource {
  size: number;
  available: boolean;
  probe: {
    status: string;
    info: null | {
      duration: number | null;
      format: string;
      streams: Array<{
        index: number;
        type: string;
        codec: string;
        language?: string;
        title?: string;
        width?: number;
        height?: number;
        channels?: number;
        profile?: string;
        level?: number;
        pixelFormat?: string;
        sampleRate?: number;
      }>;
    };
  };
}
export function ResourceInfo({
  api,
  assetId,
  title,
  expanded = false,
}: {
  api: MediaApi;
  assetId: string;
  title?: string;
  expanded?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(expanded),
    [attempt, setAttempt] = useState(0);
  const [resource, setResource] = useState<Resource | null>(null),
    [hasError, setHasError] = useState(false);
  const [cause, setCause] = useState<unknown>();
  useEffect(() => {
    const controller = new AbortController();
    if (open) {
      setResource(null);
      setHasError(false);
      setCause(undefined);
      void api
        .request<Resource>('assets/' + encodeURIComponent(assetId), 'GET', undefined, controller.signal)
        .then((value) => {
          if (!controller.signal.aborted) setResource(value);
        })
        .catch((error) => {
          if (!controller.signal.aborted) {
            setHasError(true);
            setCause(error);
          }
        });
    }
    return () => controller.abort();
  }, [api, assetId, open, attempt]);
  const error = hasError ? (cause instanceof Error ? formatApiError(cause) : t('mediaAdmin.resource.readFailed')) : '';
  const content =
    open &&
    (error ? (
      <MediaScreenError error={cause} message={error} busy={false} onRetry={() => setAttempt((value) => value + 1)} />
    ) : !resource ? (
      <MediaLoading layout="tracks" count={2} label={t('mediaAdmin.resource.reading')} />
    ) : (
      <>
        <dl className="media-resource-facts">
          <dt>{t('mediaAdmin.resource.fileStatus')}</dt>
          <dd>{resource.available ? t('mediaAdmin.resource.available') : t('mediaAdmin.resource.fileMissing')}</dd>
          <dt>{t('mediaAdmin.resource.fileSize')}</dt>
          <dd>{(resource.size / 1024 / 1024).toFixed(1)} MB</dd>
          {resource.probe.info && (
            <>
              <dt>{t('mediaAdmin.resource.container')}</dt>
              <dd>{resource.probe.info.format}</dd>
              {resource.probe.info.duration !== null && (
                <>
                  <dt>{t('mediaAdmin.resource.duration')}</dt>
                  <dd>
                    {t('mediaAdmin.resource.durationValue', {
                      minutes: Math.floor(resource.probe.info.duration / 60),
                      seconds: Math.floor(resource.probe.info.duration % 60),
                    })}
                  </dd>
                </>
              )}
              {resource.probe.info.streams
                .filter((stream) => stream.type === 'video' || stream.type === 'audio')
                .map((stream) => (
                  <Fragment key={stream.index}>
                    <dt>{stream.type === 'video' ? t('mediaAdmin.resource.video') : t('mediaAdmin.resource.audio')}</dt>
                    <dd>
                      {stream.codec || t('mediaAdmin.resource.unknownCodec')}
                      {stream.width && stream.height ? ' · ' + stream.width + ' × ' + stream.height : ''}
                      {stream.channels ? ' · ' + t('mediaAdmin.resource.channels', { count: stream.channels }) : ''}
                      {stream.language ? ' · ' + stream.language : ''}
                    </dd>
                  </Fragment>
                ))}
            </>
          )}
        </dl>
        {resource.probe.info ? (
          <details>
            <summary>{t('mediaAdmin.resource.fullDetails')}</summary>
            <ul>
              {resource.probe.info.streams.map((stream) => (
                <li key={stream.index}>
                  {(
                    {
                      video: t('mediaAdmin.resource.video'),
                      audio: t('mediaAdmin.resource.audio'),
                      subtitle: t('mediaAdmin.resource.subtitle'),
                    } as Record<string, string>
                  )[stream.type] || stream.type}{' '}
                  · {stream.codec || t('mediaAdmin.resource.unknownCodec')}
                  {stream.width && stream.height ? ' · ' + stream.width + ' × ' + stream.height : ''}
                  {stream.channels ? ' · ' + t('mediaAdmin.resource.channels', { count: stream.channels }) : ''}
                  {stream.profile ? ' · ' + t('mediaAdmin.resource.profile', { profile: stream.profile }) : ''}
                  {stream.level !== undefined ? ' · Level ' + stream.level : ''}
                  {stream.pixelFormat ? ' · ' + stream.pixelFormat : ''}
                  {stream.sampleRate ? ' · ' + stream.sampleRate + ' Hz' : ''}
                  {stream.language ? ' · ' + stream.language : ''}
                  {stream.title ? ' · ' + stream.title : ''}
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <p>
            {resource.probe.status === 'unavailable'
              ? t('mediaAdmin.resource.noProbe')
              : t('mediaAdmin.resource.probeFailed')}
          </p>
        )}
        <small>{t('mediaAdmin.resource.compatibility')}</small>
      </>
    ));
  return expanded ? (
    <section className="media-resource-info media-resource-expanded">
      <h3>{title || t('mediaAdmin.resource.fileInfo')}</h3>
      {content}
    </section>
  ) : (
    <details className="media-resource-info" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{title ? t('mediaAdmin.resource.titleWith', { title }) : t('mediaAdmin.resource.title')}</summary>
      {content}
    </details>
  );
}
