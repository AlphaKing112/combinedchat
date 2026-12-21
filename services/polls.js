/**
 * Global Poll State Manager with deduplicated voting and clean timer lifecycle.
 */
class PollManager {
    constructor(io) {
        this.io = io;
        this.activePoll = null;
        this.pollTimerTimeout = null;
        this.pollHideTimeout = null;
        this.pollUpdateTimer = null;
        this.lastPollUpdateEmitAt = 0;
        this.pendingPollUpdate = false;
        this.currentPollFont = 'Press Start 2P';
    }

    schedulePollUpdateBroadcast() {
        const now = Date.now();
        const elapsed = now - this.lastPollUpdateEmitAt;
        const COALESCE_MS = 150;

        // Leading edge: emit immediately if >=150ms since last update; coalesce rapid vote bursts
        if (elapsed >= COALESCE_MS) {
            this.lastPollUpdateEmitAt = now;
            this.pendingPollUpdate = false;
            if (this.pollUpdateTimer) {
                clearTimeout(this.pollUpdateTimer);
                this.pollUpdateTimer = null;
            }
            this.io.emit('pollUpdate', this.getPayload());
            return;
        }

        this.pendingPollUpdate = true;
        if (!this.pollUpdateTimer) {
            this.pollUpdateTimer = setTimeout(() => {
                this.pollUpdateTimer = null;
                if (this.pendingPollUpdate && this.activePoll && this.activePoll.active && !this.activePoll.ended) {
                    this.pendingPollUpdate = false;
                    this.lastPollUpdateEmitAt = Date.now();
                    this.io.emit('pollUpdate', this.getPayload());
                }
            }, COALESCE_MS - elapsed);
            if (typeof this.pollUpdateTimer.unref === 'function') this.pollUpdateTimer.unref();
        }
    }

    getPayload() {
        if (!this.activePoll) {
            return { active: false, font: this.currentPollFont };
        }
        return {
            active: !!this.activePoll.active,
            ended: !!this.activePoll.ended,
            title: this.activePoll.title,
            options: this.activePoll.options
                ? this.activePoll.options.map(o => ({
                    id: o.id,
                    label: o.label,
                    keyword: o.keyword,
                    votes: o.votes
                }))
                : [],
            totalVotes: this.activePoll.totalVotes || 0,
            duration: this.activePoll.duration,
            endTime: this.activePoll.endTime,
            targetPlatform: this.activePoll.targetPlatform || 'all',
            font: this.activePoll.font || this.currentPollFont
        };
    }

    updateFont(font) {
        if (!font || typeof font !== 'string') return;
        const cleanFont = font.trim().slice(0, 60);
        if (!cleanFont) return;

        this.currentPollFont = cleanFont;
        if (this.activePoll) {
            this.activePoll.font = cleanFont;
        }
        // Single event carries the updated font (poll.html listens to pollFontChanged)
        this.io.emit('pollFontChanged', { font: cleanFont });
    }

    createPoll({ title, options, duration, targetPlatform, font } = {}) {
        if (this.pollTimerTimeout) {
            clearTimeout(this.pollTimerTimeout);
            this.pollTimerTimeout = null;
        }
        if (this.pollHideTimeout) {
            clearTimeout(this.pollHideTimeout);
            this.pollHideTimeout = null;
        }
        if (this.pollUpdateTimer) {
            clearTimeout(this.pollUpdateTimer);
            this.pollUpdateTimer = null;
        }
        this.pendingPollUpdate = false;
        this.lastPollUpdateEmitAt = 0;

        if (font && typeof font === 'string') {
            this.currentPollFont = font.trim().slice(0, 60) || this.currentPollFont;
        }

        const formattedOptions = (Array.isArray(options) ? options : []).slice(0, 10).map((opt, i) => ({
            id: i + 1,
            label: String(opt?.label || `Option ${i + 1}`).trim().slice(0, 120),
            keyword: String(opt?.keyword || (i + 1)).trim().slice(0, 40),
            votes: 0
        }));

        if (formattedOptions.length < 2) return null;

        const durationSec = Math.max(0, Math.min(3600, parseInt(duration, 10) || 0));
        const endTime = durationSec > 0 ? Date.now() + (durationSec * 1000) : null;

        this.activePoll = {
            active: true,
            ended: false,
            title: String(title || 'Live Stream Poll').trim().slice(0, 160),
            options: formattedOptions,
            totalVotes: 0,
            voterMap: new Map(),
            duration: durationSec,
            endTime,
            targetPlatform: targetPlatform || 'all',
            font: this.currentPollFont
        };

        if (endTime) {
            this.pollTimerTimeout = setTimeout(() => {
                this.endPoll();
            }, durationSec * 1000);
        }

        const payload = this.getPayload();
        // Emit pollCreated once (both poll.html and dashboard listen to it)
        this.io.emit('pollCreated', payload);
        return payload;
    }

