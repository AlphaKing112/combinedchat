const crypto = require('crypto');
const { BoundedCache } = require('./cache');

const MAX_SESSIONS = 200;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_COOKIES_PER_SESSION = 500;
const SESSION_COOKIE_NAME = 'cc_proxy_sid';

const sessionJars = new BoundedCache(MAX_SESSIONS, SESSION_TTL_MS);

function normalizeDomain(rawDomain) {
    return String(rawDomain || '').trim().replace(/^\.+/, '').toLowerCase();
}

function defaultCookiePath(requestPathname) {
    if (!requestPathname || !requestPathname.startsWith('/')) return '/';
    if (requestPathname === '/') return '/';
    const lastSlash = requestPathname.lastIndexOf('/');
    return lastSlash <= 0 ? '/' : requestPathname.slice(0, lastSlash);
}

function domainMatches(hostname, cookieDomain, hostOnly) {
    const h = hostname.toLowerCase();
    const d = cookieDomain.toLowerCase();
    if (hostOnly) return h === d;
    return h === d || h.endsWith('.' + d);
}

function pathMatches(requestPath, cookiePath) {
    if (!cookiePath || cookiePath === '/') return true;
    const normReq = requestPath || '/';
    if (normReq === cookiePath) return true;
    if (normReq.startsWith(cookiePath)) {
        if (cookiePath.endsWith('/')) return true;
        return normReq[cookiePath.length] === '/';
    }
    return false;
}

class CookieJar {
    constructor() {
        this.cookies = new Map(); // key: `${domain}|${path}|${name}`
    }

    setCookie(rawSetCookie, targetUrl) {
        if (!rawSetCookie || typeof rawSetCookie !== 'string') return;
        let parsedUrl;
        try {
            parsedUrl = new URL(targetUrl);
        } catch (e) {
            return;
        }

        const parts = rawSetCookie.split(';').map(p => p.trim()).filter(Boolean);
        if (!parts.length) return;

        const eqIdx = parts[0].indexOf('=');
        if (eqIdx <= 0) return;

        const name = parts[0].slice(0, eqIdx).trim();
        const value = parts[0].slice(eqIdx + 1).trim();
        if (!name) return;

        let domain = parsedUrl.hostname.toLowerCase();
        let hostOnly = true;
        let cookiePath = defaultCookiePath(parsedUrl.pathname);
        let expiresAt = Infinity;
        let secure = false;
        let httpOnly = false;

        for (let i = 1; i < parts.length; i++) {
            const attr = parts[i];
            const attrEq = attr.indexOf('=');
            const attrName = (attrEq === -1 ? attr : attr.slice(0, attrEq)).trim().toLowerCase();
            const attrVal = attrEq === -1 ? '' : attr.slice(attrEq + 1).trim();

            if (attrName === 'domain' && attrVal) {
                const candidate = normalizeDomain(attrVal);
                // Prevent cross-site supercookie injection: domain must match request host
                if (candidate && (parsedUrl.hostname.toLowerCase() === candidate || parsedUrl.hostname.toLowerCase().endsWith('.' + candidate))) {
                    domain = candidate;
                    hostOnly = false;
                }
            } else if (attrName === 'path' && attrVal.startsWith('/')) {
                cookiePath = attrVal;
            } else if (attrName === 'max-age') {
                const secs = parseInt(attrVal, 10);
                if (!Number.isNaN(secs)) {
                    expiresAt = secs <= 0 ? 0 : Date.now() + secs * 1000;
                }
            } else if (attrName === 'expires' && expiresAt === Infinity) {
                const ts = Date.parse(attrVal);
                if (!Number.isNaN(ts)) {
                    expiresAt = ts;
                }
            } else if (attrName === 'secure') {
                secure = true;
            } else if (attrName === 'httponly') {
                httpOnly = true;
            }
        }

        // Enforce __Host- cookie prefix rules
        if (name.startsWith('__Host-')) {
            domain = parsedUrl.hostname.toLowerCase();
            hostOnly = true;
            cookiePath = '/';
            secure = true;
        } else if (name.startsWith('__Secure-')) {
            secure = true;
        }

        const key = `${domain}|${cookiePath}|${name}`;
        if (expiresAt <= Date.now()) {
            this.cookies.delete(key);
            return;
        }

        if (this.cookies.has(key)) {
            this.cookies.delete(key);
        } else if (this.cookies.size >= MAX_COOKIES_PER_SESSION) {
            const oldestKey = this.cookies.keys().next().value;
            this.cookies.delete(oldestKey);
        }

        this.cookies.set(key, {
            name,
            value,
            domain,
            hostOnly,
            path: cookiePath,
            expiresAt,
            secure,
            httpOnly
        });
    }

    setCookiesFromHeaders(setCookieHeader, targetUrl) {
        if (!setCookieHeader) return;
        const list = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
        for (const item of list) {
            this.setCookie(item, targetUrl);
        }
    }

    getMatchingCookies(targetUrl, { includeHttpOnly = true } = {}) {
        let parsedUrl;
        try {
            parsedUrl = new URL(targetUrl);
        } catch (e) {
            return [];
        }

        const now = Date.now();
        const isHttps = parsedUrl.protocol === 'https:';
        const matched = [];

        for (const [key, cookie] of this.cookies.entries()) {
            if (cookie.expiresAt <= now) {
                this.cookies.delete(key);
                continue;
            }
            if (!includeHttpOnly && cookie.httpOnly) continue;
            if (cookie.secure && !isHttps) continue;
            if (!domainMatches(parsedUrl.hostname, cookie.domain, cookie.hostOnly)) continue;
            if (!pathMatches(parsedUrl.pathname, cookie.path)) continue;
            matched.push(cookie);
        }

        // RFC 6265: longer paths first
        matched.sort((a, b) => b.path.length - a.path.length);
        return matched;
    }

    getCookieHeader(targetUrl) {
        const cookies = this.getMatchingCookies(targetUrl, { includeHttpOnly: true });
        return cookies.map(c => `${c.name}=${c.value}`).join('; ');
    }

    getClientVisibleCookiePairs(targetUrl) {
        const cookies = this.getMatchingCookies(targetUrl, { includeHttpOnly: false });
        return cookies.map(c => `${c.name}=${c.value}`);
    }
}

function parseRequestCookies(cookieHeader) {
    const out = {};
    if (!cookieHeader || typeof cookieHeader !== 'string') return out;
    for (const part of cookieHeader.split(';')) {
        const idx = part.indexOf('=');
        if (idx > 0) {
            out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
        }
    }
    return out;
}

/**
 * Resolves (or initializes) a per-browser-session CookieJar via a single HttpOnly session cookie.
 */
function getOrCreateSessionJar(req, res) {
    const cookies = parseRequestCookies(req.headers.cookie);
    let sid = cookies[SESSION_COOKIE_NAME];

    if (!sid || !/^[a-f0-9]{32,64}$/i.test(sid)) {
        sid = crypto.randomBytes(24).toString('hex');
        const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
        const cookieFlags = [
            `${SESSION_COOKIE_NAME}=${sid}`,
            'Path=/',
            'HttpOnly',
            'SameSite=Lax',
            'Max-Age=43200'
        ];
        if (proto === 'https') cookieFlags.push('Secure');
        if (res && !res.headersSent) {
            res.append('Set-Cookie', cookieFlags.join('; '));
        }
    }

    let jar = sessionJars.get(sid);
    if (!jar) {
        jar = new CookieJar();
        sessionJars.set(sid, jar);
    }

    return { sid, jar };
}

module.exports = {
    CookieJar,
    getOrCreateSessionJar,
    SESSION_COOKIE_NAME
};
