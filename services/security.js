const dns = require('dns');
const net = require('net');
const { BoundedCache } = require('./cache');

const dnsCache = new BoundedCache(500, 60 * 1000);

function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function isPrivateIpv4(ip) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some(n => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast & reserved
    return false;
}

function isPrivateIp(rawIp) {
    if (!rawIp || typeof rawIp !== 'string') return true;
    const ip = rawIp.trim().replace(/^\[|\]$/g, '').toLowerCase();

    if (net.isIPv4(ip)) {
        return isPrivateIpv4(ip);
    }

    if (net.isIPv6(ip)) {
        if (ip === '::1' || ip === '::' || ip === '0:0:0:0:0:0:0:1' || ip === '0:0:0:0:0:0:0:0') return true;
        if (ip.startsWith('::ffff:')) {
            const mapped = ip.slice(7);
            if (net.isIPv4(mapped)) return isPrivateIpv4(mapped);
            return true;
        }
        if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
        if (/^fe[89ab]/.test(ip)) return true; // Link-local fe80::/10
        if (ip.startsWith('ff')) return true; // Multicast
        return false;
    }

    return true;
}

/**
 * Validates that a URL is public http/https and does not resolve to loopback,
 * RFC1918 private networks, or cloud metadata endpoints (SSRF protection).
 */
async function validateExternalUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') {
        return { ok: false, error: 'Missing URL' };
    }

    let normalized = rawUrl.trim();
    if (!/^https?:\/\//i.test(normalized)) {
        normalized = 'https://' + normalized;
    }

    let parsed;
    try {
        parsed = new URL(normalized);
    } catch (e) {
        return { ok: false, error: 'Invalid URL' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'Only http and https URLs are allowed' };
    }

    const hostname = parsed.hostname.toLowerCase();
    if (
        !hostname ||
        hostname === 'localhost' ||
        hostname.endsWith('.localhost') ||
        hostname.endsWith('.local') ||
        hostname.endsWith('.internal') ||
        hostname === 'metadata.google.internal'
    ) {
        return { ok: false, error: 'Blocked internal hostname' };
    }

    const bareHost = hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(bareHost)) {
        if (isPrivateIp(bareHost)) {
            return { ok: false, error: 'Blocked private IP address' };
        }
        return { ok: true, url: parsed.href, parsed };
    }

    let addresses = dnsCache.get(hostname);
    if (!addresses) {
        try {
            const results = await dns.promises.lookup(hostname, { all: true, verbatim: true });
            addresses = results.map(r => r.address);
            dnsCache.set(hostname, addresses);
        } catch (err) {
            return { ok: false, error: 'Unable to resolve hostname' };
        }
    }

    if (!addresses.length || addresses.some(isPrivateIp)) {
        return { ok: false, error: 'Hostname resolves to a blocked private IP' };
    }

    return { ok: true, url: parsed.href, parsed };
}

/**
 * Strict hostname check for StreamElements URLs so attacker URLs containing
 * "streamelements.com" in a path or query parameter cannot receive JWT tokens.
 */
function isStreamElementsUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return false;
    try {
        const parsed = new URL(urlStr);
        const host = parsed.hostname.toLowerCase();
        return host === 'streamelements.com' || host.endsWith('.streamelements.com');
    } catch (e) {
        return false;
    }
}

/**
 * Same-origin guard for sensitive state-mutating API routes to block cross-site CSRF.
 * Allows requests without an Origin header (e.g., same-origin non-CORS or local CLI)
 * while rejecting mismatched cross-origin browser requests.
 */
function requireSameOrigin(req, res, next) {
    const origin = req.headers.origin;
    if (!origin) return next();

    try {
        const originHost = new URL(origin).host.toLowerCase();
        const requestHost = (req.get('host') || '').toLowerCase();
        if (originHost === requestHost) {
            return next();
        }
        // Also allow localhost <-> 127.0.0.1 on the same port during local dev
        const originParsed = new URL(origin);
        const isLocalOrigin = originParsed.hostname === 'localhost' || originParsed.hostname === '127.0.0.1';
        const isLocalReq = requestHost.startsWith('localhost:') || requestHost.startsWith('127.0.0.1:');
        if (isLocalOrigin && isLocalReq) {
            return next();
        }
    } catch (e) {}

    return res.status(403).json({ error: 'Cross-origin request blocked', message: 'Cross-origin request blocked' });
}

module.exports = {
    escapeHtml,
    isPrivateIp,
    validateExternalUrl,
    isStreamElementsUrl,
    requireSameOrigin
};
