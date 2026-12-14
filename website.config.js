/**
 * Site description for the shared `website-deploy` tool (installed globally, see its README.md):
 * page generation, sitemap, validators, og:image previews, IndexNow / Google indexing and Search Console reports.
 * Site-only code stays in build/: constants.js, hooks.js, before-after*.js, fetch-screenshots.js.
 */
const constants = require('./build/constants');
const { hooks } = require('./build/hooks');

module.exports = {
    siteUrl: constants.SITE_URL,
    defaultLanguage: constants.DEFAULT_LANGUAGE,
    homes: constants.URLS,
    // og:image of the default language is the hand-made layout, not a screenshot of the page.
    preview: { ogPage: 'build/og.html' },
    build: {
        site: constants,
        siteName: 'Halatto',
        screenshotFallback: 'img/screenshots/1.webp',
        localizedScreenshots: true,
        noFallbackPaths: ['geo.compare_col_b'],
        llmsFull: true,
        hooks
    }
};
