const express = require('express');
const http = require('http');
const https = require('https');
const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');
const { BoundedCache } = require('../services/cache');
const { updateEnvVars } = require('../services/envStore');
const { getOrCreateSessionJar } = require('../services/cookieJar');
const { getGotScraping } = require('../services/kickApi');
const {
    escapeHtml,
    validateExternalUrl,
    isStreamElementsUrl,
    requireSameOrigin
} = require('../services/security');

const proxyHttp = axios.create({
    httpAgent: new http.Agent({ keepAlive: true, maxSockets: 64 }),
    httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 64 })
});

const spaChunkMissCache = new BoundedCache(300, 60 * 1000);

function isCacheableStaticPath(urlPath) {
    const clean = String(urlPath || '').split('?')[0].toLowerCase();
    return /\.(?:js|mjs|css|woff2?|ttf|svg|png|jpe?g|webp|gif|ico)$/.test(clean);
}

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MAX_REDIRECTS = 8;

const FORWARDABLE_REQUEST_HEADERS = new Set([
    'accept',
    'accept-language',
    'authorization',
    'content-type',
    'range',
    'x-csrf-token',
    'x-xsrf-token',
    'x-requested-with',
    'x-api-key',
    'x-client-id',
    'client-id',
    'x-apollo-operation-name',
    'apollographql-client-name',
    'apollographql-client-version'
]);

