/**
 * Site description for the shared `website-deploy` tool (installed globally, see its README.md):
 * page generation, sitemap, validators, og:image previews, IndexNow / Google indexing and Search Console reports.
 * Site-only code stays in build/: constants.js, hooks.js (before/after pictures, the About page head), before-after*.js, fetch-screenshots.js.
 */
const constants = require('./build/constants');
const { hooks, prepareAbout } = require('./build/hooks');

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
        // About page → /about/ and /ja/about/ (build/about-template.html; texts in `about` of the locale JSON)
        extraPages: [{
            name: 'about',
            template: 'about-template.html',
            languages: constants.ABOUT_LANGUAGES,
            slug: () => constants.ABOUT_SLUG,
            prepare: prepareAbout,
            priority: 0.5
        }],
        hooks
    }
};
