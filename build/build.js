const fs = require('fs');
const path = require('path');

const {
    URLS,
    SITE_URL,
    DEFAULT_LANGUAGE,
    LANGUAGES,
    APP_ID,
    APP_STORE_URL,
    APP_STORE_PROVIDER_TOKEN,
    SHARED_SITE_META,
    FOOTER_PRIVACY_URL,
    FOOTER_TERMS_URL,
    SOFTWARE_APPLICATION_AGGREGATE_RATING,
    SITE_CONTENT_UPDATED_ISO,
    GUIDES_DIR,
    GUIDES_HUB_URL,
    GUIDE_LANGUAGES,
    GUIDE_URLS,
    GUIDE_HUBS,
    guideHubUrl,
    guideOutputPathFor,
    guideHubOutputPath,
    getGuideAlternates,
    getGuideHubAlternates,
    getGuideSlugs,
    guideUrlForSlug
} = require('./constants');

const ROOT_DIR = path.join(__dirname, '..');
const TEMPLATE_PATH = path.join(__dirname, 'template.html');
const URLS_PATH = path.join(ROOT_DIR, 'urls.txt');
const LLMS_PATH = path.join(ROOT_DIR, 'llms.txt');
const LLMS_FULL_PATH = path.join(ROOT_DIR, 'llms-full.txt');
const STYLE_CSS_PATH = path.join(ROOT_DIR, 'style.css');
const WEBMANIFEST_PATH = path.join(ROOT_DIR, 'site.webmanifest');

const APP_STORE_PLACEHOLDER = '__APP_STORE_URL__';

/* ------------------------------------------------------------------ */
/* App Store campaign links                                            */
/* ------------------------------------------------------------------ */

/**
 * Every link to the App Store carries an App Analytics campaign: `ct=web_<locale>_<page>_<place>`
 * (web_en_home_hero, web_en_g-disposable_sticky), so App Store Connect → Campaigns shows which locale, page and
 * button brought the install. `page`: home, guides (the hub) or g-<guide ct>. Apple limits `ct` to 40 characters.
 * `{{store.<place>}}` in templates; the App Store button partial takes the place as an argument:
 * `{{> appstore-button place="hero"}}`.
 */
const STORE_PLACES = ['header', 'nav', 'hero', 'reveal', 'download', 'final', 'footer', 'footer-nav', 'faq', 'top', 'steps', 'aside', 'sticky'];
const CAMPAIGN_TOKEN_MAX = 40;

function campaignToken(lang, page, place) {
    const token = `web_${lang}_${page}_${place}`;
    if (token.length > CAMPAIGN_TOKEN_MAX || !/^[A-Za-z0-9_-]+$/.test(token)) {
        throw new Error(`Campaign token "${token}" must be at most ${CAMPAIGN_TOKEN_MAX} characters of [A-Za-z0-9_-]`);
    }
    return token;
}

function campaignUrl(lang, page, place) {
    const params = new URLSearchParams();
    if (APP_STORE_PROVIDER_TOKEN) {
        params.set('pt', APP_STORE_PROVIDER_TOKEN);
    }
    params.set('ct', campaignToken(lang, page, place));
    params.set('mt', '8');
    return `https://apps.apple.com/app/apple-store/id${APP_ID}?${params.toString()}`;
}

function storeLinks(lang, page) {
    return Object.fromEntries(STORE_PLACES.map((place) => [place, campaignUrl(lang, page, place)]));
}

/** Smart App Banner: the campaign rides in `affiliate-data` (needs the provider token to be attributed). */
function smartBannerContent(lang, page) {
    const base = `app-id=${APP_ID}`;
    return APP_STORE_PROVIDER_TOKEN
        ? `${base}, affiliate-data=pt=${APP_STORE_PROVIDER_TOKEN}&ct=${campaignToken(lang, page, 'banner')}`
        : base;
}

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

const BUILD_TIMESTAMP = Date.now();
const BUILD_DATE_ISO = new Date(BUILD_TIMESTAMP).toISOString().slice(0, 10);
const CURRENT_YEAR = new Date().getFullYear();

/** Content dates (not build dates): see SITE_CONTENT_UPDATED_ISO in constants.js. */
const HOME_UPDATED_ISO = SITE_CONTENT_UPDATED_ISO;

function guideUpdatedIso(guide) {
    return guide.updated || guide.published || HOME_UPDATED_ISO;
}

function formatIsoDate(iso, localeTag = 'en-US') {
    try {
        return new Date(`${iso}T00:00:00Z`).toLocaleDateString(localeTag, {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            timeZone: 'UTC'
        });
    } catch {
        return iso;
    }
}

function slugifyHeading(value) {
    return String(stripHtml(value) || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60)
        .replace(/-+$/g, '');
}

const DEFAULT_SITE_NAME = 'Halatto';
const DEFAULT_OG_LOGO = `${SITE_URL}img/logo.webp`;

const ALTERNATE_LANGUAGE_LINKS = URLS.map(({ code, hreflang, url }) => ({
    code,
    hreflang,
    lang: hreflang,
    url
}));

const HTML_LANG_BY_CODE = {
    en: 'en',
    cs: 'cs',
    da: 'da',
    de: 'de',
    el: 'el',
    es: 'es',
    fi: 'fi',
    fil: 'fil',
    fr: 'fr',
    he: 'he',
    hr: 'hr',
    hu: 'hu',
    id: 'id',
    it: 'it',
    ja: 'ja',
    ko: 'ko',
    ms: 'ms',
    nl: 'nl',
    no: 'nb',
    pl: 'pl',
    pt: 'pt',
    ro: 'ro',
    ru: 'ru',
    sk: 'sk',
    sv: 'sv',
    bg: 'bg',
    sl: 'sl',
    ca: 'ca',
    hi: 'hi',
    bn: 'bn',
    ta: 'ta',
    te: 'te',
    ml: 'ml',
    th: 'th',
    tr: 'tr',
    uk: 'uk',
    vi: 'vi',
    zh: 'zh'
};

const OG_LOCALE_BY_LANGUAGE = {
    en: 'en_US',
    cs: 'cs_CZ',
    da: 'da_DK',
    ru: 'ru_RU',
    es: 'es_ES',
    fi: 'fi_FI',
    fil: 'tl_PH',
    fr: 'fr_FR',
    he: 'he_IL',
    hr: 'hr_HR',
    hu: 'hu_HU',
    id: 'id_ID',
    de: 'de_DE',
    el: 'el_GR',
    it: 'it_IT',
    ja: 'ja_JP',
    pt: 'pt_PT',
    ko: 'ko_KR',
    ms: 'ms_MY',
    nl: 'nl_NL',
    no: 'nb_NO',
    pl: 'pl_PL',
    ro: 'ro_RO',
    sk: 'sk_SK',
    sv: 'sv_SE',
    bg: 'bg_BG',
    sl: 'sl_SI',
    ca: 'ca_ES',
    hi: 'hi_IN',
    bn: 'bn_BD',
    ta: 'ta_IN',
    te: 'te_IN',
    ml: 'ml_IN',
    th: 'th_TH',
    tr: 'tr_TR',
    uk: 'uk_UA',
    vi: 'vi_VN',
    zh: 'zh_CN'
};

