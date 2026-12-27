import type { MetadataRoute } from "next";
import { SITE_URL } from "../demo";

/** Only the landing page: the app screens hold invented data and are not for search results. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/` }];
}
