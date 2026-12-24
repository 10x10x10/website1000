import { Helmet } from 'react-helmet-async'
import HeadGoogleAnalytics from '@src/components/HeadGoogleAnalytics';
import { getMediaInfo } from "@1000website/shared";
import { metaData, } from "@src/data";
import { getPageUrl, isErrorRoute } from "@src/lib/pageMeta";
import { HeadMetadata } from "@src/types/HeadMetadata";

export default function HeadMeta({ metadata, path }: { metadata: HeadMetadata, path: string }) {

  const defaultMetaData = metaData.defaultProjectMetaData;

  const resultMetaData = {
    ...defaultMetaData,
    title: metadata.title ? `${metadata.title} | ${defaultMetaData.title}` : `${defaultMetaData.title}` || '--',
    description: metadata.description || defaultMetaData.description,
    // Media links may end with a "?[1920x1080]" size hint, which is not part of the real URL.
    ogImage: getMediaInfo("cover" in metadata && metadata.cover ? metadata.cover : defaultMetaData.ogImage).urlLink,
  };

  // The 404 page is shown at any unknown URL, so it has no address of its own.
  const pageUrl = isErrorRoute(path) ? null : getPageUrl(path);

  return (
    <>
      <HeadGoogleAnalytics />
      <Helmet>
        <title>{resultMetaData.title}</title>
        <link rel="icon" href={resultMetaData.icon} />
        {pageUrl ? <link rel="canonical" href={pageUrl} /> : null}
        <meta name="description" content={resultMetaData.description} />
        <meta name="author" content={resultMetaData.author} />
        <meta property="og:type" content={resultMetaData.ogType} />
        <meta property="og:title" content={resultMetaData.title} />
        <meta property="og:description" content={resultMetaData.description} />
        <meta property="og:image" content={resultMetaData.ogImage} />
        <meta property="og:site_name" content={resultMetaData.ogSiteName} />
        {pageUrl ? <meta property="og:url" content={pageUrl} /> : null}
        <meta name="twitter:card" content="summary_large_image" />
      </Helmet>
    </>
  );
}