/** Native-language names for the footer language switcher. */
const LANGUAGE_NAMES = {
    en: 'English',
    cs: 'Čeština',
    da: 'Dansk',
    de: 'Deutsch',
    el: 'Ελληνικά',
    es: 'Español',
    fi: 'Suomi',
    fil: 'Filipino',
    fr: 'Français',
    he: 'עברית',
    hr: 'Hrvatski',
    hu: 'Magyar',
    id: 'Bahasa Indonesia',
    it: 'Italiano',
    ja: '日本語',
    ko: '한국어',
    ms: 'Bahasa Melayu',
    nl: 'Nederlands',
    no: 'Norsk',
    pl: 'Polski',
    pt: 'Português',
    ro: 'Română',
    ru: 'Русский',
    sk: 'Slovenčina',
    sv: 'Svenska',
    bg: 'Български',
    sl: 'Slovenščina',
    ca: 'Català',
    hi: 'हिन्दी',
    bn: 'বাংলা',
    ta: 'தமிழ்',
    te: 'తెలుగు',
    ml: 'മലയാളം',
    th: 'ไทย',
    tr: 'Türkçe',
    uk: 'Українська',
    vi: 'Tiếng Việt',
    zh: '简体中文'
};

const LANGUAGE_LINKS = ALTERNATE_LANGUAGE_LINKS.map((link) => ({
    ...link,
    name: LANGUAGE_NAMES[link.code] || link.hreflang
}));

const CANONICAL_URL_BY_LANGUAGE = new Map(URLS.map(({ code, url }) => [code, url]));

function assertStyleCssExists() {
    if (!fs.existsSync(STYLE_CSS_PATH)) {
        throw new Error(`Missing ${STYLE_CSS_PATH} (create or restore style.css next to index.html)`);
    }
    console.log(`✅ style.css present: ${STYLE_CSS_PATH}`);
    console.log();
}

