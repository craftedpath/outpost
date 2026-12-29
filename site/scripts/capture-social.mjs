// Shoots the homepage hero for the social share image.
// Run npm run site:build, then node site/scripts/capture-social.mjs [output.jpg].
// Rebuild before publishing so the new JPEG is copied into dist.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const require = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { chromium } = require('playwright');
const dist = new URL('../dist/', import.meta.url);
const output = process.argv[2]
    ? resolve(process.argv[2])
    : fileURLToPath(new URL('../public/outpost-social-share.jpg', import.meta.url));
const viewport = { width: 1200, height: 630 };
// The station's light needs WebGL 2.
const browser = await chromium.launch({ args: ['--use-angle=metal'] });

try {
    // Reduced motion turns every room on at once and holds the grain still, so each run gives the same picture.
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://outpost.test') return route.abort();
        return route.fulfill({ path: fileURLToPath(new URL('.' + url.pathname, dist)) });
    });
    await page.goto('http://outpost.test/index.html', { waitUntil: 'networkidle' });
    await page.addStyleTag({
        content: `
            .op-header :is(nav, .op-button), .op-actions, .op-room p { display: none !important }
            .op-header { height: 116px }
            .op-brand { font-size: 32px; gap: 15px }
            .op-brand svg { width: 42px; height: 42px }
            .op-intro { top: 124px }
            .op-intro h1 { font-size: 92px }
            .op-intro > p { max-width: 20em; margin-top: 22px; font-size: 23px; line-height: 1.4 }
        `,
    });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500);
    const shot = await page.screenshot({ animations: 'disabled' });
    await sharp(shot)
        .resize(viewport.width, viewport.height)
        .jpeg({ quality: 88, chromaSubsampling: '4:4:4', mozjpeg: true })
        .toFile(output);
} finally {
    await browser.close();
}
