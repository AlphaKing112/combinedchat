const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');

let writeQueue = Promise.resolve();
let envDiskPersistDisabled = false;

function isEphemeralCloudEnv() {
    return (
        process.env.RENDER === 'true' ||
        process.env.VERCEL === '1' ||
        process.env.ENV_PERSIST === 'false'
    );
}

function sanitizeEnvValue(val) {
    if (val === null || val === undefined) return '';
    // Strip CR/LF and null bytes to prevent .env key injection
    return String(val).replace(/[\r\n\0]/g, '').trim();
}

/**
 * Safely updates one or more keys in both process.env and .env asynchronously.
 * Operations are serialized to prevent concurrent file corruption, and disk writes
 * are skipped cleanly on ephemeral/read-only cloud environments like Render.
 */
function updateEnvVars(updates) {
    const cleanUpdates = {};
    for (const [key, rawVal] of Object.entries(updates || {})) {
        if (!/^[A-Z][A-Z0-9_]*$/.test(key)) continue;
        const cleanVal = sanitizeEnvValue(rawVal);
        cleanUpdates[key] = cleanVal;
        process.env[key] = cleanVal;
    }

    if (Object.keys(cleanUpdates).length === 0 || envDiskPersistDisabled || isEphemeralCloudEnv()) {
        return Promise.resolve();
    }

    writeQueue = writeQueue
        .then(async () => {
            let envContent = '';
            try {
                envContent = await fs.promises.readFile(ENV_PATH, 'utf8');
            } catch (err) {
                if (err.code !== 'ENOENT') throw err;
            }

            const lines = envContent ? envContent.split(/\r?\n/) : [];
            const handledKeys = new Set();

            const nextLines = lines.map((line) => {
                const match = line.match(/^([A-Z][A-Z0-9_]*)=/);
                if (match && Object.prototype.hasOwnProperty.call(cleanUpdates, match[1])) {
                    handledKeys.add(match[1]);
                    return `${match[1]}=${cleanUpdates[match[1]]}`;
                }
                return line;
            });

            for (const [key, val] of Object.entries(cleanUpdates)) {
                if (!handledKeys.has(key)) {
                    nextLines.push(`${key}=${val}`);
                }
            }

            await fs.promises.writeFile(ENV_PATH, nextLines.join('\n').replace(/\n+$/, '\n'), 'utf8');
        })
        .catch((err) => {
            if (err && (err.code === 'EACCES' || err.code === 'EROFS' || err.code === 'EPERM')) {
                envDiskPersistDisabled = true;
            }
            console.warn('[EnvStore] Could not persist .env update:', err.message);
        });

    return writeQueue;
}

module.exports = {
    updateEnvVars,
    sanitizeEnvValue
};