    processVote(platform, username, text) {
        if (!this.activePoll || !this.activePoll.active || this.activePoll.ended) return false;
        if (!text || !username || !platform) return false;

        if (this.activePoll.targetPlatform && this.activePoll.targetPlatform !== 'all') {
            if (String(platform).toLowerCase() !== String(this.activePoll.targetPlatform).toLowerCase()) {
                return false;
            }
        }

        const trimmedText = String(text).trim().toLowerCase();
        if (!trimmedText) return false;

        const userKey = `${String(platform).toLowerCase()}:${String(username).toLowerCase()}`;

        // Prioritize exact custom keyword match before numeric index fallback
        let matchedOption = null;
        for (const opt of this.activePoll.options) {
            const kw = (opt.keyword || '').trim().toLowerCase();
            if (kw && (trimmedText === kw || trimmedText === `!vote ${kw}`)) {
                matchedOption = opt;
                break;
            }
        }
        if (!matchedOption) {
            for (let idx = 0; idx < this.activePoll.options.length; idx++) {
                const indexStr = String(idx + 1);
                if (trimmedText === indexStr || trimmedText === `!vote ${indexStr}`) {
                    matchedOption = this.activePoll.options[idx];
                    break;
                }
            }
        }

        if (!matchedOption) return false;

        const previousVoteId = this.activePoll.voterMap.get(userKey);
        if (previousVoteId === matchedOption.id) return false;

        if (previousVoteId !== undefined) {
            const prevOpt = this.activePoll.options.find(o => o.id === previousVoteId);
            if (prevOpt && prevOpt.votes > 0) prevOpt.votes -= 1;
        }

        matchedOption.votes += 1;
        this.activePoll.voterMap.set(userKey, matchedOption.id);
        this.activePoll.totalVotes = this.activePoll.voterMap.size;

        this.schedulePollUpdateBroadcast();
        return true;
    }

    endPoll() {
        if (!this.activePoll || this.activePoll.ended) return;

        if (this.pollTimerTimeout) {
            clearTimeout(this.pollTimerTimeout);
            this.pollTimerTimeout = null;
        }
        if (this.pollHideTimeout) {
            clearTimeout(this.pollHideTimeout);
            this.pollHideTimeout = null;
        }
        if (this.pollUpdateTimer) {
            clearTimeout(this.pollUpdateTimer);
            this.pollUpdateTimer = null;
        }
        this.pendingPollUpdate = false;
        this.lastPollUpdateEmitAt = 0;

        this.activePoll.ended = true;
        this.io.emit('pollEnd', this.getPayload());

        // Remove overlay & reset poll state 10 seconds after poll ends
        this.pollHideTimeout = setTimeout(() => {
            this.pollHideTimeout = null;
            if (this.activePoll) {
                this.activePoll = { active: false };
                this.io.emit('pollState', this.getPayload());
                this.io.emit('pollCleared');
            }
        }, 10000);
        if (typeof this.pollHideTimeout.unref === 'function') this.pollHideTimeout.unref();
    }

    cleanup() {
        if (this.pollTimerTimeout) clearTimeout(this.pollTimerTimeout);
        if (this.pollHideTimeout) clearTimeout(this.pollHideTimeout);
        if (this.pollUpdateTimer) clearTimeout(this.pollUpdateTimer);
    }
}

module.exports = PollManager;
