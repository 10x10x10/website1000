import React from "react";
import { Helmet } from 'react-helmet-async'

export default function HeadGoogleAnalytics() {

  const id = "G-XDBFRZBRQD";
  // Visits outside the live site (local preview) are marked, so a GA4 internal traffic filter can exclude them.
  const gaConfig = `location.hostname==="1000cheng.cc"?{}:{traffic_type:"internal"}`;
  const gaScript = `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag("js", new Date());gtag("config", "${id}", ${gaConfig});`;

  return (
    <Helmet>
      <script async src={`https://www.googletagmanager.com/gtag/js?id=${id}`} />
      <script>{gaScript}</script>
    </Helmet>
  );
}