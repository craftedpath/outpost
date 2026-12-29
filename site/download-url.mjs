import { execFileSync } from 'node:child_process';

const UPDATE_URL_KEYCHAIN_SERVICE = 'com.orbit.update-url';

function httpsUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    let parsed;
    try {
        parsed = new URL(raw);
    } catch {
        throw new Error(`The download link is not a valid URL: ${raw}`);
    }
    if (parsed.protocol !== 'https:') {
        throw new Error(`The download link must use https://: ${raw}`);
    }
    return parsed.href.replace(/\/+$/, '');
}

function readKeychain(service) {
    if (process.platform !== 'darwin') return '';
    try {
        return execFileSync(
            '/usr/bin/security',
            ['find-generic-password', '-s', service, '-w'],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
        ).trim();
    } catch {
        return '';
    }
}

/**
 * The address of the Mac download button, or "" when no update server is set up.
 *
 * ORBIT_DOWNLOAD_URL wins. Otherwise the link is the update server's stable
 * /download address, taken from ORBIT_UPDATE_URL or the macOS Keychain item the
 * release scripts save (com.orbit.update-url). With none of them the site says
 * "Coming soon" and has no download button.
 */
export function resolveDownloadUrl(env = process.env, keychain = readKeychain) {
    const explicit = httpsUrl(env.ORBIT_DOWNLOAD_URL);
    if (explicit) return explicit;
    const updateServer =
        httpsUrl(env.ORBIT_UPDATE_URL) ||
        httpsUrl(keychain(UPDATE_URL_KEYCHAIN_SERVICE));
    return updateServer ? `${updateServer}/download` : '';
}
