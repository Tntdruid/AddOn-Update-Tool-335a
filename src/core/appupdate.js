'use strict';

/** Where releases of this app are published. */
const APP_REPO = 'Tntdruid/AddOn-Update-Tool-335a';

/**
 * Compare two versions like "0.4.1" / "v0.10.0" numerically.
 * Pre-release suffixes ("1.0.0-beta") sort before the plain version.
 * @returns {number} <0 if a<b, 0 if equal, >0 if a>b
 */
function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d+(?:\.\d+)*)(?:-(.+))?$/.exec(String(v || '').trim());
    if (!m) return null;
    return { nums: m[1].split('.').map(Number), pre: m[2] || null };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    const d = (pa.nums[i] || 0) - (pb.nums[i] || 0);
    if (d) return d;
  }
  if (pa.pre && !pb.pre) return -1;
  if (!pa.pre && pb.pre) return 1;
  return 0;
}

/**
 * Ask GitHub for the latest published release (drafts and pre-releases are
 * excluded by the API) and compare it with the running version.
 * @param {{json:(url:string)=>Promise<any>}} http
 * @param {string} current running version, e.g. "0.4.1"
 * @returns {Promise<{available:boolean, current:string, latest:string, url:string, notes:string,
 *   publishedAt:string|null, download:{name:string, url:string, size:number}|null}>}
 */
async function checkAppUpdate(http, current, repo = APP_REPO) {
  const rel = await http.json(`https://api.github.com/repos/${repo}/releases/latest`);
  const latest = String(rel.tag_name || '').replace(/^v/, '');
  if (!latest) throw new Error('The latest release has no version tag');
  const exe = (rel.assets || []).find((a) => /\.exe$/i.test(a.name));
  return {
    available: compareVersions(latest, current) > 0,
    current,
    latest,
    url: rel.html_url || `https://github.com/${repo}/releases/latest`,
    notes: String(rel.body || ''),
    publishedAt: rel.published_at || null,
    download: exe ? { name: exe.name, url: exe.browser_download_url, size: exe.size } : null,
  };
}

module.exports = { compareVersions, checkAppUpdate, APP_REPO };