function createProxyRouter() {
    const router = express.Router();

    // Preserve raw bodies for multipart/form-data and text/plain proxied requests
    router.use(
        ['/api/unframe-proxy', '/api/streamelements-proxy', '/api/proxy-asset'],
        express.raw({ type: ['multipart/form-data', 'text/plain', 'application/octet-stream'], limit: '10mb' })
    );

    let activeProxyOrigin = 'https://streamelements.com';
    let activeAssetDir = 'https://streamelements.com/assets/dashboard/';
    let currentStreamElementsToken = process.env.STREAMELEMENTS_JWT_TOKEN || '';

    const OAUTH_PROVIDER_PATTERNS = [
        'accounts.google.com',
        'appleid.apple.com',
        'id.twitch.tv',
        'id.kick.com',
        'oauth.kick.com',
        'id.streamelements.com',
        'auth.streamelements.com',
        'api.streamelements.com/kappa/v2/channels/login',
        'discord.com/oauth2',
        'discord.com/api/oauth2',
        'login.microsoftonline.com',
        'login.live.com',
        'facebook.com/dialog/oauth',
        'steamcommunity.com/openid',
        'accounts.spotify.com',
        'github.com/login/oauth',
        'api.twitter.com/oauth',
        'twitter.com/i/oauth',
        'x.com/i/oauth',
        'auth0.com/authorize',
        'auth0.com/u/login',
        'streamlabs.com/api/v5/login',
        'streamlabs.com/slobs/login'
    ];

    function safeLogUrl(rawUrl) {
        if (!rawUrl || typeof rawUrl !== 'string') return '(empty)';
        try {
            const p = new URL(rawUrl);
            // Omit query strings/fragments so tokens, OAuth codes, and secrets never appear in logs
            return `${p.origin}${p.pathname}`;
        } catch (e) {
            return String(rawUrl).slice(0, 120);
        }
    }

    function isOAuthProviderUrl(rawUrl) {
        if (!rawUrl || typeof rawUrl !== 'string') return false;
        const lower = rawUrl.toLowerCase();
        return OAUTH_PROVIDER_PATTERNS.some(p => lower.includes(p));
    }

    function cleanOAuthReturnParams(rawUrl, localOrigin, remoteOrigin) {
        try {
            const parsed = new URL(rawUrl);
            const returnKeys = ['return', 'return_url', 'returnTo', 'next', 'continue', 'redirect', 'redirect_to'];
            for (const key of returnKeys) {
                const val = parsed.searchParams.get(key);
                if (val && localOrigin && remoteOrigin && val.startsWith(localOrigin)) {
                    parsed.searchParams.set(key, remoteOrigin + val.slice(localOrigin.length));
                }
            }
            return parsed.href;
        } catch (e) {
            return rawUrl;
        }
    }

    const SE_SPA_PREFIXES = [
        '/dashboard',
        '/activity-feed',
        '/login',
        '/logout',
        '/account',
        '/overlays',
        '/chatstats',
        '/tip'
    ];

    function isSameHostUrl(rawUrl, host) {
        if (!rawUrl || !host) return false;
        try {
            return new URL(rawUrl).host.toLowerCase() === String(host).toLowerCase();
        } catch (e) {
            return false;
        }
    }

    function isStreamElementsRefererPath(pathname) {
        if (!pathname) return false;
        return SE_SPA_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(prefix + '/'));
    }

    function isFromSplitViewIframe(req) {
        const fetchDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
        const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
        const referer = String(req.headers.referer || '');
        const host = req.get('host');
        const sameHostRef = isSameHostUrl(referer, host);

        let fromProxyReferer = false;
        if (sameHostRef) {
            try {
                const refPath = new URL(referer).pathname;
                fromProxyReferer =
                    refPath.startsWith('/api/unframe-proxy') ||
                    refPath.startsWith('/api/streamelements-proxy') ||
                    isStreamElementsRefererPath(refPath);
            } catch (e) {}
        }

        const sameOriginIframe = fetchDest === 'iframe' && (!fetchSite || fetchSite === 'same-origin' || sameHostRef);
        return sameOriginIframe || fromProxyReferer;
    }

    function resolveSessionTarget(req, jar) {
        let targetOrigin = (jar && jar.lastOrigin) || activeProxyOrigin || 'https://streamelements.com';
        let assetDir = (jar && jar.lastAssetDir) || activeAssetDir || `${targetOrigin}/assets/dashboard/`;
        const referer = String(req.headers.referer || '');

        if (referer) {
            try {
                const refUrl = new URL(referer);
                const rawTarget = refUrl.searchParams.get('url');
                if (rawTarget) {
                    const parsed = new URL(rawTarget);
                    targetOrigin = parsed.origin;
                    assetDir = rawTarget.substring(0, rawTarget.lastIndexOf('/') + 1);
                } else if (isSameHostUrl(referer, req.get('host')) && isStreamElementsRefererPath(refUrl.pathname)) {
                    targetOrigin = 'https://streamelements.com';
                    assetDir = 'https://streamelements.com/assets/dashboard/';
                }
            } catch (e) {}
        }

        return { targetOrigin, assetDir };
    }

    function buildStreamElementsAuthHeaders(token, existingCookie = '') {
        if (!token) return {};
        const cookieParts = [
            existingCookie,
            `id_token_creator=${token}`,
            `se-token=${token}`,
            `token=${token}`
        ].filter(Boolean);
        return {
            'Authorization': `Bearer ${token}`,
            'Cookie': cookieParts.join('; ')
        };
    }

    function inferContentType(urlPath, upstreamType) {
        let ct = upstreamType || '';
        const cleanPath = (urlPath || '').split('?')[0].toLowerCase();
        if (!ct || ct === 'application/octet-stream') {
            if (cleanPath.endsWith('.js') || cleanPath.endsWith('.mjs')) ct = 'application/javascript; charset=utf-8';
            else if (cleanPath.endsWith('.css')) ct = 'text/css; charset=utf-8';
            else if (cleanPath.endsWith('.json')) ct = 'application/json; charset=utf-8';
            else if (cleanPath.endsWith('.svg')) ct = 'image/svg+xml';
            else if (cleanPath.endsWith('.png')) ct = 'image/png';
            else if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) ct = 'image/jpeg';
            else if (cleanPath.endsWith('.webp')) ct = 'image/webp';
            else if (cleanPath.endsWith('.woff2')) ct = 'font/woff2';
            else if (cleanPath.endsWith('.woff')) ct = 'font/woff';
            else ct = 'application/octet-stream';
        }
        return ct;
    }

    function getRequestProtocol(req) {
        return String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    }

    function rewriteCssUrls(css, baseUrl, localProxyPrefix) {
        if (!css || typeof css !== 'string') return css;

        // Rewrite @import "path.css" and @import url("path.css")
        let out = css.replace(/@import\s+(?:url\(\s*)?(['"])([^'"]+)\1\s*\)?/gi, (match, _q, rawUrl) => {
            const trimmed = rawUrl.trim();
            if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith(localProxyPrefix)) return match;
            try {
                const abs = new URL(trimmed, baseUrl).href;
                return `@import url("${localProxyPrefix}${encodeURIComponent(abs)}")`;
            } catch (e) {
                return match;
            }
        });

        // Rewrite url(...)
        out = out.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (match, _q, rawUrl) => {
            const trimmed = rawUrl.trim();
            if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('#') || trimmed.startsWith(localProxyPrefix)) {
                return match;
            }
            try {
                const abs = new URL(trimmed, baseUrl).href;
                return `url("${localProxyPrefix}${encodeURIComponent(abs)}")`;
            } catch (e) {
                return match;
            }
        });

        return out;
    }

    function rewriteSrcset(srcset, baseUrl, localProxyPrefix) {
        if (!srcset || typeof srcset !== 'string') return srcset;
        return srcset
            .split(',')
            .map((entry) => {
                const parts = entry.trim().split(/\s+/);
                if (!parts[0] || parts[0].startsWith('data:')) return entry;
                try {
                    const abs = new URL(parts[0], baseUrl).href;
                    parts[0] = localProxyPrefix + encodeURIComponent(abs);
                    return parts.join(' ');
                } catch (e) {
                    return entry;
                }
            })
            .join(', ');
    }

    function serializeBody(req) {
        if (!req.body || req.method === 'GET' || req.method === 'HEAD') return undefined;
        if (Buffer.isBuffer(req.body)) return req.body;
        if (req.is('application/x-www-form-urlencoded')) {
            return new URLSearchParams(req.body).toString();
        }
        if (typeof req.body === 'object' && Object.keys(req.body).length === 0) {
            return undefined;
        }
        return req.body;
    }

    function extractForwardHeaders(req, targetUrl) {
        const parsed = new URL(targetUrl);
        const headers = {
            'User-Agent': DEFAULT_UA,
            'Accept-Language': req.headers['accept-language'] || 'en-US,en;q=0.9',
            // Rewrite Origin & Referer to target origin so CSRF checks on login POSTs succeed
            'Referer': targetUrl
        };

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            headers['Origin'] = parsed.origin;
        }

        for (const [k, v] of Object.entries(req.headers || {})) {
            const lower = k.toLowerCase();
            if (!v) continue;
            if (
                FORWARDABLE_REQUEST_HEADERS.has(lower) ||
                (lower.startsWith('x-') && !lower.startsWith('x-forwarded-') && lower !== 'x-real-ip' && lower !== 'x-se-token')
            ) {
                headers[k] = v;
            }
        }

        if (!headers.accept && !headers.Accept) {
            headers['Accept'] = '*/*';
        }
        return headers;
    }

    /**
     * Fetches a remote URL while managing per-session cookies across EVERY redirect hop,
     * re-validating redirect targets against SSRF, and retrying WAF/Cloudflare 403/503 GETs via got-scraping.
     */
    async function fetchWithSessionJar({ jar, req, initialUrl, method, body, isDocument = false, timeout = 15000 }) {
        let currentUrl = initialUrl;
        let currentMethod = (method || 'GET').toUpperCase();
        let currentBody = body;

        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
            const check = await validateExternalUrl(currentUrl);
            if (!check.ok) {
                console.warn(`[Proxy] Blocked URL (hop ${hop}): ${safeLogUrl(currentUrl)} — ${check.error}`);
                const err = new Error(check.error);
                err.statusCode = 403;
                throw err;
            }
            currentUrl = check.url;

            const headers = extractForwardHeaders(req, currentUrl);
            if (isDocument) {
                headers['Accept'] = 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';
                headers['Upgrade-Insecure-Requests'] = '1';
                headers['Sec-Fetch-Dest'] = 'document';
                headers['Sec-Fetch-Mode'] = 'navigate';
                headers['Sec-Fetch-Site'] = 'same-origin';
            }

            const jarCookie = jar.getCookieHeader(currentUrl);
            if (jarCookie) {
                headers['Cookie'] = jarCookie;
            }

            if (isStreamElementsUrl(currentUrl)) {
                const seToken = req.headers['x-se-token'] || req.query.se_token || currentStreamElementsToken;
                if (seToken) {
                    Object.assign(headers, buildStreamElementsAuthHeaders(seToken, headers['Cookie'] || ''));
                }
            }

            let status;
            let resHeaders;
            let resData;

            const axiosResp = await proxyHttp({
                method: currentMethod,
                url: currentUrl,
                headers,
                data: currentBody,
                responseType: 'arraybuffer',
                timeout,
                maxRedirects: 0, // Manual redirect loop captures Set-Cookie at every hop!
                maxContentLength: 25 * 1024 * 1024,
                validateStatus: () => true
            });

            status = axiosResp.status;
            resHeaders = axiosResp.headers || {};
            resData = Buffer.isBuffer(axiosResp.data) ? axiosResp.data : Buffer.from(axiosResp.data || '');

            // Retry Cloudflare / WAF 403 or 503 blocks on GET using got-scraping Chrome TLS fingerprint
            const isWafBlocked = currentMethod === 'GET' && (status === 403 || status === 503 || resHeaders['cf-mitigated']);
            if (isWafBlocked) {
                try {
                    const gotScraping = await getGotScraping();
                    const gotHeaders = {};
                    if (headers['Cookie']) gotHeaders['cookie'] = headers['Cookie'];
                    if (headers['Authorization']) gotHeaders['authorization'] = headers['Authorization'];
                    if (headers['Referer']) gotHeaders['referer'] = headers['Referer'];

                    const scraped = await gotScraping({
                        url: currentUrl,
                        headers: gotHeaders,
                        responseType: 'buffer',
                        followRedirect: false,
                        throwHttpErrors: false,
                        timeout: { request: timeout }
                    });

                    if (scraped.statusCode && scraped.statusCode < 400) {
                        status = scraped.statusCode;
                        resHeaders = scraped.headers || {};
                        resData = Buffer.isBuffer(scraped.body) ? scraped.body : Buffer.from(scraped.body || '');
                    } else if (isDocument) {
                        console.warn(`[Proxy] WAF fallback still returned HTTP ${scraped.statusCode || 'unknown'} for ${safeLogUrl(currentUrl)}`);
                    }
                } catch (e) {
                    if (isDocument) {
                        console.warn(`[Proxy] WAF fallback failed for ${safeLogUrl(currentUrl)}: ${e.message}`);
                    }
                }
            }

            // Persist all cookies from this hop into the session jar (critical for 302 login flows!)
            if (resHeaders['set-cookie']) {
                jar.setCookiesFromHeaders(resHeaders['set-cookie'], currentUrl);
            }

            // Handle HTTP redirects manually
            if ([301, 302, 303, 307, 308].includes(status) && resHeaders.location && hop < MAX_REDIRECTS) {
                try {
                    currentUrl = new URL(resHeaders.location, currentUrl).href;
                } catch (e) {
                    break;
                }
                if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
                    currentMethod = 'GET';
                    currentBody = undefined;
                }
                continue;
            }

            return { status, headers: resHeaders, data: resData, finalUrl: currentUrl };
        }

        throw new Error('Too many redirects');
    }

    // === StreamElements JWT token persistence (kept for existing SE users) ===
    router.post('/api/streamelements-token', requireSameOrigin, async (req, res) => {
        const { token } = req.body || {};
        if (!token || typeof token !== 'string' || !token.trim()) {
            return res.status(400).json({ error: 'Token is required', message: 'Token is required' });
        }
        currentStreamElementsToken = token.trim().replace(/[\r\n\0]/g, '');
        await updateEnvVars({ STREAMELEMENTS_JWT_TOKEN: currentStreamElementsToken });
        return res.json({ success: true, hasToken: true });
    });

    router.get('/api/streamelements-token', (_req, res) => {
        res.json({ hasToken: !!currentStreamElementsToken });
    });

    // === Fast Embed Strategy Resolver (auto-chooses Direct native framing vs Unframe Proxy) ===
    router.get('/api/resolve-embed', async (req, res) => {
        const validation = await validateExternalUrl(req.query.url);
        if (!validation.ok) {
            return res.status(400).json({ directAllowed: false, error: validation.error });
        }

        const targetUrl = validation.url;
        let headers = {};
        let finalUrl = targetUrl;
        let statusCode = 200;

        try {
            const headResp = await proxyHttp.head(targetUrl, {
                headers: { 'User-Agent': DEFAULT_UA },
                timeout: 2500,
                maxRedirects: 5,
                validateStatus: () => true
            });
            statusCode = headResp.status;
            headers = headResp.headers || {};
            if (headResp.request?.res?.responseUrl) {
                finalUrl = headResp.request.res.responseUrl;
            }
            // Some servers return 405/403 on HEAD without security headers; fallback to aborted GET
            if (headResp.status === 405 || headResp.status === 403 || headResp.status === 503) {
                throw new Error('HEAD not informative');
            }
        } catch (e) {
            try {
                const getResp = await proxyHttp.get(targetUrl, {
                    headers: { 'User-Agent': DEFAULT_UA },
                    timeout: 2500,
                    maxRedirects: 5,
                    responseType: 'stream',
                    validateStatus: () => true
                });
                statusCode = getResp.status;
                headers = getResp.headers || {};
                if (getResp.request?.res?.responseUrl) {
                    finalUrl = getResp.request.res.responseUrl;
                }
                if (getResp.data && typeof getResp.data.destroy === 'function') {
                    getResp.data.destroy();
                }
            } catch (e2) {
                console.warn(`[Proxy] resolve-embed probe failed for ${safeLogUrl(targetUrl)}: ${e2.message}`);
                // If unreachable via quick header check, default to proxy so WAF fallback can handle it
                return res.json({ directAllowed: false, finalUrl });
            }
        }

        // WAF/blocked responses (403/503/etc.) often omit X-Frame-Options; route through proxy instead
        if (statusCode >= 400 || isOAuthProviderUrl(finalUrl)) {
            if (statusCode >= 400) {
                console.warn(`[Proxy] resolve-embed HTTP ${statusCode} for ${safeLogUrl(finalUrl)} — routing via proxy`);
            }
            return res.json({ directAllowed: false, finalUrl });
        }

        const xfo = String(headers['x-frame-options'] || '').toLowerCase();
        const csp = String(headers['content-security-policy'] || '').toLowerCase();
        const blockedByXfo = xfo.includes('deny') || xfo.includes('sameorigin');

        let blockedByCsp = false;
        if (csp.includes('frame-ancestors')) {
            const match = csp.match(/frame-ancestors\s+([^;]+)/);
            if (match) {
                const fa = match[1].trim();
                blockedByCsp = !fa.split(/\s+/).includes('*');
            }
        }

        return res.json({
            directAllowed: !blockedByXfo && !blockedByCsp,
            finalUrl
        });
    });

    // === Client-side document.cookie sync into server session jar ===
    router.post('/api/proxy-cookie', requireSameOrigin, (req, res) => {
        const { url, cookie } = req.body || {};
        if (!url || !cookie || typeof url !== 'string' || typeof cookie !== 'string') {
            return res.status(400).json({ ok: false });
        }
        const { jar } = getOrCreateSessionJar(req, res);
        jar.setCookie(cookie, url);
        return res.json({ ok: true });
    });

    // === Client-side Split View error & auth-block logger (redacts query strings/tokens) ===
    router.post('/api/proxy-log', requireSameOrigin, (req, res) => {
        const { event, url, detail } = req.body || {};
        const safeEvent = String(event || 'unknown').replace(/[\r\n]/g, '').slice(0, 40);
        const safeDetail = String(detail || '').replace(/[\r\n]/g, '').slice(0, 160);
        console.warn(`[Proxy][Client] ${safeEvent}: ${safeLogUrl(url)}${safeDetail ? ' — ' + safeDetail : ''}`);
        return res.status(204).end();
    });

    // === Root-relative /assets/* proxy for SPAs ===
    router.get('/assets/*', async (req, res) => {
        const { jar } = getOrCreateSessionJar(req, res);
        const { targetOrigin } = resolveSessionTarget(req, jar);

        const targetUrl = `${targetOrigin}${req.originalUrl}`;
        const validation = await validateExternalUrl(targetUrl);
        if (!validation.ok) return res.status(403).send('Blocked URL');

        try {
            const result = await fetchWithSessionJar({
                jar,
                req,
                initialUrl: validation.url,
                method: 'GET',
                timeout: 10000
            });
            res.setHeader('Content-Type', inferContentType(req.path, result.headers['content-type']));
            if (result.status === 200 && isCacheableStaticPath(req.path)) {
                res.setHeader('Cache-Control', 'private, max-age=300');
            }
            res.removeHeader('X-Frame-Options');
            res.removeHeader('Content-Security-Policy');
            return res.status(result.status).send(result.data);
        } catch (e) {
            console.warn(`[Proxy] /assets fetch failed for ${safeLogUrl(validation.url)}: ${e.message}`);
            return res.status(404).send('Not Found');
        }
    });

    function sendOAuthCompanionCard(res, rawAuthUrl, localOrigin, prevOrigin) {
        const cleanAuthUrl = cleanOAuthReturnParams(rawAuthUrl, localOrigin, prevOrigin);
        let providerHost = '';
        try { providerHost = new URL(cleanAuthUrl).hostname; } catch (e) {}
        console.warn(`[Proxy] OAuth iframe sign-in intercepted for ${safeLogUrl(cleanAuthUrl)} (from ${safeLogUrl(prevOrigin)})`);
        const safeAuthUrl = escapeHtml(cleanAuthUrl);
        const safeHost = escapeHtml(providerHost || 'This website');
        res.removeHeader('X-Frame-Options');
        res.removeHeader('Content-Security-Policy');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.status(200).send(`
            <!DOCTYPE html>
            <html>
            <body style="margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#12131a;color:#e3e5eb;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:28px;text-align:center;box-sizing:border-box;">
                <div style="font-size:2.6rem;margin-bottom:10px;">🔐</div>
                <h2 style="margin:0 0 8px 0;font-size:1.3rem;color:#ffffff;">Sign In Requires a Separate Window</h2>
                <p style="color:#9aa1b8;max-width:460px;line-height:1.5;margin:0 0 22px 0;font-size:0.94rem;">
                    <strong>${safeHost}</strong> blocks embedded iframe sign-ins for account security (OAuth/SSO &amp; anti-phishing protection). Open it in a side-by-side companion window to sign in normally with your browser session.
                </p>
                <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
                    <a href="${safeAuthUrl}" target="_blank" rel="noopener noreferrer" style="background:linear-gradient(90deg,#58a6ff,#9146FF);color:#fff;text-decoration:none;padding:10px 22px;border-radius:8px;font-weight:600;font-size:0.94rem;box-shadow:0 4px 14px rgba(88,166,255,0.3);">Open Sign-In in Companion Window ↗</a>
                    <button onclick="history.back()" style="background:#252838;color:#d0d4e4;border:1px solid #383c54;padding:10px 18px;border-radius:8px;font-weight:600;cursor:pointer;font-size:0.94rem;">← Back</button>
                </div>
                <script>
                    try {
                        if (window.parent && window.parent !== window) {
                            window.parent.postMessage({
                                type: 'cc-proxy-auth-required',
                                url: ${JSON.stringify(cleanAuthUrl)},
                                providerHost: ${JSON.stringify(providerHost)}
                            }, '*');
                        }
                    } catch (e) {}
                </script>
            </body>
            </html>
        `);
    }

    // === Universal Session-Aware Un-Framing Proxy ===
    const handleUnframeProxy = async (req, res) => {
        const rawTargetUrl = req.query.url || (req.body && req.body.url);
        const validation = await validateExternalUrl(rawTargetUrl);
        if (!validation.ok) {
            console.warn(`[Proxy] Rejected unframe-proxy request (${safeLogUrl(rawTargetUrl)}): ${validation.error}`);
            return res.status(validation.error === 'Missing URL' ? 400 : 403).send(validation.error);
        }

        const { jar } = getOrCreateSessionJar(req, res);
        const protocol = getRequestProtocol(req);
        const host = req.get('host');
        const localOrigin = `${protocol}://${host}`;
        const localProxyPrefix = `${localOrigin}/api/proxy-asset?url=`;
        const localUnframePrefix = `${localOrigin}/api/unframe-proxy?url=`;

        try {
            if (isOAuthProviderUrl(validation.url)) {
                const { targetOrigin: prevOrigin } = resolveSessionTarget(req, jar);
                return sendOAuthCompanionCard(res, validation.url, localOrigin, prevOrigin);
            }

            const result = await fetchWithSessionJar({
                jar,
                req,
                initialUrl: validation.url,
                method: req.method,
                body: serializeBody(req),
                isDocument: true,
                timeout: 15000
            });

            const finalUrl = result.finalUrl;
            const parsedFinal = new URL(finalUrl);
            const contentType = String(result.headers['content-type'] || '');

            if (isOAuthProviderUrl(finalUrl)) {
                const { targetOrigin: prevOrigin } = resolveSessionTarget(req, jar);
                return sendOAuthCompanionCard(res, finalUrl, localOrigin, prevOrigin);
            }

            if (!contentType.includes('text/html')) {
                const ct = inferContentType(parsedFinal.pathname, contentType);
                res.setHeader('Content-Type', ct);
                res.removeHeader('X-Frame-Options');
                res.removeHeader('Content-Security-Policy');
                return res.status(result.status).send(result.data);
            }

            let html = result.data.toString('utf8');
            const origin = parsedFinal.origin;
            const isSeTarget = isStreamElementsUrl(finalUrl);
            activeProxyOrigin = origin;
            activeAssetDir = finalUrl.substring(0, finalUrl.lastIndexOf('/') + 1);
            jar.lastOrigin = origin;
            jar.lastAssetDir = activeAssetDir;

            const $ = cheerio.load(html);

            // Strip embedded CSP meta tags so they don't block our proxy shim or asset proxy
            $('meta[http-equiv]').each((_, el) => {
                const equiv = ($(el).attr('http-equiv') || '').toLowerCase().trim();
                if (equiv === 'content-security-policy' || equiv === 'content-security-policy-report-only') {
                    $(el).remove();
                } else if (equiv === 'refresh') {
                    const content = $(el).attr('content') || '';
                    const updated = content.replace(/url\s*=\s*(['"]?)([^'";]+)\1/i, (m, _q, u) => {
                        try {
                            const abs = new URL(u.trim(), finalUrl).href;
                            return `url=${localUnframePrefix}${encodeURIComponent(abs)}`;
                        } catch (e) {
                            return m;
                        }
                    });
                    $(el).attr('content', updated);
                }
            });

            const clientVisibleCookies = jar.getClientVisibleCookiePairs(finalUrl);
            const safeSeTokenJson = isSeTarget && currentStreamElementsToken
                ? JSON.stringify(currentStreamElementsToken)
                : null;
            const baseTag = isSeTarget ? '<base href="/">' : `<base href="${escapeHtml(origin)}/">`;

            const injectedScripts = `
                ${baseTag}
                <script>
                    (function() {
                        const _realParent = window.parent;
                        let CURRENT_URL = ${JSON.stringify(finalUrl)};
                        let REMOTE_ORIGIN = ${JSON.stringify(origin)};
                        const LOCAL_ORIGIN = ${JSON.stringify(localOrigin)};
                        const LOCAL_PROXY_PREFIX = ${JSON.stringify(localProxyPrefix)};
                        const LOCAL_UNFRAME_PREFIX = ${JSON.stringify(localUnframePrefix)};
                        const COOKIE_SYNC_URL = LOCAL_ORIGIN + '/api/proxy-cookie';

                        function notifyParentNav(url, title) {
                            try {
                                if (_realParent && _realParent !== window) {
                                    _realParent.postMessage({ type: 'cc-proxy-nav', url: url || CURRENT_URL, title: title || document.title || '' }, '*');
                                }
                            } catch (e) {}
                        }

                        function isOwnProxyPath(u) {
                            if (!u || typeof u !== 'string') return false;
                            return u.startsWith(LOCAL_ORIGIN + '/api/proxy-') ||
                                u.startsWith(LOCAL_ORIGIN + '/api/unframe-proxy') ||
                                u.startsWith(LOCAL_ORIGIN + '/api/streamelements-proxy') ||
                                u.startsWith('/api/proxy-') ||
                                u.startsWith('/api/unframe-proxy') ||
                                u.startsWith('/api/streamelements-proxy');
                        }

                        function unwrapProxyUrl(u) {
                            if (!u || typeof u !== 'string') return '';
                            const s = u.trim();
                            if (isOwnProxyPath(s)) {
                                try {
                                    const parsed = new URL(s, LOCAL_ORIGIN);
                                    const inner = parsed.searchParams.get('url');
                                    if (inner) return inner;
                                } catch (e) {}
                            }
                            return s;
                        }

                        function resolveRemoteUrl(u) {
                            const unwrapped = unwrapProxyUrl(u);
                            if (!unwrapped) return '';
                            try {
                                const parsed = new URL(unwrapped, CURRENT_URL);
                                if (parsed.origin === LOCAL_ORIGIN && !isOwnProxyPath(parsed.pathname)) {
                                    return REMOTE_ORIGIN + parsed.pathname + parsed.search + parsed.hash;
                                }
                                return parsed.href;
                            } catch (e) {
                                return unwrapped;
                            }
                        }

                        function shouldSkipRewrite(u) {
                            if (!u || typeof u !== 'string') return true;
                            const s = u.trim();
                            return !s || s.startsWith('data:') || s.startsWith('blob:') || s.startsWith('javascript:') ||
                                s.startsWith('about:') || s.startsWith('#') || s.startsWith('mailto:') || s.startsWith('tel:') ||
                                isOwnProxyPath(s);
                        }

                        function toProxyAsset(u) {
                            if (shouldSkipRewrite(u)) return u;
                            try {
                                const abs = resolveRemoteUrl(u);
                                if (!abs || isOwnProxyPath(abs)) return u;
                                return LOCAL_PROXY_PREFIX + encodeURIComponent(abs);
                            } catch (e) { return u; }
                        }

                        function toProxyPage(u) {
                            if (shouldSkipRewrite(u)) return u;
                            try {
                                const abs = resolveRemoteUrl(u);
                                if (!abs || isOwnProxyPath(abs)) return u;
                                return LOCAL_UNFRAME_PREFIX + encodeURIComponent(abs);
                            } catch (e) { return u; }
                        }

                        // 1. Neutralize frame-busters cleanly
                        try {
                            Object.defineProperty(window, 'top', { get: () => window, configurable: true });
                            Object.defineProperty(window, 'parent', { get: () => window, configurable: true });
                            Object.defineProperty(window, 'frameElement', { get: () => null, configurable: true });
                        } catch (e) {}

                        // 2. Virtual document.cookie bridge synced with server-side ProxyCookieJar
                        try {
                            const cookieMap = new Map();
                            const initialPairs = ${JSON.stringify(clientVisibleCookies)};
                            for (const pair of initialPairs) {
                                const idx = pair.indexOf('=');
                                if (idx > 0) cookieMap.set(pair.slice(0, idx), pair.slice(idx + 1));
                            }
                            const _origFetchForCookie = window.fetch ? window.fetch.bind(window) : null;
                            Object.defineProperty(document, 'cookie', {
                                configurable: true,
                                get() {
                                    return Array.from(cookieMap.entries()).map(([k, v]) => k + '=' + v).join('; ');
                                },
                                set(rawVal) {
                                    if (typeof rawVal !== 'string') return;
                                    const first = rawVal.split(';')[0] || '';
                                    const eq = first.indexOf('=');
                                    if (eq > 0) {
                                        const k = first.slice(0, eq).trim();
                                        const v = first.slice(eq + 1).trim();
                                        if (/max-age\s*=\s*0/i.test(rawVal)) cookieMap.delete(k);
                                        else cookieMap.set(k, v);
                                    }
                                    try {
                                        const payload = JSON.stringify({ url: CURRENT_URL, cookie: rawVal });
                                        if (navigator.sendBeacon) {
                                            navigator.sendBeacon(COOKIE_SYNC_URL, new Blob([payload], { type: 'application/json' }));
                                        } else if (_origFetchForCookie) {
                                            _origFetchForCookie(COOKIE_SYNC_URL, {
                                                method: 'POST',
                                                credentials: 'same-origin',
                                                headers: { 'Content-Type': 'application/json' },
                                                body: payload,
                                                keepalive: true
                                            }).catch(() => {});
                                        }
                                    } catch (e) {}
                                }
                            });
                        } catch (e) {}

                        // Safe #root fallback for React SPAs
                        try {
                            const _origGetElem = document.getElementById.bind(document);
                            document.getElementById = function(id) {
                                let el = _origGetElem(id);
                                if (!el && id === 'root') {
                                    el = document.querySelector('#root');
                                    if (!el && document.body) {
                                        el = document.createElement('div');
                                        el.id = 'root';
                                        document.body.prepend(el);
                                    }
                                }
                                return el;
                            };
                        } catch (e) {}

                        ${safeSeTokenJson ? `
                        try {
                            const seTok = ${safeSeTokenJson};
                            localStorage.setItem("StreamElements.id_token", seTok);
                            localStorage.setItem("se-token", seTok);
                            localStorage.setItem("token", seTok);
                        } catch (e) {}
                        ` : ''}

                        // 3. Intercept fetch (preserves credentials so server session cookie jar stays attached)
                        try {
                            const _origFetch = window.fetch;
                            if (_origFetch) {
                                window.fetch = function(resource, init) {
                                    try {
                                        const u = typeof resource === 'string' ? resource : (resource && resource.url ? resource.url : '');
                                        if (!shouldSkipRewrite(u)) {
                                            const proxied = toProxyAsset(u);
                                            const nextInit = Object.assign({}, init || {}, { credentials: 'same-origin' });
                                            if (typeof resource === 'string') {
                                                return _origFetch(proxied, nextInit);
                                            }
                                            return _origFetch(new Request(proxied, resource), nextInit);
                                        }
                                    } catch (err) {}
                                    return _origFetch(resource, init);
                                };
                            }
                        } catch (e) {}

                        // 4. Intercept XMLHttpRequest
                        try {
                            const _origXhrOpen = XMLHttpRequest.prototype.open;
                            XMLHttpRequest.prototype.open = function(method, u, ...args) {
                                try {
                                    if (typeof u === 'string' && !shouldSkipRewrite(u)) {
                                        u = toProxyAsset(u);
                                    }
                                } catch (err) {}
                                return _origXhrOpen.call(this, method, u, ...args);
                            };
                        } catch (e) {}

                        // 5. Intercept navigator.sendBeacon
                        try {
                            const _origBeacon = navigator.sendBeacon && navigator.sendBeacon.bind(navigator);
                            if (_origBeacon) {
                                navigator.sendBeacon = function(u, data) {
                                    if (typeof u === 'string' && !shouldSkipRewrite(u)) {
                                        u = toProxyAsset(u);
                                    }
                                    return _origBeacon(u, data);
                                };
                            }
                        } catch (e) {}

                        // 6. Intercept history.pushState / replaceState so SPAs keep their real pathname without SecurityError
                        try {
                            const wrapHistory = (origFn) => function(state, title, url) {
                                try {
                                    if (url !== undefined && url !== null && String(url) !== '') {
                                        const resolved = resolveRemoteUrl(String(url));
                                        if (resolved && /^https?:\/\//i.test(resolved)) {
                                            const parsed = new URL(resolved);
                                            CURRENT_URL = resolved;
                                            REMOTE_ORIGIN = parsed.origin;
                                            notifyParentNav(CURRENT_URL, document.title);
                                            const collidesWithApp = parsed.pathname.startsWith('/api/') ||
                                                parsed.pathname.startsWith('/socket.io') ||
                                                parsed.pathname === '/obs.html';
                                            const safeLocalUrl = collidesWithApp
                                                ? LOCAL_UNFRAME_PREFIX + encodeURIComponent(resolved)
                                                : parsed.pathname + parsed.search + parsed.hash;
                                            return origFn.call(this, state, title, safeLocalUrl);
                                        }
                                    }
                                } catch (err) {}
                                return origFn.call(this, state, title, url);
                            };
                            history.pushState = wrapHistory(history.pushState);
                            history.replaceState = wrapHistory(history.replaceState);
                        } catch (e) {}

                        // 7. Intercept dynamic script/link/img/iframe injections used by Webpack/Vite/Next.js SPAs
                        try {
                            const _origSetAttr = Element.prototype.setAttribute;
                            Element.prototype.setAttribute = function(name, value) {
                                try {
                                    const lower = String(name).toLowerCase();
                                    if (lower === 'integrity' || lower === 'crossorigin') return;
                                    const tag = this.tagName;
                                    if (lower === 'src' && (tag === 'SCRIPT' || tag === 'IMG' || tag === 'SOURCE' || tag === 'VIDEO' || tag === 'AUDIO')) {
                                        value = toProxyAsset(String(value));
                                    } else if (lower === 'src' && tag === 'IFRAME') {
                                        value = toProxyPage(String(value));
                                    } else if (lower === 'href' && tag === 'LINK') {
                                        value = toProxyAsset(String(value));
                                    } else if (lower === 'action' && tag === 'FORM') {
                                        value = toProxyPage(String(value));
                                    }
                                } catch (e) {}
                                return _origSetAttr.call(this, name, value);
                            };

                            const patchProp = (Proto, prop, rewriter) => {
                                const desc = Object.getOwnPropertyDescriptor(Proto, prop);
                                if (!desc || !desc.set) return;
                                Object.defineProperty(Proto, prop, {
                                    configurable: true,
                                    enumerable: desc.enumerable,
                                    get() { return desc.get.call(this); },
                                    set(v) { return desc.set.call(this, rewriter(String(v))); }
                                });
                            };
                            patchProp(HTMLScriptElement.prototype, 'src', toProxyAsset);
                            patchProp(HTMLLinkElement.prototype, 'href', toProxyAsset);
                            patchProp(HTMLImageElement.prototype, 'src', toProxyAsset);
                            patchProp(HTMLIFrameElement.prototype, 'src', toProxyPage);
                        } catch (e) {}

                        // 8. Intercept ALL form submissions (including forms without an action attribute)
                        window.addEventListener('submit', function(e) {
                            try {
                                const form = e.target;
                                if (form && form.tagName === 'FORM') {
                                    const rawAction = form.getAttribute('action') || CURRENT_URL;
                                    if (!rawAction.startsWith(LOCAL_ORIGIN + '/api/unframe-proxy')) {
                                        form.setAttribute('action', toProxyPage(rawAction));
                                    }
                                }
                            } catch (err) {}
                        }, true);

                        // 9. OAuth / external popup detection & Navigation API interception
                        const OAUTH_PATTERNS = ${JSON.stringify(OAUTH_PROVIDER_PATTERNS)};
                        function isExternalOAuth(u) {
                            if (!u) return false;
                            const s = String(u).toLowerCase();
                            return OAUTH_PATTERNS.some(p => s.includes(p));
                        }

                        function cleanOAuthUrl(rawUrl) {
                            try {
                                const parsed = new URL(rawUrl);
                                const returnKeys = ['return', 'return_url', 'returnTo', 'next', 'continue', 'redirect', 'redirect_to'];
                                for (const k of returnKeys) {
                                    const v = parsed.searchParams.get(k);
                                    if (v && v.startsWith(LOCAL_ORIGIN)) {
                                        parsed.searchParams.set(k, REMOTE_ORIGIN + v.slice(LOCAL_ORIGIN.length));
                                    }
                                }
                                return parsed.href;
                            } catch (e) {
                                return rawUrl;
                            }
                        }

                        function requestParentAuthHelper(rawUrl) {
                            const cleanUrl = cleanOAuthUrl(rawUrl);
                            let providerHost = '';
                            try { providerHost = new URL(cleanUrl).hostname; } catch (e) {}
                            if (_realParent && _realParent !== window) {
                                _realParent.postMessage({
                                    type: 'cc-proxy-auth-required',
                                    url: cleanUrl,
                                    siteUrl: CURRENT_URL,
                                    providerHost
                                }, '*');
                                return true;
                            }
                            return false;
                        }

                        // Intercept JS-initiated cross-origin navigations (window.location.href = "https://...")
                        // BEFORE Chrome navigates directly to an X-Frame-Options: DENY page ("refused to connect")!
                        try {
                            if (window.navigation && typeof window.navigation.addEventListener === 'function') {
                                window.navigation.addEventListener('navigate', function(e) {
                                    try {
                                        if (!e || !e.cancelable || !e.destination || !e.destination.url) return;
                                        const destUrl = e.destination.url;
                                        if (destUrl.startsWith('about:') || destUrl.startsWith('javascript:') || destUrl.startsWith('blob:')) return;
                                        const parsedDest = new URL(destUrl);
                                        if (parsedDest.origin === LOCAL_ORIGIN) return;

                                        // Cancel direct cross-origin escape so Chrome never shows "<domain> refused to connect"
                                        e.preventDefault();
                                        if (isExternalOAuth(destUrl)) {
                                            if (!requestParentAuthHelper(destUrl)) {
                                                window.open(cleanOAuthUrl(destUrl), '_blank', 'noopener,noreferrer');
                                            }
                                        } else {
                                            setTimeout(() => {
                                                window.location.href = LOCAL_UNFRAME_PREFIX + encodeURIComponent(destUrl);
                                            }, 0);
                                        }
                                    } catch (err) {}
                                });
                            }
                        } catch (e) {}

                        try {
                            const _origOpen = window.open;
                            window.open = function(url, name, specs) {
                                if (url) {
                                    try {
                                        const abs = resolveRemoteUrl(String(url));
                                        if (abs && /^https?:\/\//i.test(abs) && !abs.startsWith(LOCAL_ORIGIN)) {
                                            if (isExternalOAuth(abs)) {
                                                if (requestParentAuthHelper(abs)) return null;
                                                return _origOpen.call(window, cleanOAuthUrl(abs), '_blank', 'noopener,noreferrer');
                                            }
                                            // Open regular target=_blank / window.open links inside the split view
                                            window.location.href = LOCAL_UNFRAME_PREFIX + encodeURIComponent(abs);
                                            return window;
                                        }
                                    } catch (err) {}
                                }
                                return _origOpen.apply(window, arguments);
                            };
                        } catch (e) {}

                        // Intercept anchor clicks for OAuth popups or dynamically added unrewritten links
                        document.addEventListener('click', function(e) {
                            try {
                                let el = e.target;
                                while (el && el.tagName !== 'A' && el !== document.body) {
                                    el = el.parentElement;
                                }
                                if (!el || el.tagName !== 'A') return;
                                const rawHref = el.getAttribute('href');
                                if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) return;

                                const remoteUrl = resolveRemoteUrl(rawHref);
                                if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl) || remoteUrl.startsWith(LOCAL_ORIGIN)) return;

                                if (isExternalOAuth(remoteUrl)) {
                                    e.preventDefault();
                                    if (!requestParentAuthHelper(remoteUrl)) {
                                        window.open(cleanOAuthUrl(remoteUrl), '_blank', 'noopener,noreferrer');
                                    }
                                    return;
                                }

                                if (!isOwnProxyPath(rawHref)) {
                                    el.setAttribute('href', LOCAL_UNFRAME_PREFIX + encodeURIComponent(remoteUrl));
                                    el.setAttribute('target', '_self');
                                }
                            } catch (err) {}
                        }, true);

                        // Sync live URL and <title> up to parent toolbar
                        notifyParentNav(CURRENT_URL, document.title);
                        window.addEventListener('DOMContentLoaded', function() {
                            notifyParentNav(CURRENT_URL, document.title);
                            try {
                                const titleEl = document.querySelector('title');
                                if (titleEl) {
                                    new MutationObserver(() => notifyParentNav(CURRENT_URL, document.title))
                                        .observe(titleEl, { childList: true });
                                }
                            } catch (e) {}
                        });
                    })();
                </script>
            `;

            $('base').remove();
            if ($('head').length) {
                $('head').prepend(injectedScripts);
            } else {
                $.root().prepend(injectedScripts);
            }

            // Rewrite links & strip SRI integrity / crossorigin
            $('link[href]').each((_, el) => {
                const href = $(el).attr('href');
                if (href && !href.startsWith('data:') && !href.startsWith('javascript:')) {
                    try {
                        $(el).removeAttr('integrity').removeAttr('crossorigin');
                        if (isSeTarget && href.startsWith('/assets/')) return;
                        const absUrl = new URL(href, finalUrl).href;
                        $(el).attr('href', localProxyPrefix + encodeURIComponent(absUrl));
                    } catch (e) {}
                }
            });

            // Rewrite scripts & strip SRI integrity / crossorigin
            $('script[src]').each((_, el) => {
                const src = $(el).attr('src');
                if (src && !src.startsWith('data:') && !src.startsWith('javascript:')) {
                    try {
                        $(el).removeAttr('integrity').removeAttr('crossorigin');
                        if (isSeTarget && src.startsWith('/assets/')) return;
                        const absUrl = new URL(src, finalUrl).href;
                        $(el).attr('src', localProxyPrefix + encodeURIComponent(absUrl));
                    } catch (e) {}
                }
            });

            // Rewrite media & srcset
            $('img[src], audio[src], video[src], source[src]').each((_, el) => {
                const src = $(el).attr('src');
                if (src && !src.startsWith('data:') && !src.startsWith('javascript:')) {
                    try {
                        const absUrl = new URL(src, finalUrl).href;
                        $(el).attr('src', localProxyPrefix + encodeURIComponent(absUrl));
                        $(el).removeAttr('crossorigin');
                    } catch (e) {}
                }
            });

            $('video[poster]').each((_, el) => {
                const poster = $(el).attr('poster');
                if (poster && !poster.startsWith('data:')) {
                    try {
                        $(el).attr('poster', localProxyPrefix + encodeURIComponent(new URL(poster, finalUrl).href));
                    } catch (e) {}
                }
            });

            $('img[srcset], source[srcset]').each((_, el) => {
                const srcset = $(el).attr('srcset');
                if (srcset) $(el).attr('srcset', rewriteSrcset(srcset, finalUrl, localProxyPrefix));
            });

            // Rewrite nested iframes to unframe-proxy
            $('iframe[src]').each((_, el) => {
                const src = $(el).attr('src');
                if (src && !src.startsWith('data:') && !src.startsWith('javascript:') && !src.startsWith('about:')) {
                    try {
                        const absUrl = new URL(src, finalUrl).href;
                        $(el).attr('src', localUnframePrefix + encodeURIComponent(absUrl));
                    } catch (e) {}
                }
            });

            // Rewrite anchor links
            $('a[href]').each((_, el) => {
                const href = $(el).attr('href');
                if (href && !href.startsWith('#') && !href.startsWith('javascript:') && !href.startsWith('mailto:') && !href.startsWith('tel:')) {
                    try {
                        const absUrl = new URL(href, finalUrl).href;
                        $(el).attr('href', `${localUnframePrefix}${encodeURIComponent(absUrl)}`);
                        $(el).attr('target', '_self');
                    } catch (e) {}
                }
            });

            // Rewrite ALL forms (including login forms without an explicit action attribute)
            $('form').each((_, el) => {
                const rawAction = $(el).attr('action');
                if (rawAction && rawAction.startsWith('javascript:')) return;
                try {
                    const absUrl = rawAction ? new URL(rawAction, finalUrl).href : finalUrl;
                    $(el).attr('action', `${localUnframePrefix}${encodeURIComponent(absUrl)}`);
                } catch (e) {}
            });

            // Rewrite inline <style> blocks and inline style="..." attributes
            $('style').each((_, el) => {
                const css = $(el).html();
                if (css) $(el).html(rewriteCssUrls(css, finalUrl, localProxyPrefix));
            });

            $('[style*="url("]').each((_, el) => {
                const styleVal = $(el).attr('style');
                if (styleVal) $(el).attr('style', rewriteCssUrls(styleVal, finalUrl, localProxyPrefix));
            });

            html = $.html();

            if (result.status >= 400) {
                console.warn(`[Proxy] Upstream returned HTTP ${result.status} for ${req.method} ${safeLogUrl(finalUrl)}`);
            }

            res.removeHeader('X-Frame-Options');
            res.removeHeader('Content-Security-Policy');
            res.removeHeader('Cross-Origin-Opener-Policy');
            res.removeHeader('Cross-Origin-Embedder-Policy');
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.status(result.status).send(html);
        } catch (e) {
            console.error(`[Proxy] Unframe proxy error for ${req.method} ${safeLogUrl(validation.url)}:`, e.message);
            const safeUrl = escapeHtml(validation.url);
            return res.status(e.statusCode || 502).send(`
                <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 40px 20px; text-align: center; background: #12131a; color: #e3e5eb; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; box-sizing: border-box;">
                    <div style="font-size: 3rem; margin-bottom: 12px;">🌐</div>
                    <h2 style="margin: 0 0 10px 0; font-size: 1.4rem; color: #ffffff;">Couldn't Load Page Inside Split View</h2>
                    <p style="color: #8c92a6; max-width: 460px; line-height: 1.5; margin: 0 0 24px 0; font-size: 0.95rem;">
                        This website rejected embedded loading or timed out. You can retry or open it in a companion popout window alongside your chat.
                    </p>
                    <div style="display: flex; gap: 12px; flex-wrap: wrap; justify-content: center;">
                        <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="background: linear-gradient(90deg, #58a6ff, #9146FF); color: white; text-decoration: none; padding: 10px 22px; border-radius: 8px; font-weight: bold; font-size: 0.95rem; box-shadow: 0 4px 14px rgba(88,166,255,0.3);">Open in Popout Window ↗</a>
                        <button onclick="window.location.reload()" style="background: #252838; color: #d0d4e4; border: 1px solid #383c54; padding: 10px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; font-size: 0.95rem;">🔄 Retry</button>
                    </div>
                </div>
            `);
        }
    };

    router.all('/api/streamelements-proxy', handleUnframeProxy);
    router.all('/api/unframe-proxy', handleUnframeProxy);

    // Preserve SPA routing for StreamElements Dashboard & Auth
    router.all([
        '/dashboard', '/dashboard/*',
        '/activity-feed',
        '/login', '/login/*',
        '/logout',
        '/account', '/account/*',
        '/overlays', '/overlays/*',
        '/chatstats',
        '/tip', '/tip/*'
    ], (req, res) => {
        req.query.url = 'https://streamelements.com' + req.originalUrl;
        return handleUnframeProxy(req, res);
    });

    // === Session-Aware Asset & AJAX/API Proxy (with CSS url()/@import rewriting) ===
    router.all('/api/proxy-asset', async (req, res) => {
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE, PATCH');
            res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || '*');
            res.setHeader('Access-Control-Allow-Credentials', 'true');
            return res.status(204).end();
        }

        const validation = await validateExternalUrl(req.query.url);
        if (!validation.ok) {
            return res.status(validation.error === 'Missing URL' ? 400 : 403).send(validation.error);
        }

        const { jar } = getOrCreateSessionJar(req, res);
        const protocol = getRequestProtocol(req);
        const localProxyPrefix = `${protocol}://${req.get('host')}/api/proxy-asset?url=`;

        try {
            let result = await fetchWithSessionJar({
                jar,
                req,
                initialUrl: validation.url,
                method: req.method,
                body: serializeBody(req),
                isDocument: false,
                timeout: 15000
            });

            const parsedFinal = new URL(result.finalUrl);
            let ct = inferContentType(parsedFinal.pathname, result.headers['content-type']);

            // Fallback for Kick CDN chunks when kick.com returns HTML
            if (parsedFinal.hostname.endsWith('kick.com') && parsedFinal.pathname.includes('/static/chunks/') && ct.includes('text/html')) {
                const chunkName = parsedFinal.pathname.split('/chunks/').pop();
                if (chunkName && !chunkName.includes('..')) {
                    try {
                        const cdnRes = await fetchWithSessionJar({
                            jar,
                            req,
                            initialUrl: `https://assets.kick.com/main/_next/static/chunks/${chunkName}`,
                            method: 'GET',
                            timeout: 10000
                        });
                        if (cdnRes.status === 200 && !String(cdnRes.headers['content-type'] || '').includes('text/html')) {
                            result = cdnRes;
                            ct = inferContentType(chunkName, cdnRes.headers['content-type']);
                        }
                    } catch (e) {}
                }
            }

            // Rewrite relative url(...) and @import inside external CSS stylesheets
            let payload = result.data;
            if (ct.includes('text/css')) {
                const rewrittenCss = rewriteCssUrls(result.data.toString('utf8'), result.finalUrl, localProxyPrefix);
                payload = Buffer.from(rewrittenCss, 'utf8');
            }

            if (result.status >= 500) {
                console.warn(`[Proxy] Asset upstream HTTP ${result.status} for ${req.method} ${safeLogUrl(result.finalUrl)}`);
            }

            res.setHeader('Content-Type', ct);
            if (req.method === 'GET' && result.status === 200 && isCacheableStaticPath(parsedFinal.pathname)) {
                res.setHeader('Cache-Control', 'private, max-age=300');
            }
            res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
            res.setHeader('Access-Control-Allow-Credentials', 'true');
            res.removeHeader('X-Frame-Options');
            res.removeHeader('Content-Security-Policy');
            return res.status(result.status).send(payload);
        } catch (e) {
            console.warn(`[Proxy] Asset proxy error for ${req.method} ${safeLogUrl(validation.url)}: ${e.message}`);
            return res.status(e.statusCode || 502).send('Proxy Asset Error: ' + e.message);
        }
    });

    // === Dynamic SPA Chunk Fallback ===
    router.all(['/api/*.js', '/api/*.css', '/api/*.json', '/api/*.svg', '/api/*.png', '/api/*.woff2', '/*.js', '/*.css', '/*.json'], async (req, res, next) => {
        const safeRel = req.path.replace(/^\/api\//, '/').replace(/^\/+/, '');
        const resolvedLocal = path.resolve(PUBLIC_DIR, safeRel);
        if (resolvedLocal.startsWith(PUBLIC_DIR) && fs.existsSync(resolvedLocal)) {
            return next();
        }

        const { jar } = getOrCreateSessionJar(req, res);
        const referer = req.headers.referer || '';
        const isFromProxy = isFromSplitViewIframe(req) ||
            referer.includes('/api/unframe-proxy') ||
            referer.includes('/api/streamelements-proxy') ||
            Boolean(jar && jar.lastOrigin && isSameHostUrl(referer, req.get('host')));

        if (!isFromProxy) return next();

        const { targetOrigin, assetDir: refDir } = resolveSessionTarget(req, jar);

        const originCheck = await validateExternalUrl(targetOrigin);
        if (!originCheck.ok) return next();

        const missKey = `${targetOrigin}|${safeRel}`;
        if (spaChunkMissCache.get(missKey)) return next();

        const candidates = Array.from(new Set([
            new URL(safeRel, refDir).href,
            `${targetOrigin}/${safeRel}`,
            `${targetOrigin}/assets/${safeRel}`,
            `${targetOrigin}/assets/dashboard/${safeRel}`,
            `${targetOrigin}/assets/homepage/${safeRel}`
        ]));

        try {
            const hit = await Promise.any(candidates.map(async (candidate) => {
                const result = await fetchWithSessionJar({
                    jar,
                    req,
                    initialUrl: candidate,
                    method: 'GET',
                    timeout: 3500
                });
                const ct = String(result.headers['content-type'] || '');
                if (result.status === 200 && !ct.includes('text/html')) {
                    return { data: result.data, ct };
                }
                throw new Error('Not found');
            }));

            res.setHeader('Content-Type', inferContentType(req.path, hit.ct));
            if (isCacheableStaticPath(req.path)) {
                res.setHeader('Cache-Control', 'private, max-age=300');
            }
            res.removeHeader('X-Frame-Options');
            res.removeHeader('Content-Security-Policy');
            return res.status(200).send(hit.data);
        } catch (e) {
            spaChunkMissCache.set(missKey, true);
            return next();
        }
    });

    // === Catch-all SPA navigation fallback inside Split View iframes ===
    router.all('*', (req, res, next) => {
        if (
            req.path.startsWith('/api/') ||
            req.path.startsWith('/socket.io') ||
            req.path.startsWith('/cdn-cgi/') ||
            req.path.startsWith('/js/') ||
            req.path === '/obs.html' ||
            req.path === '/favicon.ico' ||
            req.path === '/style.css' ||
            req.path === '/app.js' ||
            req.path === '/connection.js'
        ) {
            return next();
        }

        if (!isFromSplitViewIframe(req)) return next();

        const { jar } = getOrCreateSessionJar(req, res);
        const { targetOrigin } = resolveSessionTarget(req, jar);
        req.query.url = `${targetOrigin}${req.originalUrl}`;
        return handleUnframeProxy(req, res);
    });

    // Mounted BEFORE express.static('public') in server.js so Split View iframes redirecting
    // to "/" (e.g. StreamElements unauthenticated redirect) never load CombinedChat itself.
    router.iframeGuard = function iframeGuard(req, res, next) {
        if ((req.path === '/' || req.path === '/index.html') && isFromSplitViewIframe(req)) {
            const { jar } = getOrCreateSessionJar(req, res);
            const { targetOrigin } = resolveSessionTarget(req, jar);
            const targetPath = req.path === '/index.html' ? '/' : req.originalUrl;
            req.query.url = `${targetOrigin}${targetPath}`;
            return handleUnframeProxy(req, res);
        }
        return next();
    };

    return router;
}

module.exports = createProxyRouter;
