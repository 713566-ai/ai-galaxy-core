'use strict';

const https = require('https');
const { err } = require('../../../kernel/errors');
const { resolveAuthToken } = require('../../config');

const GITHUB_API_BASE = 'https://api.github.com';

function defaultHttpsGetJson(urlStr, opts = {}) {
  const timeoutMs = opts.timeoutMs || 6000;
  const maxBytes = opts.maxResponseBytes || 512 * 1024;
  const allowedHosts = new Set((opts.allowedHosts || ['api.github.com']).map(h => String(h).toLowerCase()));

  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch (_) {
    return Promise.reject(err('validation.invalid', 'invalid request URL'));
  }
  if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname.toLowerCase())) {
    return Promise.reject(err('auth.forbidden', `blocked URL host or protocol: ${parsed.hostname}`));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };

    const req = https.request({
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: `${parsed.pathname}${parsed.search}`,
      method: 'GET',
      headers: opts.headers || {},
    }, (res) => {
      const status = res.statusCode || 0;
      // Never follow redirects automatically (SSRF protection)
      if (status >= 300 && status < 400) {
        res.resume();
        return finish(reject, err('auth.forbidden', `unexpected redirect status ${status}`, { status }));
      }

      const chunks = [];
      let totalBytes = 0;
      res.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          req.destroy();
          return finish(reject, err('limit.exceeded', `response exceeded maxResponseBytes (${maxBytes})`));
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        let json = null;
        if (body.length > 0) {
          try {
            json = JSON.parse(body);
          } catch (_) {
            return finish(reject, err('schema.invalid', 'invalid JSON response from external source'));
          }
        }
        finish(resolve, { status, headers: res.headers || {}, data: json });
      });
      res.on('error', (e) => finish(reject, err('network.error', e.message)));
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish(reject, err('network.timeout', `request timed out after ${timeoutMs}ms`));
    });
    req.on('error', (e) => finish(reject, err('network.error', e.message)));
    req.end();
  });
}

function sleepMs(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise(resolve => setTimeout(resolve, ms));
}

class GitHubSource {
  constructor(config, deps = {}) {
    this.id = 'github';
    this.baseUrl = GITHUB_API_BASE;
    this.config = config;
    this._requestImpl = deps.requestImpl || defaultHttpsGetJson;
    this._lastRequestAt = 0;
  }

  async _waitRateInterval() {
    const gap = this.config.minRequestIntervalMs || 0;
    if (gap <= 0) return;
    const elapsed = Date.now() - this._lastRequestAt;
    if (elapsed < gap) await sleepMs(gap - elapsed);
    this._lastRequestAt = Date.now();
  }

  _buildHeaders(options) {
    const headers = {
      'Accept': 'application/vnd.github+json',
      'User-Agent': this.config.userAgent,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    const token = resolveAuthToken(options);
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  }

  async search(query, options = {}) {
    if (!this.config.networkEnabled || options.networkEnabled === false) {
      throw err('network.disabled', 'network discovery is disabled');
    }
    const perPage = Math.max(1, Math.min(this.config.maxResultsPerQuery, Number(options.maxResults) || this.config.maxResultsPerQuery));
    const url = `${GITHUB_API_BASE}/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=${perPage}`;

    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch (_) {
      throw err('validation.invalid', 'invalid GitHub search URL');
    }
    if (parsedUrl.protocol !== 'https:' || !this.config.allowedHosts.includes(parsedUrl.hostname.toLowerCase())) {
      throw err('auth.forbidden', 'disallowed GitHub API host');
    }

    const maxAttempts = 1 + (this.config.maxRetries || 0);
    let lastError = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await this._waitRateInterval();
      let res;
      try {
        res = await this._requestImpl(url, {
          timeoutMs: this.config.requestTimeoutMs,
          maxResponseBytes: this.config.maxResponseBytes,
          allowedHosts: this.config.allowedHosts,
          headers: this._buildHeaders(options),
        });
      } catch (e) {
        lastError = e;
        if (e.code === 'network.timeout' && attempt + 1 < maxAttempts) continue;
        throw e;
      }

      if (!res || typeof res.status !== 'number') {
        throw err('schema.invalid', 'malformed HTTP response wrapper');
      }

      if (res.status === 429 || (res.status === 403 && res.headers && String(res.headers['x-ratelimit-remaining']) === '0')) {
        const retrySec = Number(res.headers && res.headers['retry-after']);
        const waitMs = Number.isFinite(retrySec) && retrySec > 0
          ? Math.min(this.config.retryAfterCapMs, retrySec * 1000)
          : Math.min(this.config.retryAfterCapMs, 500);
        if (attempt + 1 < maxAttempts) {
          await sleepMs(waitMs);
          continue;
        }
        throw err('network.rate_limited', `GitHub API rate limit (HTTP ${res.status})`, {
          status: res.status,
          retryAfterMs: waitMs,
        });
      }

      if (res.status < 200 || res.status >= 300) {
        throw err('network.http_error', `GitHub API returned HTTP ${res.status}`, { status: res.status });
      }

      if (!res.data || typeof res.data !== 'object' || !Array.isArray(res.data.items)) {
        throw err('schema.invalid', 'GitHub API payload missing items array');
      }

      return res.data.items.slice(0, perPage).map(item => ({
        repoId: item && item.id,
        fullName: item && item.full_name,
        description: item && item.description,
        url: item && item.html_url,
        language: item && item.language,
        topics: item && item.topics,
        stars: item && item.stargazers_count,
        forks: item && item.forks_count,
        createdAt: item && item.created_at,
        updatedAt: item && item.updated_at,
        pushedAt: item && item.pushed_at,
        license: item && item.license ? {
          key: item.license.key || null,
          name: item.license.name || null,
          spdxId: item.license.spdx_id || null,
        } : null,
        latestRelease: item && item.latest_release ? {
          tagName: item.latest_release.tag_name || null,
          publishedAt: item.latest_release.published_at || null,
        } : null,
        archived: Boolean(item && item.archived),
        fork: Boolean(item && item.fork),
      }));
    }

    throw lastError || err('network.error', 'GitHub source search failed');
  }
}

module.exports = {
  GITHUB_API_BASE,
  GitHubSource,
  defaultHttpsGetJson,
};
