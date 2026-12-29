import type { MetadataRoute } from "next";
import { SITE_URL } from "../demo";

/** The landing page and the browser edition: the demo screens hold invented data. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/` }, { url: `${SITE_URL}/app` }];
}
