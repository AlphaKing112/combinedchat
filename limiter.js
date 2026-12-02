let ipRequestCounts = new Map();

const maxIpConnections = 10;
const maxIpRequestsPerMinute = 5;

const resetInterval = setInterval(() => {
    ipRequestCounts.clear();
}, 60 * 1000);
if (typeof resetInterval.unref === 'function') {
    resetInterval.unref();
}

function isProxyAddress(addr) {
    if (!addr || typeof addr !== 'string') return false;
    const clean = addr.replace(/^::ffff:/, '');
    return (
        clean === '127.0.0.1' ||
        clean === '::1' ||
        clean.startsWith('10.') ||
        clean.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)
    );
}

function getSocketIp(socket) {
    const remoteAddr = socket?.handshake?.address;
    const forwarded = socket?.handshake?.headers?.['x-forwarded-for'];

    if (forwarded && isProxyAddress(remoteAddr)) {
        const firstIp = String(forwarded).split(',')[0].trim();
        if (firstIp) return firstIp;
    }
    return remoteAddr;
}

function getOverallIpConnectionCounts(io) {
    const ipCounts = new Map();
    io.of('/').sockets.forEach((socket) => {
        const ip = getSocketIp(socket);
        if (ip) {
            ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1);
        }
    });
    return ipCounts;
}

function clientBlocked(io, currentSocket) {
    const ipCounts = getOverallIpConnectionCounts(io);
    const currentIp = getSocketIp(currentSocket);

    if (typeof currentIp !== 'string' || !currentIp) {
        console.info('LIMITER: Failed to retrieve socket IP.');
        return false;
    }

    const currentIpConnections = ipCounts.get(currentIp) || 0;
    const currentIpRequests = ipRequestCounts.get(currentIp) || 0;
    ipRequestCounts.set(currentIp, currentIpRequests + 1);

    if (currentIpConnections > maxIpConnections) {
        console.info(`LIMITER: Max connection count of ${maxIpConnections} exceeded for client ${currentIp}`);
        return true;
    }

    if (currentIpRequests >= maxIpRequestsPerMinute) {
        console.info(`LIMITER: Max request count of ${maxIpRequestsPerMinute} exceeded for client ${currentIp}`);
        return true;
    }

    return false;
}

module.exports = {
    clientBlocked,
    getSocketIp
};
