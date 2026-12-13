// Checks GitHub for a newer release of the app, at most once a day unless asked.
// Releases come from .github/workflows/release.yml: tag v1.2.0 -> release with MyBudget-v1.2.0.apk.

export const RELEASES_URL = 'https://api.github.com/repos/EeZhe07/MyBudgetApp/releases/latest';
// Only offer downloads from this repository's own release files.
const DOWNLOAD_PREFIX = 'https://github.com/EeZhe07/MyBudgetApp/releases/download/';
export const CHECK_EVERY = 24 * 60 * 60 * 1000;

export function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text ?? '').trim());
  return match ? match.slice(1).map(Number) : null;
}

export function isNewer(candidate, current) {
  const next = parseVersion(candidate);
  const now = parseVersion(current);
  if (!next || !now) return false;
  for (let i = 0; i < 3; i += 1) {
    if (next[i] !== now[i]) return next[i] > now[i];
  }
  return false;
}

// The APK a release offers, or null when it is not a usable app release.
export function releaseApk(release) {
  if (!release || release.draft || release.prerelease || !parseVersion(release.tag_name)) return null;
  const asset = (release.assets ?? []).find(item =>
    /\.apk$/i.test(item?.name ?? '') && String(item.browser_download_url ?? '').startsWith(DOWNLOAD_PREFIX));
  if (!asset) return null;
  return {
    version: parseVersion(release.tag_name).join('.'),
    url: asset.browser_download_url,
    size: Number(asset.size) || 0,
    publishedAt: release.published_at ?? null,
  };
}

async function fetchLatest(fetchImpl, timeout) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeout) : null;
  try {
    const response = await fetchImpl(RELEASES_URL, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller?.signal,
    });
    if (response.status === 404) return null; // No release published yet.
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return releaseApk(await response.json());
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('GitHub did not answer in time');
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Returns { latest, checkedAt }: latest is the newer release ({ version, url, ... }) or null.
// storage: { read(), write(value) } keeps the last answer so the daily check needs no network.
export async function checkForUpdate({
  currentVersion, storage, fetchImpl = fetch, now = Date.now(), force = false, timeout = 15000,
}) {
  if (!parseVersion(currentVersion)) throw new Error('Unknown app version');
  const saved = await storage.read().catch(() => null);
  let latest;
  let checkedAt;
  if (!force && saved && Number.isFinite(saved.checkedAt) && saved.checkedAt <= now && now - saved.checkedAt < CHECK_EVERY) {
    latest = saved.latest ? releaseApk(saved.latest.release) : null;
    checkedAt = saved.checkedAt;
  } else {
    const release = await fetchLatest(fetchImpl, timeout);
    latest = release;
    checkedAt = now;
    await storage.write({ checkedAt, latest: release ? { release: toRelease(release) } : null }).catch(() => {});
  }
  return { latest: latest && isNewer(latest.version, currentVersion) ? latest : null, checkedAt };
}

// Saved in GitHub's shape so a cached answer goes through the same checks as a fresh one.
function toRelease(apk) {
  return {
    tag_name: 'v' + apk.version, published_at: apk.publishedAt,
    assets: [{ name: apk.url.split('/').pop(), browser_download_url: apk.url, size: apk.size }],
  };
}
