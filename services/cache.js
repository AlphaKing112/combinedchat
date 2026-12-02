/**
 * Bounded LRU cache with optional TTL expiration and in-flight request deduplication.
 */
class BoundedCache {
    constructor(maxSize = 500, ttlMs = 0) {
        this.maxSize = maxSize;
        this.ttlMs = ttlMs;
        this.store = new Map();
    }

    get(key) {
        const entry = this.store.get(key);
        if (!entry) return undefined;

        if (this.ttlMs > 0 && Date.now() > entry.expiresAt) {
            this.store.delete(key);
            return undefined;
        }

        // Refresh recency for LRU behavior
        this.store.delete(key);
        this.store.set(key, entry);
        return entry.value;
    }

    has(key) {
        return this.get(key) !== undefined;
    }

    set(key, value, customTtlMs) {
        const ttl = customTtlMs !== undefined ? customTtlMs : this.ttlMs;
        if (this.store.has(key)) {
            this.store.delete(key);
        } else if (this.store.size >= this.maxSize) {
            const oldestKey = this.store.keys().next().value;
            this.store.delete(oldestKey);
        }

        this.store.set(key, {
            value,
            expiresAt: ttl > 0 ? Date.now() + ttl : Infinity
        });
    }

    delete(key) {
        return this.store.delete(key);
    }

    clear() {
        this.store.clear();
    }

    get size() {
        return this.store.size;
    }
}

/**
 * Deduplicate concurrent async operations for the same key.
 */
function dedupeInFlight(pendingMap, key, asyncFn) {
    if (pendingMap.has(key)) {
        return pendingMap.get(key);
    }
    const promise = Promise.resolve()
        .then(asyncFn)
        .finally(() => {
            pendingMap.delete(key);
        });
    pendingMap.set(key, promise);
    return promise;
}

module.exports = {
    BoundedCache,
    dedupeInFlight
};
