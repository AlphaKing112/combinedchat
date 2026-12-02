const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');
const { updateEnvVars } = require('../services/envStore');
const {
    escapeHtml,
    validateExternalUrl,
    isStreamElementsUrl,
    requireSameOrigin
} = require('../services/security');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function createProxyRouter() {
    const router = express.Router();

    // Track last proxied HTML document origin/dir (only updated by HTML page navigations, not CDN assets)
    let activeProxyOrigin = 'https://streamelements.com';
    let activeAssetDir = 'https://streamelements.com/assets/dashboard/';
    let currentStreamElementsToken = process.env.STREAMELEMENTS_JWT_TOKEN || '';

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

    // Rewrite cookies for same-origin iframe compatibility (SameSite=Lax works over both HTTP localhost and HTTPS)
    function sanitizeCookiesForProxy(rawCookies, isHttps) {
        if (!rawCookies) return [];
        const list = Array.isArray(rawCookies) ? rawCookies : [rawCookies];
        return list.map((c) => {
            const cleaned = String(c)
                .replace(/Domain=[^;]+;?\s*/gi, '')
                .replace(/Secure;?\s*/gi, '')
                .replace(/SameSite=[^;]+;?\s*/gi, '')
                .replace(/;\s*$/, '')
                .trim();
            return isHttps ? `${cleaned}; SameSite=Lax; Secure` : `${cleaned}; SameSite=Lax`;
        });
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

    // Store / check StreamElements JWT token
    router.post('/api/streamelements-token', requireSameOrigin, async (req, res) => {
        const { token } = req.body || {};
        if (!token || typeof token !== 'string' || !token.trim()) {
            return res.status(400).json({ error: 'Token is required', message: 'Token is required' });
        }
        currentStreamElementsToken = token.trim().replace(/[\r\n\0]/g, '');
        await updateEnvVars({ STREAMELEMENTS_JWT_TOKEN: currentStreamElementsToken });
        return res.json({ success: true, hasToken: true });
    });

    router.get('/api/streamelements-token', (req, res) => {
        res.json({ hasToken: !!currentStreamElementsToken });
    });

    // Proxy root-relative /assets/* requests for proxied SPAs (e.g. StreamElements)
    router.get('/assets/*', async (req, res) => {
        const referer = req.headers.referer || '';
        let targetOrigin = 'https://streamelements.com';
        if (referer.includes('url=')) {
            try {
                const refUrl = new URL(referer);
                const raw = refUrl.searchParams.get('url');
                if (raw) targetOrigin = new URL(raw).origin;
            } catch (e) {}
        }

        const targetUrl = `${targetOrigin}${req.originalUrl}`;
        const validation = await validateExternalUrl(targetUrl);
        if (!validation.ok) {
            return res.status(403).send('Blocked URL');
        }

        try {
            const headers = {
                'User-Agent': DEFAULT_UA,
                'Referer': targetOrigin,
                ...(isStreamElementsUrl(validation.url) ? buildStreamElementsAuthHeaders(currentStreamElementsToken) : {})
            };

            const response = await axios.get(validation.url, {
                responseType: 'arraybuffer',
                headers,
                timeout: 10000,
                maxContentLength: 20 * 1024 * 1024,
                validateStatus: () => true
            });

            res.setHeader('Content-Type', inferContentType(req.path, response.headers['content-type']));
            res.removeHeader('X-Frame-Options');
            res.removeHeader('Content-Security-Policy');
            return res.status(response.status).send(response.data);
        } catch (e) {
            return res.status(404).send('Not Found');
        }
    });

    // Universal Un-Framing Proxy (GET, POST, Forms, Logins, Cookies)
    const handleUnframeProxy = async (req, res) => {
        const rawTargetUrl = req.query.url || (req.body && req.body.url);
        const validation = await validateExternalUrl(rawTargetUrl);
        if (!validation.ok) {
            const status = validation.error === 'Missing URL' ? 400 : 403;
            return res.status(status).send(validation.error);
        }

        const targetUrl = validation.url;
        const parsedTarget = validation.parsed;
        const isSeTarget = isStreamElementsUrl(targetUrl);
        const protocol = getRequestProtocol(req);
        const isHttps = protocol === 'https';

        try {
            const forwardHeaders = {
                'User-Agent': DEFAULT_UA,
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                'Referer': targetUrl
            };

            if (req.headers.cookie) {
                forwardHeaders.Cookie = req.headers.cookie;
            }
            if (req.headers['content-type']) {
                forwardHeaders['Content-Type'] = req.headers['content-type'];
            }

            if (isSeTarget) {
                const seToken = req.headers['x-se-token'] || req.query.se_token || currentStreamElementsToken;
                if (seToken) {
                    Object.assign(forwardHeaders, buildStreamElementsAuthHeaders(seToken, forwardHeaders.Cookie || ''));
                }
            }

            const axiosConfig = {
                method: req.method || 'GET',
                url: targetUrl,
                headers: forwardHeaders,
                timeout: 15000,
                responseType: 'arraybuffer',
                maxRedirects: 5,
                maxContentLength: 20 * 1024 * 1024,
                validateStatus: () => true
            };

            if (req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
                if (req.is('application/x-www-form-urlencoded')) {
                    axiosConfig.data = new URLSearchParams(req.body).toString();
                } else {
                    axiosConfig.data = req.body;
                }
            }

            const response = await axios(axiosConfig);

            if (response.headers['set-cookie']) {
                const rewrittenCookies = sanitizeCookiesForProxy(response.headers['set-cookie'], isHttps);
                if (rewrittenCookies.length) {
                    res.setHeader('Set-Cookie', rewrittenCookies);
                }
            }

            const contentType = response.headers['content-type'] || '';
            if (!contentType.includes('text/html')) {
                res.setHeader('Content-Type', inferContentType(parsedTarget.pathname, contentType));
                res.removeHeader('X-Frame-Options');
                res.removeHeader('Content-Security-Policy');
                return res.status(response.status).send(response.data);
            }

            let html = Buffer.isBuffer(response.data)
                ? response.data.toString('utf8')
                : Buffer.from(response.data).toString('utf8');
            if (typeof html === 'string') {
                const origin = parsedTarget.origin;
                activeProxyOrigin = origin;
                activeAssetDir = targetUrl.substring(0, targetUrl.lastIndexOf('/') + 1);

                const host = req.get('host');
                const localOrigin = `${protocol}://${host}`;
                const localProxyPrefix = `${localOrigin}/api/proxy-asset?url=`;
                const localUnframePrefix = `${localOrigin}/api/unframe-proxy?url=`;

                const $ = cheerio.load(html);
                const baseTag = isSeTarget ? '<base href="/">' : `<base href="${escapeHtml(origin)}/">`;
                const safeSeTokenJson = isSeTarget && currentStreamElementsToken
                    ? JSON.stringify(currentStreamElementsToken)
                    : null;

                const injectedScripts = `
                    ${baseTag}
                    <script>
                        (function() {
                            const REMOTE_ORIGIN = ${JSON.stringify(origin)};
                            const LOCAL_ORIGIN = ${JSON.stringify(localOrigin)};
                            const LOCAL_PROXY_PREFIX = ${JSON.stringify(localProxyPrefix)};
                            const LOCAL_UNFRAME_PREFIX = ${JSON.stringify(localUnframePrefix)};

                            try {
                                Object.defineProperty(window, 'top', { get: () => window, configurable: true });
                                Object.defineProperty(window, 'parent', { get: () => window, configurable: true });
                                Object.defineProperty(window, 'frameElement', { get: () => null, configurable: true });
                            } catch(e) {}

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
                            } catch(e) {}

                            ${safeSeTokenJson ? `
                            try {
                                const seTok = ${safeSeTokenJson};
                                document.cookie = "id_token_creator=" + seTok + "; path=/; max-age=31536000; SameSite=Lax";
                                document.cookie = "se-token=" + seTok + "; path=/; max-age=31536000; SameSite=Lax";
                                localStorage.setItem("StreamElements.id_token", seTok);
                                localStorage.setItem("se-token", seTok);
                                localStorage.setItem("token", seTok);
                            } catch(e) {}
                            ` : ''}

                            try {
                                const _origFetch = window.fetch;
                                if (_origFetch) {
                                    window.fetch = function(resource, init) {
                                        try {
                                            let u = typeof resource === 'string' ? resource : (resource && resource.url ? resource.url : '');
                                            if (u && !u.startsWith('data:') && !u.startsWith('blob:')) {
                                                const abs = new URL(u, REMOTE_ORIGIN).href;
                                                if (!abs.startsWith(LOCAL_ORIGIN)) {
                                                    const proxied = LOCAL_PROXY_PREFIX + encodeURIComponent(abs);
                                                    if (typeof resource === 'string') {
                                                        return _origFetch(proxied, init);
                                                    }
                                                    return _origFetch(new Request(proxied, resource), init);
                                                }
                                            }
                                        } catch(err) {}
                                        return _origFetch(resource, init);
                                    };
                                }
                            } catch(e) {}

                            try {
                                const _origXhrOpen = XMLHttpRequest.prototype.open;
                                XMLHttpRequest.prototype.open = function(method, u, ...args) {
                                    try {
                                        if (u && typeof u === 'string' && !u.startsWith('data:') && !u.startsWith('blob:')) {
                                            const abs = new URL(u, REMOTE_ORIGIN).href;
                                            if (!abs.startsWith(LOCAL_ORIGIN)) {
                                                u = LOCAL_PROXY_PREFIX + encodeURIComponent(abs);
                                            }
                                        }
                                    } catch(err) {}
                                    return _origXhrOpen.call(this, method, u, ...args);
                                };
                            } catch(e) {}

                            window.addEventListener('submit', function(e) {
                                try {
                                    const form = e.target;
                                    if (form && form.action) {
                                        const abs = new URL(form.action, REMOTE_ORIGIN).href;
                                        if (!abs.startsWith(LOCAL_ORIGIN + "/api/unframe-proxy")) {
                                            form.action = LOCAL_UNFRAME_PREFIX + encodeURIComponent(abs);
                                        }
                                    }
                                } catch(err) {}
                            }, true);

                            function isAuthOrOAuth(u) {
                                if (!u) return false;
                                const s = u.toLowerCase();
                                return s.includes('id.twitch.tv') ||
                                       s.includes('accounts.google.com') ||
                                       s.includes('appleid.apple.com') ||
                                       s.includes('discord.com/oauth2') ||
                                       s.includes('discord.com/api/oauth2') ||
                                       s.includes('facebook.com/dialog/oauth') ||
                                       s.includes('api.streamelements.com/kappa/v2/channels/login') ||
                                       s.includes('auth.streamelements.com') ||
                                       s.includes('/login/twitch') ||
                                       s.includes('/login/youtube') ||
                                       s.includes('twitter.com/i/oauth2') ||
                                       s.includes('steamcommunity.com/openid');
                            }

                            try {
                                const _origOpen = window.open;
                                window.open = function(url) {
                                    if (url) {
                                        try {
                                            const abs = new URL(url, REMOTE_ORIGIN).href;
                                            if (isAuthOrOAuth(abs)) {
                                                return _origOpen.call(window, abs, '_blank', 'noopener,noreferrer');
                                            }
                                        } catch(err) {}
                                    }
                                    return _origOpen.apply(window, arguments);
                                };
                            } catch(e) {}

                            document.addEventListener('click', function(e) {
                                try {
                                    let el = e.target;
                                    while (el && el.tagName !== 'A' && el !== document.body) {
                                        el = el.parentElement;
                                    }
                                    if (el && el.tagName === 'A') {
                                        const href = el.getAttribute('href') || el.href;
                                        if (href && isAuthOrOAuth(href)) {
                                            e.preventDefault();
                                            const abs = new URL(href, REMOTE_ORIGIN).href;
                                            window.open(abs, '_blank', 'noopener,noreferrer');
                                        }
                                    }
                                } catch(err) {}
                            }, false);
                        })();
                    </script>
                `;

                $('base').remove();
                if ($('head').length) {
                    $('head').prepend(injectedScripts);
                } else {
                    $.root().prepend(injectedScripts);
                }

                $('link[href]').each((_, el) => {
                    const href = $(el).attr('href');
                    if (href && !href.startsWith('data:') && !href.startsWith('javascript:')) {
                        try {
                            if (isSeTarget && href.startsWith('/assets/')) return;
                            const absUrl = new URL(href, targetUrl).href;
                            $(el).attr('href', localProxyPrefix + encodeURIComponent(absUrl));
                            $(el).removeAttr('crossorigin');
                        } catch (e) {}
                    }
                });

                $('script[src]').each((_, el) => {
                    const src = $(el).attr('src');
                    if (src && !src.startsWith('data:') && !src.startsWith('javascript:')) {
                        try {
                            if (isSeTarget && src.startsWith('/assets/')) return;
                            const absUrl = new URL(src, targetUrl).href;
                            $(el).attr('src', localProxyPrefix + encodeURIComponent(absUrl));
                            $(el).removeAttr('crossorigin');
                        } catch (e) {}
                    }
                });

                $('img[src], audio[src], video[src], source[src], iframe[src]').each((_, el) => {
                    const src = $(el).attr('src');
                    if (src && !src.startsWith('data:') && !src.startsWith('javascript:')) {
                        try {
                            const absUrl = new URL(src, targetUrl).href;
                            $(el).attr('src', localProxyPrefix + encodeURIComponent(absUrl));
                            $(el).removeAttr('crossorigin');
                        } catch (e) {}
                    }
                });

                $('a[href]').each((_, el) => {
                    const href = $(el).attr('href');
                    if (href && !href.startsWith('#') && !href.startsWith('javascript:') && !href.startsWith('mailto:') && !href.startsWith('tel:')) {
                        try {
                            const absUrl = new URL(href, targetUrl).href;
                            $(el).attr('href', `${localUnframePrefix}${encodeURIComponent(absUrl)}`);
                            $(el).attr('target', '_self');
                        } catch (e) {}
                    }
                });

                $('form[action]').each((_, el) => {
                    const action = $(el).attr('action');
                    if (action && !action.startsWith('javascript:')) {
                        try {
                            const absUrl = new URL(action, targetUrl).href;
                            $(el).attr('action', `${localUnframePrefix}${encodeURIComponent(absUrl)}`);
                        } catch (e) {}
                    }
                });

                $('style').each((_, el) => {
                    let css = $(el).html();
                    if (css) {
                        css = css.replace(/url\((['"]?)([^'")]+)\1\)/g, (match, _quote, url) => {
                            if (url.startsWith('data:') || url.startsWith('http://') || url.startsWith('https://')) return match;
                            try {
                                const absUrl = new URL(url, targetUrl).href;
                                return `url("${localProxyPrefix}${encodeURIComponent(absUrl)}")`;
                            } catch (e) {
                                return match;
                            }
                        });
                        $(el).html(css);
                    }
                });

                html = $.html();
            }

            res.removeHeader('X-Frame-Options');
            res.removeHeader('Content-Security-Policy');
            res.removeHeader('Cross-Origin-Opener-Policy');
            res.removeHeader('Cross-Origin-Embedder-Policy');
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.send(html);
        } catch (e) {
            const safeUrl = escapeHtml(targetUrl);
            return res.status(502).send(`
                <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; padding: 40px 20px; text-align: center; background: #12131a; color: #e3e5eb; min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; box-sizing: border-box;">
                    <div style="font-size: 3rem; margin-bottom: 12px;">🛡️</div>
                    <h2 style="margin: 0 0 10px 0; font-size: 1.4rem; color: #ffffff;">Unable to Embed Page Directly</h2>
                    <p style="color: #8c92a6; max-width: 460px; line-height: 1.5; margin: 0 0 24px 0; font-size: 0.95rem;">
                        This website enforces strict anti-embedding, bot detection, or requires direct browser login. You can open it in a companion popout window positioned above your chat.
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

    // Consolidated Proxy Asset Endpoint (handles CORS preflight, MIME inference, cookies, Kick CDN fallback)
    router.all('/api/proxy-asset', async (req, res) => {
        if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE, PATCH');
            res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || '*');
            return res.status(204).end();
        }

        const validation = await validateExternalUrl(req.query.url);
        if (!validation.ok) {
            const status = validation.error === 'Missing URL' ? 400 : 403;
            return res.status(status).send(validation.error);
        }

        const targetUrl = validation.url;
        const parsedTarget = validation.parsed;
        const isHttps = getRequestProtocol(req) === 'https';

        try {
            const forwardHeaders = {
                'User-Agent': DEFAULT_UA,
                'Referer': parsedTarget.origin + '/'
            };
            if (req.headers.cookie) {
                forwardHeaders.Cookie = req.headers.cookie;
            }
            if (req.headers['content-type']) {
                forwardHeaders['Content-Type'] = req.headers['content-type'];
            }

            if (isStreamElementsUrl(targetUrl) && currentStreamElementsToken) {
                Object.assign(forwardHeaders, buildStreamElementsAuthHeaders(currentStreamElementsToken, forwardHeaders.Cookie || ''));
            }

            const axiosConfig = {
                method: req.method || 'GET',
                url: targetUrl,
                responseType: 'arraybuffer',
                headers: forwardHeaders,
                timeout: 15000,
                maxContentLength: 25 * 1024 * 1024,
                validateStatus: () => true
            };

            if (req.method !== 'GET' && req.method !== 'HEAD' && req.body) {
                if (req.is('application/x-www-form-urlencoded')) {
                    axiosConfig.data = new URLSearchParams(req.body).toString();
                } else {
                    axiosConfig.data = req.body;
                }
            }

            let response = await axios(axiosConfig);

            // Fallback for Kick CDN chunks when kick.com returns HTML
            const upstreamCt = response.headers['content-type'] || '';
            if (parsedTarget.hostname.endsWith('kick.com') && parsedTarget.pathname.includes('/static/chunks/') && upstreamCt.includes('text/html')) {
                const chunkName = parsedTarget.pathname.split('/chunks/').pop();
                if (chunkName && !chunkName.includes('..')) {
                    try {
                        const cdnUrl = `https://assets.kick.com/main/_next/static/chunks/${chunkName}`;
                        const cdnResp = await axios({ ...axiosConfig, url: cdnUrl });
                        if (cdnResp.status === 200 && !(cdnResp.headers['content-type'] || '').includes('text/html')) {
                            response = cdnResp;
                        }
                    } catch (e) {}
                }
            }

            if (response.headers['set-cookie']) {
                const rewrittenCookies = sanitizeCookiesForProxy(response.headers['set-cookie'], isHttps);
                if (rewrittenCookies.length) {
                    res.setHeader('Set-Cookie', rewrittenCookies);
                }
            }

            res.setHeader('Content-Type', inferContentType(parsedTarget.pathname, response.headers['content-type']));
            res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE, PATCH');
            res.removeHeader('X-Frame-Options');
            res.removeHeader('Content-Security-Policy');
            return res.status(response.status).send(response.data);
        } catch (e) {
            return res.status(502).send('Proxy Asset Error: ' + e.message);
        }
    });

    // Dynamic SPA chunk proxy (only triggers when request comes from a proxied SPA iframe)
    router.all(['/api/*.js', '/api/*.css', '/api/*.json', '/api/*.svg', '/api/*.png', '/api/*.woff2', '/*.js', '/*.css', '/*.json'], async (req, res, next) => {
        const safeRel = req.path.replace(/^\/api\//, '/').replace(/^\/+/, '');
        const resolvedLocal = path.resolve(PUBLIC_DIR, safeRel);
        if (resolvedLocal.startsWith(PUBLIC_DIR) && fs.existsSync(resolvedLocal)) {
            return next();
        }

        const referer = req.headers.referer || '';
        const isFromProxy = referer.includes('/api/unframe-proxy') ||
            referer.includes('/api/streamelements-proxy') ||
            referer.includes('/dashboard') ||
            referer.includes('/activity-feed') ||
            referer.includes('/login');

        if (!isFromProxy) {
            return next();
        }

        let targetOrigin = activeProxyOrigin || 'https://streamelements.com';
        let refDir = activeAssetDir || `${targetOrigin}/assets/dashboard/`;

        if (referer.includes('url=')) {
            try {
                const rUrl = new URL(referer);
                const originalTarget = rUrl.searchParams.get('url');
                if (originalTarget) {
                    targetOrigin = new URL(originalTarget).origin;
                    refDir = originalTarget.substring(0, originalTarget.lastIndexOf('/') + 1);
                }
            } catch (e) {}
        }

        const originValidation = await validateExternalUrl(targetOrigin);
        if (!originValidation.ok) {
            return next();
        }

        const cleanPath = safeRel;
        const candidateSet = new Set([
            `${targetOrigin}/assets/dashboard/${cleanPath}`,
            `${targetOrigin}/assets/homepage/${cleanPath}`,
            `${targetOrigin}/assets/${cleanPath}`,
            new URL(cleanPath, refDir).href,
            `${targetOrigin}/${cleanPath}`
        ]);

        const isSe = isStreamElementsUrl(targetOrigin);
        const headers = {
            'User-Agent': DEFAULT_UA,
            'Referer': targetOrigin,
            ...(isSe ? buildStreamElementsAuthHeaders(currentStreamElementsToken) : {})
        };

        for (const candidate of candidateSet) {
            try {
                const response = await axios.get(candidate, {
                    responseType: 'arraybuffer',
                    headers,
                    timeout: 6000,
                    maxContentLength: 15 * 1024 * 1024,
                    validateStatus: () => true
                });

                const ct = response.headers['content-type'] || '';
                if (response.status === 200 && !ct.includes('text/html')) {
                    res.setHeader('Content-Type', inferContentType(req.path, ct));
                    res.removeHeader('X-Frame-Options');
                    res.removeHeader('Content-Security-Policy');
                    return res.status(200).send(response.data);
                }
            } catch (err) {}
        }
        return next();
    });

    return router;
}

module.exports = createProxyRouter;