function syncWebManifest() {
    if (!fs.existsSync(WEBMANIFEST_PATH)) {
        return;
    }
    const manifest = JSON.parse(fs.readFileSync(WEBMANIFEST_PATH, 'utf8'));
    manifest.name = DEFAULT_SITE_NAME;
    manifest.related_applications = [{ platform: 'itunes', url: APP_STORE_URL, id: String(APP_ID) }];
    fs.writeFileSync(WEBMANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    console.log(`✅ site.webmanifest -> App Store id ${APP_ID}`);
    console.log();
}

function writeUrlsFile() {
    const all = URLS.map(({ url }) => url)
        .concat(GUIDE_HUBS.map(({ url }) => url))
        .concat(GUIDE_URLS.map(({ url }) => url));
    fs.writeFileSync(URLS_PATH, all.join('\n'), 'utf8');
    console.log('✅ Successfully built urls.txt file');
    console.log(`📁 Output saved to: ${URLS_PATH}`);
    console.log();
}

function absoluteSiteUrl(maybe) {
    if (maybe == null || maybe === '') {
        return SITE_URL;
    }
    const value = String(maybe);
    if (/^https?:\/\//i.test(value)) {
        return value;
    }
    return `${SITE_URL.replace(/\/?$/, '/')}${value.replace(/^\//, '')}`;
}

/**
 * llms.txt follows the llmstxt.org shape: H1, a blockquote summary, a short paragraph, then H2 sections that are
 * lists of links ("Optional" = links an agent may skip). The dense product facts live in llms-full.txt, which
 * llms.txt links to. Both are generated here from en.json, the guides and constants: edit those, not the files.
 * App Store links carry their own campaign (`web_en_llms_index`, `web_en_llms_full`), so installs that come from
 * AI answers show up in App Store Connect → Campaigns.
 */
function writeLlmsFile(defaultLocaleData, guides = [], localizedGuides = {}) {
    const appName = defaultLocaleData.header?.app_name || DEFAULT_SITE_NAME;
    const description = stripHtml(defaultLocaleData.meta?.description) || 'iPhone vintage photo filter that makes photos look shot on film or an old camera.';
    const privacyUrl = absoluteSiteUrl(FOOTER_PRIVACY_URL);
    const termsUrl = absoluteSiteUrl(FOOTER_TERMS_URL);
    const fullUrl = `${SITE_URL}llms-full.txt`;
    const rating = SOFTWARE_APPLICATION_AGGREGATE_RATING;
    const bySlug = new Map(guides.map((guide) => [guide.slug, guide]));
    const social = Array.isArray(defaultLocaleData.footer?.social) ? defaultLocaleData.footer.social : [];

    // Site FAQ, each question linked to the page that answers it in full (its guide, else the FAQ on the homepage).
    const faqs = (defaultLocaleData.seo?.faq || []).map((faq) => {
        const [slug, anchor] = String(faq.guide || '').split('#');
        const url = slug && bySlug.has(slug) ? guideUrlForSlug(slug) + (anchor ? `#${anchor}` : '') : `${SITE_URL}#faq`;
        return { question: stripHtml(faq.question), answer: stripHtml(faq.answer), url };
    });

    const localizedGuideSections = (render) => Object.entries(localizedGuides).flatMap(([lang, list]) =>
        list.length
            ? [
                `## Guides (${LANGUAGE_NAMES[lang] || lang})`,
                '',
                `- [${LANGUAGE_NAMES[lang] || lang} guides](${guideHubUrl(lang)}): All guides in this language`,
                ...list.map((guide) => render(guide, lang)),
                ''
            ]
            : []
    );
    const guideLink = (guide, lang = DEFAULT_LANGUAGE) =>
        `- [${stripHtml(guide.h1)}](${guideUrlForSlug(guide.slug, lang)}): ${stripHtml(guide.description)}`;

    const index = [
        `# ${appName}`,
        '',
        `> ${description}`,
        '',
        `${appName} (App Store name "Vintage Photo Filter – Halatto") is an iPhone photo editor for photos already in the library. Each of its 14 looks simulates a whole old camera: film or sensor color, grain or noise, lens softness, vignette, flare and light leaks. Aging, flash, a frame and an orange date stamp go on top. Photos are edited on the iPhone, with no account and nothing uploaded. Free to try with a daily limit; iPhone only, iOS 18.6 or later.`,
        '',
        '## Product',
        '',
        `- [Home](${SITE_URL}): Product overview, the 14 camera looks, a before/after example, screenshots and how it works`,
        `- [App Store listing](${campaignUrl(DEFAULT_LANGUAGE, 'llms', 'index')}): Download ${appName}; price, requirements and languages`,
        `- [Full product facts](${fullUrl}): Every look and tool, pricing, requirements and all questions with answers in one file`,
        '',
        ...(guides.length
            ? [
                '## Guides',
                '',
                `- [All guides](${GUIDES_HUB_URL}): Step-by-step how-to articles, each with a before/after example`,
                ...guides.map((guide) => guideLink(guide)),
                ''
            ]
            : []),
        ...localizedGuideSections(guideLink),
        '## Frequently asked questions',
        '',
        ...faqs.map((faq) => `- [${faq.question}](${faq.url}): ${faq.answer}`),
        `- [Is there an Android version?](${SITE_URL}#faq): No. ${appName} is published for iPhone on the Apple App Store only.`,
        '',
        '## Policies',
        '',
        `- [Privacy policy](${privacyUrl}): Data and privacy details`,
        `- [Terms of use](${termsUrl}): Legal terms`,
        '',
        ...(social.length
            ? ['## Optional', '', ...social.map((link) => `- [${appName} on ${link.name}](${link.url}): Photos edited with ${appName}`), '']
            : [])
    ];

    const full = [
        `# ${appName}: full product facts`,
        '',
        `> ${description}`,
        '',
        `Companion to [llms.txt](${SITE_URL}llms.txt). Last updated: ${BUILD_DATE_ISO}.`,
        '',
        '## Product',
        '',
        `- Name: ${appName} (App Store title "Vintage Photo Filter – Halatto", subtitle "Film Grain & Old Camera Editor")`,
        '- Category: iOS app, App Store categories Graphics & Design and Utilities (vintage photo filter / film photo editor)',
        '- Primary use case: make a photo you already have look like it was shot on film or an old camera (35mm, disposable, instant, toy camera, 90s point-and-shoot, Y2K digicam)',
        '- Processing: on the iPhone, no account, nothing uploaded',
        '- Publisher: Vladimir Ivakhnenko (c-basso)',
        `- Website: ${SITE_URL}`,
        `- App Store: ${campaignUrl(DEFAULT_LANGUAGE, 'llms', 'full')} (App Store id ${APP_ID})`,
        ...social.map((link) => `- ${link.name}: ${link.url}`),
        '',
        '## Looks',
        '',
        '14 looks in 5 groups. Each recreates a kind of camera, its film or sensor and its lens, not only a color grade.',
        '',
        ...(defaultLocaleData.looks?.groups || []).flatMap((group) => [
            `- ${stripHtml(group.name)}: ${(group.items || []).map((item) => `${stripHtml(item.name)} (${stripHtml(item.text).replace(/\.$/, '')})`).join('; ')}`
        ]),
        '',
        '## Tools',
        '',
        '- Per look: strength, grain and film age',
        '- Aging: fade, sunlight, yellowing, unevenness, dust, stains and creases; presets such as Shoebox and Faded print',
        '- Light Leak: Edge, Window or Burn, in soft red, orange or golden',
        '- Flash: Retro, Digital or Tanning, with intensity',
        '- Date stamp: the orange film-camera date from the day the photo was taken; corner, direction, color and size',
        '- Frame: puts the photo on a card, including instant cards (Instant, Mini, Wide)',
        '- Crop, color and light adjustments',
        '- Save as Recipe: keep an edit and apply it to other photos; Develop the Roll puts one look on many photos at once',
        '- Before-and-after video export in Original, 9:16, 4:5 or 1:1',
        '- Built-in camera with the look applied live; reopen an edit later; open a photo from the Photos share sheet',
        '',
        '## Pricing and availability',
        '',
        ...(rating ? [`- App Store rating: ${rating.ratingValue} out of 5 from ${rating.ratingCount} ratings`] : []),
        '- Free to download; every look and effect works up to a daily limit; a subscription or lifetime in-app purchase removes the limit',
        '- iPhone only; requires iOS 18.6 or later; 89.3 MB download',
        '- No Android version',
        '- App localized in 31 languages',
        '- On the App Store since November 2026',
        '',
        '## Questions and answers',
        '',
        ...faqs.flatMap((faq) => [`### ${faq.question}`, faq.answer, `More: ${faq.url}`, '']),
        '### Is there an Android version?',
        `No. ${appName} is published for iPhone on the Apple App Store only.`,
        '',
        ...(guides.length
            ? [
                '## Guides',
                '',
                ...guides.flatMap((guide) => [
                    `### ${stripHtml(guide.h1)}`,
                    stripHtml(guide.quick_answer),
                    `Guide: ${guideUrlForSlug(guide.slug)}`,
                    ''
                ])
            ]
            : []),
        '## Policies',
        '',
        `- Privacy: ${privacyUrl}`,
        `- Terms: ${termsUrl}`
    ];

    fs.writeFileSync(LLMS_PATH, `${index.join('\n').replace(/\n+$/, '')}\n`, 'utf8');
    fs.writeFileSync(LLMS_FULL_PATH, `${full.join('\n').replace(/\n+$/, '')}\n`, 'utf8');
    console.log('✅ Successfully built llms.txt and llms-full.txt');
    console.log(`📁 Output saved to: ${LLMS_PATH}`);
    console.log();
}

function ensureDirectoryExists(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
}

function readJsonFile(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function stripHtml(value) {
    if (typeof value !== 'string') {
        return value;
    }
    return value
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function getOutputDirectory(lang) {
    return path.join(ROOT_DIR, lang === DEFAULT_LANGUAGE ? '.' : lang);
}

function getJsonPath(lang) {
    return path.join(__dirname, `${lang}.json`);
}

function getOutputPath(lang) {
    return path.join(getOutputDirectory(lang), 'index.html');
}

function getMissingTranslationFiles() {
    return LANGUAGES
        .map((lang) => ({ lang, jsonPath: getJsonPath(lang) }))
        .filter(({ jsonPath }) => !fs.existsSync(jsonPath));
}

function getPreviewImageUrl(lang) {
    const relative = lang === DEFAULT_LANGUAGE ? 'site_preview.png' : `${lang}/site_preview.png`;
    const absolute = path.join(ROOT_DIR, relative);
    const usePath = fs.existsSync(absolute) ? relative : 'site_preview.png';
    return `${SITE_URL}${usePath}`;
}

function getCanonicalUrl(meta, lang) {
    return (
        meta.canonical ||
        meta.alternate_url ||
        meta.altenate_url ||
        CANONICAL_URL_BY_LANGUAGE.get(lang) ||
        SITE_URL
    );
}

function removeAlternateMetaFields(meta) {
    for (const key of Object.keys(meta)) {
        if (key.startsWith('alternate_')) {
            delete meta[key];
        }
    }
}

function normalizeMeta(data, lang) {
    data.meta = data.meta || {};
    removeAlternateMetaFields(data.meta);

    const canonicalUrl = getCanonicalUrl(data.meta, lang);
    const previewUrl = getPreviewImageUrl(lang);

    data.meta.lang = data.meta.lang || lang;
    data.meta.html_lang = data.meta.html_lang || HTML_LANG_BY_CODE[lang] || data.meta.lang;
    data.meta.html_dir = data.meta.html_dir || (lang === 'he' ? 'rtl' : 'ltr');
    data.meta.version = BUILD_TIMESTAMP;
    data.meta.canonical = canonicalUrl;
    data.meta.alternate_default = SITE_URL;
    data.meta.alternate_languages = ALTERNATE_LANGUAGE_LINKS;
    data.meta.og_url = canonicalUrl;
    data.meta.twitter_url = canonicalUrl;
    data.meta.og_image = previewUrl;
    data.meta.twitter_image = previewUrl;
    data.meta.og_logo = data.meta.og_logo || DEFAULT_OG_LOGO;
    data.meta.og_site_name = data.meta.og_site_name || data.header?.app_name || DEFAULT_SITE_NAME;
    data.meta.og_locale = data.meta.og_locale || OG_LOCALE_BY_LANGUAGE[lang] || OG_LOCALE_BY_LANGUAGE.en;
    data.meta.last_updated_iso = HOME_UPDATED_ISO;
    // Localized App Store screenshots live in img/screenshots/<lang>/ when the store listing has them.
    data.meta.screenshot_base =
        lang !== DEFAULT_LANGUAGE && fs.existsSync(path.join(ROOT_DIR, 'img', 'screenshots', lang))
            ? `/img/screenshots/${lang}/`
            : '/img/screenshots/';
    // Footer language switcher only makes sense once there is more than one locale.
    data.meta.language_links = LANGUAGE_LINKS.length > 1 ? LANGUAGE_LINKS : null;
    Object.assign(data.meta, SHARED_SITE_META);
    data.meta.itunes_app = smartBannerContent(lang, 'home');
    data.store = storeLinks(lang, 'home');

    data.nav = data.nav || {};
    data.nav.home_url = canonicalUrl;
}

/** Footer guide links per language (top guides by priority), filled in main() before pages render. */
const FOOTER_GUIDES_BY_LANG = {};
const FOOTER_GUIDE_COUNT = 6;

function normalizeFooter(data, lang = DEFAULT_LANGUAGE) {
    if (!data.footer) {
        data.footer = {};
    }
    data.footer.privacy_url = FOOTER_PRIVACY_URL;
    data.footer.terms_url = FOOTER_TERMS_URL;
    if (typeof data.footer.copyright === 'string') {
        data.footer.copyright = data.footer.copyright.replace(/\{year\}/g, String(CURRENT_YEAR));
    }
    data.footer.last_updated_iso = HOME_UPDATED_ISO;
    data.footer.last_updated_label_date = formatIsoDate(HOME_UPDATED_ISO, localeTagForIntl(lang));
    const footerGuides = FOOTER_GUIDES_BY_LANG[lang];
    data.footer.guides = footerGuides && footerGuides.length ? footerGuides : null;
    data.footer.guides_hub_url = footerGuides && footerGuides.length ? guideHubUrl(lang) : null;
}

function ensureSeoShape(data) {
    data.seo = data.seo || {};
    data.seo.structured_data = data.seo.structured_data || {};
}

function applyAppStoreFromConstants(data, lang) {
    // Links written in the locale JSON (FAQ "learn more") are text links on the homepage.
    const textLinkUrl = campaignUrl(lang, 'home', 'faq');
    data.meta = data.meta || {};
    data.header = data.header || {};
    data.header.download_url = APP_STORE_URL;

    function visit(node) {
        if (Array.isArray(node)) {
            for (const element of node) {
                visit(element);
            }
            return;
        }
        if (node && typeof node === 'object') {
            for (const key of Object.keys(node)) {
                const value = node[key];
                if (typeof value === 'string' && value.includes(APP_STORE_PLACEHOLDER)) {
                    node[key] = value.split(APP_STORE_PLACEHOLDER).join(textLinkUrl);
                } else {
                    visit(value);
                }
            }
        }
    }

    visit(data);
}

function localeTagForIntl(lang) {
    const ogLocale = OG_LOCALE_BY_LANGUAGE[lang];
    return ogLocale ? ogLocale.replace('_', '-') : lang;
}

function setSeoLastUpdatedFromBuild(data, lang) {
    data.seo.last_updated = formatIsoDate(HOME_UPDATED_ISO, localeTagForIntl(lang));
}

function buildWebPageStructuredData(data) {
    data.seo.structured_data.webpage = {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        name: data.meta?.title,
        url: data.meta?.canonical,
        description: data.meta?.description,
        dateModified: HOME_UPDATED_ISO,
        inLanguage: data.meta?.lang
    };
}

function buildOrganizationStructuredData(data) {
    if (data.seo.structured_data.organization) {
        return;
    }
    data.seo.structured_data.organization = {
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: data.meta?.og_site_name || data.header?.app_name || DEFAULT_SITE_NAME,
        description: stripHtml(data.meta?.description),
        url: data.meta?.canonical || SITE_URL,
        logo: data.meta?.og_logo || DEFAULT_OG_LOGO
    };
}

function buildSoftwareApplicationStructuredData(data) {
    const app = data.seo.structured_data.software_application;
    if (!app || typeof app !== 'object') {
        return;
    }
    app.url = data.meta?.canonical;
    app.downloadUrl = data.header?.download_url;
    if (app.offers && typeof app.offers === 'object') {
        app.offers.url = APP_STORE_URL;
    }
    app.dateModified = HOME_UPDATED_ISO;
    if (SOFTWARE_APPLICATION_AGGREGATE_RATING) {
        app.aggregateRating = { ...SOFTWARE_APPLICATION_AGGREGATE_RATING };
    } else {
        delete app.aggregateRating;
    }
    app.image = data.meta?.og_logo || DEFAULT_OG_LOGO;
    const shots = Array.isArray(data.screenshots?.items) ? data.screenshots.items : [];
    app.screenshot = shots.length
        ? shots.map((shot) => absoluteSiteUrl(shot.src))
        : `${SITE_URL}img/screenshots/1.webp`;
}

function buildWebsiteStructuredData(data) {
    const fallbackName = data.meta?.og_site_name || data.header?.app_name || DEFAULT_SITE_NAME;
    if (!data.seo.structured_data.website) {
        data.seo.structured_data.website = {
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: fallbackName,
            description: stripHtml(data.meta?.description),
            inLanguage: data.meta?.lang,
            url: data.meta?.canonical || SITE_URL
        };
        return;
    }
    if (typeof data.seo.structured_data.website === 'object') {
        const website = data.seo.structured_data.website;
        website.url = data.meta?.canonical;
        website.name = website.name || fallbackName;
        website.description = website.description || stripHtml(data.meta?.description);
        website.inLanguage = website.inLanguage || data.meta?.lang;
        delete website.potentialAction;
    }
}

function buildHowToStructuredData(data) {
    const howto = data.seo.structured_data.howto;
    if (!howto || typeof howto !== 'object') {
        return;
    }
    if (!Array.isArray(howto.step)) {
        howto.step = [];
    }
    if (howto.step[0] && typeof howto.step[0] === 'object') {
        howto.step[0].url = APP_STORE_URL;
    }
}

function buildFaqStructuredData(data) {
    const items = Array.isArray(data.seo?.faq) ? data.seo.faq : [];
    data.seo.structured_data.faqpage = {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: items.map((faq) => ({
            '@type': 'Question',
            name: stripHtml(faq?.question),
            acceptedAnswer: {
                '@type': 'Answer',
                text: stripHtml(faq?.answer)
            }
        }))
    };
}

function buildBreadcrumbStructuredData(data) {
    data.seo.breadcrumb_home = data.seo.breadcrumb_home || data.meta?.title || 'Home';
    data.seo.structured_data.breadcrumb_list = {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: [
            {
                '@type': 'ListItem',
                position: 1,
                name: data.seo.breadcrumb_home,
                item: data.meta?.canonical
            }
        ]
    };
}

function preparePageData(data, lang) {
    normalizeMeta(data, lang);
    normalizeFooter(data, lang);
    ensureSeoShape(data);
    applyAppStoreFromConstants(data, lang);
    setSeoLastUpdatedFromBuild(data, lang);
    buildWebPageStructuredData(data);
    buildOrganizationStructuredData(data);
    buildSoftwareApplicationStructuredData(data);
    buildWebsiteStructuredData(data);
    buildHowToStructuredData(data);
    buildFaqStructuredData(data);
    buildBreadcrumbStructuredData(data);
    return data;
}

function getValue(obj, keyPath) {
    return keyPath.split('.').reduce((value, key) => {
        if (value && typeof value === 'object' && key in value) {
            return value[key];
        }
        return undefined;
    }, obj);
}

function getValueFromContext(context, keyPath) {
    const direct = getValue(context, keyPath);
    if (direct !== undefined) {
        return direct;
    }
    if (!keyPath.includes('.')) {
        return undefined;
    }
    const parts = keyPath.split('.');
    const first = parts[0];
    if (first in context) {
        const firstValue = context[first];
        if (firstValue && typeof firstValue === 'object' && firstValue !== null) {
            const rest = parts.slice(1).join('.');
            return rest ? getValue(firstValue, rest) : firstValue;
        }
    }
    return undefined;
}

function warnForTemplateIssue(lang, message) {
    console.warn(`Warning [${lang}]: ${message}`);
}

const LOOP_PLACEHOLDER_ROOTS = new Set([
    'item', 'feature', 'section', 'lang', 'screenshot', 'fact', 'row', 'faq', 'step', 'guide', 'para', 'tip', 'link', 'stat'
]);

function shouldWarnMissingVar(pathExpression) {
    if (pathExpression.startsWith('seo.structured_data.')) {
        return false;
    }
    const root = pathExpression.split('.')[0];
    return !LOOP_PLACEHOLDER_ROOTS.has(root);
}

function applyFilters(value, filters, rawKey, lang) {
    let output = value;
    for (const filter of filters) {
        if (filter === 'json') {
            output = JSON.stringify(output);
        } else if (filter === 'text') {
            output = stripHtml(String(output));
        } else if (filter === 'attr') {
            output = String(output).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        } else {
            warnForTemplateIssue(lang, `Unknown filter "${filter}" in ${rawKey}`);
        }
    }
    return output;
}

const BLOCK_TAG_RE = /\{\{\s*(#each\s+([^\s]+)\s+as\s+\|([^|]+)\||#if\s+([^}\s]+)|\/each|\/if)\s*\}\}/g;

function replaceVariables(template, context, lang) {
    return template.replace(/\{\{([^}]+)\}\}/g, (match, key) => {
        const rawKey = key.trim();
        if (rawKey.startsWith('#') || rawKey.startsWith('/') || rawKey.startsWith('>')) {
            return match;
        }
        const [pathExpression, ...filters] = rawKey
            .split('|')
            .map((part) => part.trim())
            .filter(Boolean);

        const value = getValueFromContext(context, pathExpression);
        if (value === undefined) {
            if (shouldWarnMissingVar(pathExpression)) {
                warnForTemplateIssue(lang, `Variable ${pathExpression} not found in data`);
            }
            return match;
        }

        return applyFilters(value, filters, rawKey, lang);
    });
}

function cleanupJsonArtifacts(content) {
    return content
        .replace(/,\s*\n[\s\n]*\]/g, '\n            ]')
        .replace(/,\s*\]/g, ']');
}

function isTruthy(value) {
    if (value === undefined || value === null || value === false || value === '' || value === 0) {
        return false;
    }
    if (Array.isArray(value)) {
        return value.length > 0;
    }
    return true;
}

/**
 * Find the index of the closing tag that matches the block opened at `openEnd`.
 * Blocks of the same kind nest; `#if` inside `#each` (and vice versa) is fine.
 */
function findMatchingClose(template, openEnd, kind) {
    const re = new RegExp(BLOCK_TAG_RE.source, 'g');
    re.lastIndex = openEnd;
    let depth = 1;
    let m;
    while ((m = re.exec(template))) {
        const tag = m[1];
        if (tag.startsWith(`#${kind}`)) {
            depth += 1;
        } else if (tag === `/${kind}`) {
            depth -= 1;
            if (depth === 0) {
                return { start: m.index, end: m.index + m[0].length };
            }
        }
    }
    return null;
}

/**
 * Renders `{{#each path as |var|}}…{{/each}}` and `{{#if path}}…{{/if}}` blocks recursively,
 * then interpolates `{{path|filter}}` variables.
 */
function renderBlocks(template, context, lang) {
    let output = '';
    let cursor = 0;
    const re = new RegExp(BLOCK_TAG_RE.source, 'g');
    let m;

    while ((m = re.exec(template))) {
        const [full, tag, eachPathRaw, eachVarRaw, ifPathRaw] = m;
        if (tag.startsWith('/')) {
            warnForTemplateIssue(lang, `Unbalanced closing tag ${full}`);
            continue;
        }
        const kind = tag.startsWith('#each') ? 'each' : 'if';
        const close = findMatchingClose(template, m.index + full.length, kind);
        if (!close) {
            warnForTemplateIssue(lang, `Missing closing tag for ${full}`);
            break;
        }

        output += replaceVariables(template.slice(cursor, m.index), context, lang);
        const inner = template.slice(m.index + full.length, close.start);

        if (kind === 'each') {
            const arrayPath = eachPathRaw.trim();
            const variableName = eachVarRaw.trim();
            const array = getValueFromContext(context, arrayPath);
            if (Array.isArray(array)) {
                output += cleanupJsonArtifacts(
                    array
                        .map((item, index) =>
                            renderBlocks(
                                inner,
                                { ...context, [variableName]: item, [`${variableName}_index`]: index + 1, [`${variableName}_is_first`]: index === 0 },
                                lang
                            )
                        )
                        .join('')
                );
            } else if (array != null) {
                warnForTemplateIssue(lang, `${arrayPath} is not an array (got ${typeof array})`);
            } else if (!arrayPath.includes('.')) {
                warnForTemplateIssue(lang, `${arrayPath} is not an array or not found`);
            }
        } else {
            const value = getValueFromContext(context, ifPathRaw.trim());
            if (isTruthy(value)) {
                output += renderBlocks(inner, context, lang);
            }
        }

        cursor = close.end;
        re.lastIndex = close.end;
    }

    output += replaceVariables(template.slice(cursor), context, lang);
    return output;
}

const PARTIALS_DIR = path.join(__dirname, 'partials');
const partialCache = new Map();

/** Inline `{{> name}}` / `{{> name arg="value"}}` partials from `build/partials/name.html` (recursive). */
function inlinePartials(template, depth = 0) {
    if (depth > 10) {
        throw new Error('Partial nesting too deep (cycle?)');
    }
    return template.replace(/\{\{>\s*([\w-]+)((?:\s+[\w-]+="[^"]*")*)\s*\}\}/g, (_, name, rawArgs) => {
        if (!partialCache.has(name)) {
            const partialPath = path.join(PARTIALS_DIR, `${name}.html`);
            if (!fs.existsSync(partialPath)) {
                throw new Error(`Missing partial: ${partialPath}`);
            }
            partialCache.set(name, fs.readFileSync(partialPath, 'utf8'));
        }
        // Arguments (`{{> appstore-button place="hero"}}`) replace `@place@` in the partial's text.
        const args = Object.fromEntries([...(rawArgs || '').matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
        const body = partialCache.get(name).replace(/@([a-z_]+)@/g, (full, key) => {
            if (!(key in args)) {
                throw new Error(`Partial "${name}" needs the argument ${key}="…"`);
            }
            return args[key];
        });
        return inlinePartials(body, depth + 1);
    });
}

/**
 * Localized App Store screenshots: a page of another language shows img/screenshots/<lang>/N.webp instead of
 * img/screenshots/N.webp wherever that localized file exists (`npm run screenshots` downloads them).
 * `label` is the language code or `guide:<lang>:<slug>` / `guides-hub:<lang>`.
 */
function localizeScreenshots(html, label) {
    const parts = String(label).split(':');
    const lang = parts.length > 1 ? parts[1] : parts[0];
    if (!lang || lang === DEFAULT_LANGUAGE) {
        return html;
    }
    return html.replace(/\/img\/screenshots\/(\d+(?:@2x)?\.webp)/g, (full, file) =>
        fs.existsSync(path.join(ROOT_DIR, 'img', 'screenshots', lang, file)) ? `/img/screenshots/${lang}/${file}` : full
    );
}

function renderTemplate(template, data, lang) {
    return localizeScreenshots(cleanupJsonArtifacts(renderBlocks(inlinePartials(template), data, lang)), lang);
}

/* ------------------------------------------------------------------ */
/* Locale fallback                                                     */
/* ------------------------------------------------------------------ */

/**
 * Keys that must never be copied from `en.json` into another locale. `guides` stays English-only
 * (hidden on locale pages via `{{#if guides.items}}`) until it is translated.
 */
const NO_FALLBACK_TOP_LEVEL_KEYS = new Set(['guides']);
// Paths that must never be filled from English: they act as feature switches that only make
// sense together with locale-specific array content (e.g. the optional middle comparison column needs `row.b`).
const NO_FALLBACK_PATHS = new Set(['geo.compare_col_b']);
// Non-linguistic structured-data values: falling back to English here is expected and not reported.
const SILENT_FALLBACK_PATHS = new Set([
    'seo.structured_data.software_application.alternateName',
    'seo.structured_data.software_application.applicationSubCategory',
    'seo.structured_data.software_application.offers.category',
    'seo.structured_data.software_application.author',
    'seo.structured_data.software_application.inLanguage',
    'seo.structured_data.howto.totalTime',
]);

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Fills keys missing from `target` with values from `defaults` (deep). Arrays are copied only
 * when the key is absent, so locale arrays (FAQ, stats, rows) are never mixed with English.
 */
function fillMissingFromDefaults(target, defaults, pathPrefix = '', report = []) {
    for (const key of Object.keys(defaults)) {
        if (!pathPrefix && NO_FALLBACK_TOP_LEVEL_KEYS.has(key)) {
            continue;
        }
        const fullPath = pathPrefix ? `${pathPrefix}.${key}` : key;
        if (NO_FALLBACK_PATHS.has(fullPath)) {
            continue;
        }
        if (!(key in target)) {
            target[key] = JSON.parse(JSON.stringify(defaults[key]));
            if (!SILENT_FALLBACK_PATHS.has(fullPath)) {
                report.push(fullPath);
            }
            continue;
        }
        if (isPlainObject(target[key]) && isPlainObject(defaults[key])) {
            fillMissingFromDefaults(target[key], defaults[key], fullPath, report);
        }
    }
    return report;
}

function applyEnglishFallback(data, lang, defaultRaw) {
    if (lang === DEFAULT_LANGUAGE) {
        return data;
    }
    const filled = fillMissingFromDefaults(data, defaultRaw);
    if (filled.length) {
        console.warn(`Warning [${lang}]: ${filled.length} key(s) fell back to English: ${filled.slice(0, 8).join(', ')}${filled.length > 8 ? ', …' : ''}`);
    }
    return data;
}

/* ------------------------------------------------------------------ */
/* Homepage                                                            */
/* ------------------------------------------------------------------ */

/** Labels of the default locale for card alt texts; set in main() before pages render. */
let guideCardLabels = {};

function guideCardItems(guides, lang) {
    return guides.map((guide) => {
        // Hub card preview: the guide's before/after pair in one picture; the screenshot when there is none yet.
        const pair = BEFORE_AFTER.guides?.[lang === DEFAULT_LANGUAGE ? guide.slug : guide.en_slug];
        const thumb = pair?.thumb && fs.existsSync(path.join(ROOT_DIR, pair.thumb.split('?')[0])) ? pair : null;
        return {
        thumb: thumb ? thumb.thumb : null,
        thumb_width: thumb?.thumb_width,
        thumb_height: thumb?.thumb_height,
        thumb_alt: thumb ? fillLabel(guideCardLabels.ba_thumb_alt || 'Before and after: {look}', { look: thumb.look_name }) : '',
        no_thumb: !thumb,
        slug: guide.slug,
        url: guideUrlForSlug(guide.slug, lang),
        title: guide.card_title || guide.h1,
        summary: guide.card_summary || guide.quick_answer,
        eyebrow: guide.eyebrow,
        screenshot_src: guide.screenshot?.src,
        screenshot_alt: guide.screenshot?.alt
        };
    });
}

/**
 * Homepage guide cards and FAQ "Learn more" links. Only for languages that have their own guide set
 * (`guidesByLang[lang]`); a locale JSON without a `guides` block keeps the section hidden.
 */
function attachGuideCards(data, guidesByLang, lang) {
    const guides = guidesByLang?.[lang];
    if (!Array.isArray(guides) || guides.length === 0 || !data.guides) {
        return;
    }
    data.guides.items = guideCardItems(guides, lang);
    data.guides.hub_url = guideHubUrl(lang);

    const bySlug = new Map(guides.map((guide) => [guide.slug, guide]));

    // Optional hero link to a guide that matches a different search intent than the homepage
    // (e.g. "make the whole iPhone louder" vs "make this file louder").
    const intent = data.hero?.intent_link;
    if (intent?.guide) {
        if (bySlug.has(intent.guide)) {
            intent.url = guideUrlForSlug(intent.guide, lang);
        } else {
            console.warn(`Warning [${lang}]: hero.intent_link points to unknown guide "${intent.guide}"`);
        }
    }
    for (const faq of data.seo?.faq || []) {
        // `guide` may carry an anchor ("slug#section-id") to deep-link the matching section.
        const [slug, anchor] = String(faq.guide || '').split('#');
        if (slug && bySlug.has(slug)) {
            faq.learn_more_url = guideUrlForSlug(slug, lang) + (anchor ? `#${anchor}` : '');
            faq.learn_more_title = bySlug.get(slug).h1;
            // The link text names its destination ("Guide: Disposable camera filter on iPhone"), not "Learn more".
            const linked = bySlug.get(slug);
            faq.learn_more_text = fillLabel(data.faq_section?.learn_more_guide || 'Guide: {title}', { title: linked.card_title || linked.h1 });
        } else if (slug) {
            console.warn(`Warning [${lang}]: FAQ links to unknown guide "${slug}"`);
        }
        // Otherwise an explicit `learn_more_url` / `learn_more_title` in the locale JSON is kept as-is.
        if (faq.learn_more_url && !faq.learn_more_text) {
            faq.learn_more_text = faq.learn_more_title || data.faq_section?.learn_more_label;
        }
    }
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

function buildPage(template, lang, { defaultRaw, guidesByLang }) {
    const outputDir = getOutputDirectory(lang);
    const outputPath = getOutputPath(lang);
    const jsonPath = getJsonPath(lang);

    ensureDirectoryExists(outputDir);
    const raw = applyEnglishFallback(readJsonFile(jsonPath), lang, defaultRaw);
    const data = preparePageData(raw, lang);
    attachGuideCards(data, guidesByLang, lang);
    attachHomePictures(data);
    fs.writeFileSync(outputPath, renderTemplate(template, data, lang), 'utf8');

    console.log(`✅ Successfully built index.html from template and ${lang}.json`);
    console.log(`📁 Output saved to: ${outputPath}`);
}

/* ------------------------------------------------------------------ */
/* Guides                                                              */
/* ------------------------------------------------------------------ */

const GUIDE_TEMPLATE_PATH = path.join(__dirname, 'guide-template.html');
const GUIDES_HUB_TEMPLATE_PATH = path.join(__dirname, 'guides-hub-template.html');

function readGuides(lang = DEFAULT_LANGUAGE) {
    const dir = lang === DEFAULT_LANGUAGE ? GUIDES_DIR : path.join(GUIDES_DIR, lang);
    return getGuideSlugs(lang).map((slug) => {
        const guide = readJsonFile(path.join(dir, `${slug}.json`));
        if (guide.slug && guide.slug !== slug) {
            throw new Error(`Guide file ${lang}/${slug}.json declares slug "${guide.slug}"`);
        }
        guide.slug = slug;
        return guide;
    }).sort((a, b) => {
        // Lower `priority` first (search demand / conversion intent); ties fall back to slug.
        const pa = Number.isFinite(a.priority) ? a.priority : 100;
        const pb = Number.isFinite(b.priority) ? b.priority : 100;
        return pa - pb || a.slug.localeCompare(b.slug);
    });
}

function guidePageMeta(siteData, lang) {
    return {
        html_lang: HTML_LANG_BY_CODE[lang] || lang,
        html_dir: lang === 'he' ? 'rtl' : 'ltr',
        lang,
        language_links: null
    };
}

function guideLabels(siteData) {
    return siteData.guides?.labels || {};
}

/** Guide author from en.json `guides.author` ({ name, url }); null when it is not set. */
function guideAuthor(siteData) {
    const author = siteData.guides?.author;
    return author?.name ? { '@type': 'Person', name: author.name, ...(author.url ? { url: author.url } : {}) } : null;
}

function buildGuideStructuredData(guide, siteData, lang) {
    const url = guideUrlForSlug(guide.slug, lang);
    const homeUrl = siteData.nav?.home_url || SITE_URL;
    const appName = siteData.header?.app_name || DEFAULT_SITE_NAME;
    const labels = guideLabels(siteData);
    const publisher = {
        '@type': 'Organization',
        name: siteData.seo?.structured_data?.organization?.name || 'c-basso',
        url: SITE_URL,
        logo: { '@type': 'ImageObject', url: DEFAULT_OG_LOGO }
    };
    const image = guide.screenshot?.src ? absoluteSiteUrl(guide.screenshot.src) : DEFAULT_OG_LOGO;
    const articleImages = guide.before_after?.after_2x ? [absoluteSiteUrl(guide.before_after.after_2x), image] : [image];

    return {
        article: {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: stripHtml(guide.h1),
            description: stripHtml(guide.description),
            image: articleImages,
            // The person who writes and tests the guides (visible in the byline); the organisation is the publisher.
            author: guideAuthor(siteData) || publisher,
            publisher,
            datePublished: guide.published || guideUpdatedIso(guide),
            dateModified: guideUpdatedIso(guide),
            mainEntityOfPage: url,
            inLanguage: lang,
            about: { '@type': 'MobileApplication', name: appName, url: homeUrl, operatingSystem: 'iOS' }
        },
        howto: {
            '@context': 'https://schema.org',
            '@type': 'HowTo',
            name: stripHtml(guide.steps?.heading || guide.h1),
            description: stripHtml(guide.steps?.intro || guide.quick_answer),
            image,
            totalTime: guide.steps?.total_time || 'PT2M',
            inLanguage: lang,
            tool: [{ '@type': 'HowToTool', name: appName }],
            step: (guide.steps?.items || []).map((step, index) => ({
                '@type': 'HowToStep',
                position: index + 1,
                name: stripHtml(step.name),
                text: stripHtml(step.text),
                url: `${url}#step-${index + 1}`
            }))
        },
        faqpage: {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            inLanguage: lang,
            mainEntity: (guide.faq || []).map((faq) => ({
                '@type': 'Question',
                name: stripHtml(faq.question),
                acceptedAnswer: { '@type': 'Answer', text: stripHtml(faq.answer) }
            }))
        },
        webpage: {
            '@context': 'https://schema.org',
            '@type': 'WebPage',
            name: guide.title,
            url,
            description: stripHtml(guide.description),
            dateModified: guideUpdatedIso(guide),
            inLanguage: lang,
            isPartOf: { '@type': 'WebSite', name: appName, url: homeUrl }
        },
        breadcrumb_list: {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
                { '@type': 'ListItem', position: 1, name: labels.home || 'Home', item: homeUrl },
                { '@type': 'ListItem', position: 2, name: labels.guides || 'Guides', item: guideHubUrl(lang) },
                { '@type': 'ListItem', position: 3, name: stripHtml(guide.h1), item: url }
            ]
        }
    };
}

function prepareGuideData(guide, guides, siteData, lang) {
    const url = guideUrlForSlug(guide.slug, lang);
    const bySlug = new Map(guides.map((item) => [item.slug, item]));
    const related = (guide.related || [])
        .filter((slug) => bySlug.has(slug))
        .map((slug) => {
            const item = bySlug.get(slug);
            return { slug, url: guideUrlForSlug(slug, lang), title: item.card_title || item.h1, eyebrow: item.eyebrow };
        });
    const missingRelated = (guide.related || []).filter((slug) => !bySlug.has(slug));
    if (missingRelated.length) {
        console.warn(`Warning [guide:${lang}:${guide.slug}]: unknown related guide(s): ${missingRelated.join(', ')}`);
    }

    const previewImage = getPreviewImageUrl(lang);
    const steps = guide.steps
        ? { ...guide.steps, items: (guide.steps.items || []).map((step, index) => ({ ...step, number: index + 1 })) }
        : null;
    const sections = (guide.sections || []).map((section) => ({
        ...section,
        id: section.id || slugifyHeading(section.heading),
        ordered: Boolean(section.list && section.ordered),
        unordered: Boolean(section.list && !section.ordered)
    }));
    const cta = guide.cta || siteData.guides?.default_cta || {};
    // Pictures and the campaign code belong to the English guide; a translation points at it with `en_slug`.
    const enSlug = lang === DEFAULT_LANGUAGE ? guide.slug : guide.en_slug;
    const enGuide = lang === DEFAULT_LANGUAGE || !enSlug ? guide : readJsonFile(path.join(GUIDES_DIR, `${enSlug}.json`));
    const campaignCode = guide.ct || enGuide.ct;
    if (!campaignCode) {
        throw new Error(`Guide ${lang}/${guide.slug} has no "ct" (short campaign code, e.g. "disposable")`);
    }
    const page = `g-${campaignCode}`;
    const beforeAfter = beforeAfterData(BEFORE_AFTER.guides?.[enSlug], guideLabels(siteData), guide.before_after || {});
    if (!beforeAfter) {
        console.warn(`Warning [guide:${lang}:${guide.slug}]: no before/after picture (npm run before-after)`);
    }
    const alternates = getGuideAlternates(guide.slug, lang);
    const xDefault = alternates.find((alt) => alt.lang === DEFAULT_LANGUAGE)?.url || url;

    return {
        ...siteData,
        page_type: 'guide',
        store: storeLinks(lang, page),
        guide: {
            ...guide,
            url,
            before_after: beforeAfter,
            // The article shows the before/after pair, not the App Store screenshot; `screenshot` stays in the guide
            // JSON for structured data and as the hub card fallback. `screenshot.hide_in_article` + a caption makes a
            // text callout.
            callout: guide.screenshot?.hide_in_article && guide.screenshot.caption
                ? { text: guide.screenshot.caption }
                : null,
            steps,
            sections,
            related,
            cta,
            updated_iso: guideUpdatedIso(guide),
            updated_label: formatIsoDate(guideUpdatedIso(guide), localeTagForIntl(lang))
        },
        guides: { ...(siteData.guides || {}), hub_url: guideHubUrl(lang) },
        meta: {
            ...siteData.meta,
            title: guide.title,
            description: guide.description,
            keywords: guide.keywords || siteData.meta.keywords,
            canonical: url,
            og_url: url,
            twitter_url: url,
            og_title: guide.og_title || guide.h1,
            og_description: guide.og_description || guide.description,
            twitter_title: guide.og_title || guide.h1,
            twitter_description: guide.og_description || guide.description,
            og_image: previewImage,
            twitter_image: previewImage,
            og_image_alt: siteData.meta.og_image_alt,
            twitter_image_alt: siteData.meta.twitter_image_alt,
            og_type: 'article',
            itunes_app: smartBannerContent(lang, page),
            alternate_languages: alternates.map((alt) => ({ ...alt, lang: alt.hreflang })),
            alternate_default: xDefault,
            ...guidePageMeta(siteData, lang)
        },
        seo: {
            ...siteData.seo,
            structured_data: buildGuideStructuredData({ ...guide, before_after: beforeAfter }, siteData, lang)
        }
    };
}

function buildGuides(guides, siteData, lang = DEFAULT_LANGUAGE) {
    if (guides.length === 0) {
        return;
    }
    const template = fs.readFileSync(GUIDE_TEMPLATE_PATH, 'utf8');
    for (const guide of guides) {
        const outputPath = guideOutputPathFor(guide.slug, lang);
        ensureDirectoryExists(path.dirname(outputPath));
        const data = prepareGuideData(guide, guides, siteData, lang);
        fs.writeFileSync(outputPath, renderTemplate(template, data, `guide:${lang}:${guide.slug}`), 'utf8');
        console.log(`✅ Built guide ${lang}/${guide.slug}`);
    }
    console.log();
}

function buildGuidesHub(guides, siteData, lang = DEFAULT_LANGUAGE) {
    if (guides.length === 0 || !fs.existsSync(GUIDES_HUB_TEMPLATE_PATH)) {
        return;
    }
    const template = fs.readFileSync(GUIDES_HUB_TEMPLATE_PATH, 'utf8');
    const hub = siteData.guides?.hub || {};
    const labels = guideLabels(siteData);
    const hubUrl = guideHubUrl(lang);
    const homeUrl = siteData.nav?.home_url || SITE_URL;
    const previewImage = getPreviewImageUrl(lang);
    const items = guideCardItems(guides, lang);
    const alternates = getGuideHubAlternates();

    const data = {
        ...siteData,
        page_type: 'hub',
        store: storeLinks(lang, 'guides'),
        guides: { ...siteData.guides, items, hub_url: hubUrl, hub },
        meta: {
            ...siteData.meta,
            title: hub.title,
            description: hub.description,
            keywords: hub.keywords || siteData.meta.keywords,
            canonical: hubUrl,
            og_url: hubUrl,
            twitter_url: hubUrl,
            og_title: hub.h1,
            og_description: hub.description,
            twitter_title: hub.h1,
            twitter_description: hub.description,
            og_image: previewImage,
            twitter_image: previewImage,
            itunes_app: smartBannerContent(lang, 'guides'),
            alternate_languages: alternates.map((alt) => ({ ...alt, lang: alt.hreflang })),
            alternate_default: GUIDES_HUB_URL,
            ...guidePageMeta(siteData, lang)
        },
        seo: {
            ...siteData.seo,
            structured_data: {
                collection: {
                    '@context': 'https://schema.org',
                    '@type': 'CollectionPage',
                    name: hub.h1,
                    description: stripHtml(hub.description),
                    url: hubUrl,
                    dateModified: guides.map(guideUpdatedIso).sort().pop() || HOME_UPDATED_ISO,
                    inLanguage: lang,
                    isPartOf: { '@type': 'WebSite', name: siteData.header?.app_name || DEFAULT_SITE_NAME, url: homeUrl }
                },
                item_list: {
                    '@context': 'https://schema.org',
                    '@type': 'ItemList',
                    itemListElement: items.map((item, index) => ({
                        '@type': 'ListItem',
                        position: index + 1,
                        name: stripHtml(item.title),
                        url: item.url
                    }))
                },
                breadcrumb_list: {
                    '@context': 'https://schema.org',
                    '@type': 'BreadcrumbList',
                    itemListElement: [
                        { '@type': 'ListItem', position: 1, name: labels.home || 'Home', item: homeUrl },
                        { '@type': 'ListItem', position: 2, name: labels.guides || 'Guides', item: hubUrl }
                    ]
                }
            }
        }
    };

    const outputPath = guideHubOutputPath(lang);
    ensureDirectoryExists(path.dirname(outputPath));
    fs.writeFileSync(outputPath, renderTemplate(template, data, `guides-hub:${lang}`), 'utf8');
    console.log(`✅ Built guides hub (${lang}) -> ${outputPath}`);
    console.log();
}

/* ------------------------------------------------------------------ */

function main() {
    const missing = getMissingTranslationFiles();
    if (missing.length > 0) {
        console.error(
            `❌ Missing translation files: ${missing.map((item) => `${item.lang}: ${path.basename(item.jsonPath)}`).join(', ')}`
        );
        process.exit(1);
    }

    assertStyleCssExists();
    syncWebManifest();
    writeUrlsFile();

    const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
    const guidesByLang = Object.fromEntries(GUIDE_LANGUAGES.map((lang) => [lang, readGuides(lang)]));
    for (const [lang, list] of Object.entries(guidesByLang)) {
        FOOTER_GUIDES_BY_LANG[lang] = list.slice(0, FOOTER_GUIDE_COUNT).map((guide) => ({
            url: guideUrlForSlug(guide.slug, lang),
            title: guide.card_title || guide.h1
        }));
    }
    const guides = guidesByLang[DEFAULT_LANGUAGE] || [];
    const defaultRaw = readJsonFile(getJsonPath(DEFAULT_LANGUAGE));
    guideCardLabels = defaultRaw.guides?.labels || {};
    const defaultData = preparePageData(JSON.parse(JSON.stringify(defaultRaw)), DEFAULT_LANGUAGE);
    const localizedGuides = Object.fromEntries(
        Object.entries(guidesByLang).filter(([lang]) => lang !== DEFAULT_LANGUAGE)
    );
    writeLlmsFile(defaultData, guides, localizedGuides);

    for (const lang of LANGUAGES) {
        try {
            buildPage(template, lang, { defaultRaw, guidesByLang });
        } catch (error) {
            console.error(`❌ Error building ${lang}:`, error.message);
            process.exit(1);
        }
    }
    console.log();

    try {
        for (const lang of GUIDE_LANGUAGES) {
            const siteData = lang === DEFAULT_LANGUAGE
                ? defaultData
                : preparePageData(applyEnglishFallback(readJsonFile(getJsonPath(lang)), lang, defaultRaw), lang);
            if (!siteData.guides?.labels) {
                throw new Error(`build/${lang}.json has guides in build/guides/${lang}/ but no "guides" block`);
            }
            buildGuides(guidesByLang[lang], siteData, lang);
            buildGuidesHub(guidesByLang[lang], siteData, lang);
        }
    } catch (error) {
        console.error('❌ Error building guides:', error.message);
        process.exit(1);
    }
}

main();
