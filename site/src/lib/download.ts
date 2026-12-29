declare const __OUTPOST_DOWNLOAD_URL__: string;

/**
 * Where the Mac download button points, set at build time (see
 * download-url.mjs). Empty when the build has no update server, and the site
 * then says "Coming soon" instead of offering a download.
 */
export const downloadUrl: string = __OUTPOST_DOWNLOAD_URL__;

/** What the downloaded app needs to run. */
export const downloadRequirements = 'macOS 13 or later on Apple silicon';
