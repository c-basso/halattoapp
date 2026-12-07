/**
 * App Store screenshots for the site: `npm run screenshots` downloads the current iPhone screenshots of the listing
 * and writes img/screenshots/N.webp (460×995) and N@2x.webp (920×1990), then rebuilds the pages.
 *
 * The list below is the US listing as of 2026-12-01, in store order. When the listing changes, open
 * https://apps.apple.com/us/app/id6758913511, copy the new image URLs (everything up to the file name, without the
 * size suffix) and update `SHOTS`; titles and alt texts of the strip live in build/en.json → tools.items.
 * Needs network access and ffmpeg (the store serves 458×995, one frame is scaled to the 460×995 the layout uses).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const CDN = 'https://is1-ssl.mzstatic.com/image/thumb/';
const SHOTS = [
    'PurpleSource211/v4/5e/79/09/5e790983-53df-e42f-f7bf-45d3ccb5dcb5/01_hero_12_framed.png',
    'PurpleSource221/v4/63/f8/7d/63f87d4c-a0b1-3671-cf5a-032f0ed30c6c/02_camera_12_framed.png',
    'PurpleSource221/v4/3f/ee/a5/3feea5b7-832f-fc3a-2807-d2e59cfaae44/03_cameras_12_framed.png',
    'PurpleSource211/v4/57/b3/ce/57b3cef6-9eee-b465-b940-34137954ed28/04_digital_12_framed.png',
    'PurpleSource221/v4/0b/78/cc/0b78cc1e-b949-5c68-d4be-7dd2bf59b136/05_disposable_12_framed.png',
    'PurpleSource211/v4/3f/fe/00/3ffe0032-7368-989e-1576-c69d427a5b2f/06_aging_12_framed.png',
    'PurpleSource211/v4/9f/99/8d/9f998dee-6a23-0759-4aab-bbb0345ff664/07_roll_12_framed.png',
    'PurpleSource211/v4/eb/dd/37/ebdd3745-4690-f52f-6416-6e86b541b308/08_datestamp_12_framed.png',
    'PurpleSource211/v4/77/ce/90/77ce901e-c10b-4710-f360-ddfe4394ab6d/09_recipe_12_framed.png',
    'PurpleSource221/v4/a5/cd/a0/a5cda0ce-f343-71f0-9f26-0fe31660538a/10_video_12_framed.png'
];
/**
 * Localized listings, in store order: written to img/screenshots/<lang>/ and used by the pages of that language
 * (build/build.js → localizeScreenshots). URLs come from https://itunes.apple.com/lookup?id=6758913511&country=<cc>
 * → screenshotUrls. Japan (country=jp) as of 2026-12-07.
 */
const LOCALIZED_SHOTS = {
    ja: [
        'PurpleSource211/v4/be/64/b5/be64b5ad-c4c9-14af-e19d-3b3e2c74e3cb/01_hero_12_framed.png',
        'PurpleSource221/v4/86/94/d1/8694d193-3da1-be38-d7a1-6a2c0a74b1c2/02_camera_12_framed.png',
        'PurpleSource211/v4/aa/ae/7e/aaae7e64-eb98-5bf9-9bf2-e4bb488e7389/03_cameras_12_framed.png',
        'PurpleSource221/v4/97/6a/55/976a557d-65ce-b409-49bb-e7cb6339f9f3/04_digital_12_framed.png',
        'PurpleSource211/v4/4e/39/15/4e391563-2efa-924a-3d57-55506d9fc166/05_disposable_12_framed.png',
        'PurpleSource211/v4/02/7f/64/027f6472-70a1-95e9-39a0-f50ac8698d6c/06_aging_12_framed.png',
        'PurpleSource221/v4/8d/0b/d6/8d0bd6b1-61ab-a7bd-3994-9e4f73c1c4dc/07_roll_12_framed.png',
        'PurpleSource221/v4/03/d0/f1/03d0f1a3-ecb7-82c4-98b0-c62f69fcd8ab/08_datestamp_12_framed.png',
        'PurpleSource221/v4/45/a3/8a/45a38abf-eb70-47b0-35db-be9c2630501e/09_recipe_12_framed.png',
        'PurpleSource221/v4/2a/cc/5c/2acc5c8f-1f87-d03e-e52f-3f6e31e21c1e/10_video_12_framed.png'
    ]
};
const OUT_DIR = path.join(__dirname, '..', 'img', 'screenshots');
const SIZES = [
    { suffix: '', width: 460, height: 995 },
    { suffix: '@2x', width: 920, height: 1990 }
];

async function fetchSet(shots, outDir, label) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'halatto-shots-'));
    fs.mkdirSync(outDir, { recursive: true });
    for (const [index, shot] of shots.entries()) {
        const source = path.join(tmp, `${index + 1}.png`);
        const response = await fetch(`${CDN}${shot}/1290x2796bb.png`);
        if (!response.ok) {
            throw new Error(`Screenshot ${index + 1}: HTTP ${response.status} for ${shot} (has the listing changed? update SHOTS)`);
        }
        fs.writeFileSync(source, Buffer.from(await response.arrayBuffer()));
        for (const { suffix, width, height } of SIZES) {
            const output = path.join(outDir, `${index + 1}${suffix}.webp`);
            execFileSync('ffmpeg', [
                '-v', 'error', '-y', '-i', source, '-vf', `scale=${width}:${height}:flags=lanczos`,
                '-frames:v', '1', '-c:v', 'libwebp', '-quality', '84', output
            ]);
        }
        console.log(`✅ ${label} ${index + 1}: ${path.basename(shot)}`);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`📁 ${outDir}`);
}

/** `npm run screenshots` fetches every set; `node build/fetch-screenshots.js ja` only that language. */
async function main() {
    const only = process.argv[2];
    if (!only || only === 'en') {
        await fetchSet(SHOTS, OUT_DIR, 'en');
    }
    for (const [lang, shots] of Object.entries(LOCALIZED_SHOTS)) {
        if (!only || only === lang) {
            await fetchSet(shots, path.join(OUT_DIR, lang), lang);
        }
    }
}

main().catch((error) => {
    console.error(`❌ ${error.message}`);
    process.exit(1);
});
