/**
 * What this site adds to the shared page generator (website-deploy, lib/build/standard.js):
 * before/after pictures on the home page, the guides and the hub cards.
 */
const fs = require('fs');
const path = require('path');
const { DEFAULT_LANGUAGE, URLS, ABOUT_SLUG, ABOUT_LANGUAGES } = require('./constants');

const ROOT_DIR = path.join(__dirname, '..');

/* ------------------------------------------------------------------ */
/* Before / after pictures (build/before-after.js writes the manifest) */
/* ------------------------------------------------------------------ */

const BEFORE_AFTER_MANIFEST_PATH = path.join(__dirname, 'before-after.manifest.json');
const BEFORE_AFTER = fs.existsSync(BEFORE_AFTER_MANIFEST_PATH)
    ? JSON.parse(fs.readFileSync(BEFORE_AFTER_MANIFEST_PATH, 'utf8'))
    : {};

function fillLabel(text, vars) {
    return String(text || '').replace(/\{(\w+)\}/g, (full, key) => (key in vars ? vars[key] : full));
}

/** Template data for one pair: labels, caption and alt texts in the page language. `copy`: { subject, caption }. */
function beforeAfterData(pair, labels, copy = {}) {
    const onDisk = (url) => fs.existsSync(path.join(ROOT_DIR, String(url).split('?')[0]));
    if (!pair || !onDisk(pair.after) || !onDisk(pair.before)) {
        return null;
    }
    const withExtras = Array.isArray(pair.extras) && pair.extras.length > 0;
    // `subject_framed`: what the photo shows once the entry's render with extras exists (the photo may differ from the plain one).
    const vars = { look: pair.look_name, subject: (withExtras && copy.subject_framed) || copy.subject || labels.ba_subject || 'A photo' };
    return {
        ...pair,
        // A guide may name the halves itself (`label_before`, `label_after`, `alt_*`), e.g. for a "reverse" pair.
        label_before: fillLabel(copy.label_before || labels.ba_before || 'Before', vars),
        label_after: fillLabel(copy.label_after || labels.ba_after || 'After · {look}', vars),
        // `caption_with_extras` describes the picture rendered with tools on top of the look (date stamp, aging,
        // grain); while only the plain look is rendered, the plain caption stays true.
        caption: (withExtras && copy.caption_with_extras) || copy.caption || fillLabel(labels.ba_caption, vars),
        alt_before: fillLabel(copy.alt_before || labels.ba_alt_before || '{subject}: the original photo', vars),
        alt_after: fillLabel(copy.alt_after || (withExtras ? labels.ba_alt_after_edit : labels.ba_alt_after) || '{subject} with the {look} look', vars)
    };
}

/** Homepage before/after slider and the photo on each look card (icon when a look has no render yet). */
function attachHomePictures(data) {
    data.reveal = data.reveal || {};
    data.reveal.pair = beforeAfterData(BEFORE_AFTER.home, data.guides?.labels || {}, { subject: data.reveal.subject });
    for (const group of data.looks?.groups || []) {
        for (const item of group.items || []) {
            const photo = BEFORE_AFTER.looks?.[item.icon];
            item.photo = photo && fs.existsSync(path.join(ROOT_DIR, photo.src.split('?')[0])) ? photo.src : null;
            item.no_photo = !item.photo;
        }
    }
}

/** Guide author from en.json `guides.author` ({ name, url }); null when it is not set. */
function guideAuthor(siteData) {
    const author = siteData.guides?.author;
    return author?.name ? { '@type': 'Person', name: author.name, ...(author.url ? { url: author.url } : {}) } : null;
}

/** Hub card preview: the guide's before/after pair in one picture; the screenshot when there is none yet. */
function guideCard(card, guide, ctx) {
    // Labels of the default locale for card alt texts.
    const guideCardLabels = ctx.defaultRaw?.guides?.labels || {};
    const pair = BEFORE_AFTER.guides?.[ctx.isDefaultLanguage ? guide.slug : guide.en_slug];
    const thumb = pair?.thumb && fs.existsSync(path.join(ROOT_DIR, pair.thumb.split('?')[0])) ? pair : null;
    return {
        thumb: thumb ? thumb.thumb : null,
        thumb_width: thumb?.thumb_width,
        thumb_height: thumb?.thumb_height,
        thumb_alt: thumb ? fillLabel(guideCardLabels.ba_thumb_alt || 'Before and after: {look}', { look: thumb.look_name }) : '',
        no_thumb: !thumb,
        ...card
    };
}

function prepareHome(data) {
    attachHomePictures(data);
}

function prepareGuide(data, ctx) {
    const { lang, guide, siteData } = ctx;
    // Pictures belong to the English guide; a translation points at it with `en_slug`.
    const enSlug = lang === DEFAULT_LANGUAGE ? guide.slug : guide.en_slug;
    // The App Store campaign token is limited to 40 characters, so every guide needs its short code.
    if (!guide.ct) {
        throw new Error(`Guide ${lang}/${guide.slug} has no "ct" (short campaign code, e.g. "disposable")`);
    }
    const beforeAfter = beforeAfterData(BEFORE_AFTER.guides?.[enSlug], siteData.guides?.labels || {}, guide.before_after || {});
    if (!beforeAfter) {
        console.warn(`Warning [guide:${lang}:${guide.slug}]: no before/after picture (npm run before-after)`);
    }

    // The article shows the before/after pair, not the App Store screenshot; `screenshot` stays in the guide
    // JSON for structured data and as the hub card fallback.
    data.guide.before_after = beforeAfter;
    delete data.guide.figure;
    data.meta.og_image_alt = siteData.meta.og_image_alt;
    data.meta.twitter_image_alt = siteData.meta.twitter_image_alt;

    const article = data.seo.structured_data.article;
    const image = guide.screenshot?.src ? ctx.absoluteSiteUrl(guide.screenshot.src) : ctx.ogLogo;
    article.image = beforeAfter?.after_2x ? [ctx.absoluteSiteUrl(beforeAfter.after_2x), image] : [image];
    // The person who writes and tests the guides (visible in the byline); the organisation is the publisher.
    article.author = guideAuthor(siteData) || article.publisher;
}

/**
 * The About page is rendered with the shared head partial, which prints the home page's `meta`:
 * give it its own title, description, canonical and language versions (`about` in the locale JSON).
 */
function prepareAbout(data) {
    const { about } = data;
    const url = data.pages.about.url;
    const versions = URLS.filter(({ code }) => ABOUT_LANGUAGES.includes(code));
    // "This page in other languages" in the footer: the About versions, not the home pages.
    if (Array.isArray(data.meta.language_links)) {
        data.meta.language_links = data.meta.language_links
            .filter(({ code }) => ABOUT_LANGUAGES.includes(code))
            .map((link) => ({ ...link, url: `${link.url}${ABOUT_SLUG}` }));
    }
    Object.assign(data.meta, {
        title: about.title,
        description: about.description,
        keywords: about.keywords,
        canonical: url,
        og_url: url,
        twitter_url: url,
        og_title: about.title,
        og_description: about.description,
        twitter_title: about.title,
        twitter_description: about.description,
        alternate_languages: versions.map(({ code, hreflang, url: home }) => ({ code, hreflang, lang: hreflang, url: `${home}${ABOUT_SLUG}` })),
        alternate_default: `${(versions.find(({ code }) => code === DEFAULT_LANGUAGE) || versions[0]).url}${ABOUT_SLUG}`
    });
    return data;
}

module.exports = {
    prepareAbout,
    hooks: {
        guideCard,
        prepareHome,
        prepareGuide
    }
};
