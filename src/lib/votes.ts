/**
 * Like/Vote system for movies and series
 * Stores votes in localStorage and syncs with API
 */

const VOTES_KEY = 'netfly_votes';

export interface Vote {
    mediaUrl: string;
    type: 'like' | 'dislike';
    timestamp: number;
}

/**
 * Get user's vote for a media
 */
export function getUserVote(mediaUrl: string): 'like' | 'dislike' | null {
    try {
        const votes = JSON.parse(localStorage.getItem(VOTES_KEY) || '{}') as Record<string, Vote>;
        return votes[mediaUrl]?.type || null;
    } catch {
        return null;
    }
}

/**
 * Toggle like for a media
 */
export function toggleLike(mediaUrl: string): 'like' | null {
    try {
        const votes = JSON.parse(localStorage.getItem(VOTES_KEY) || '{}') as Record<string, Vote>;

        if (votes[mediaUrl]?.type === 'like') {
            // Remove like
            delete votes[mediaUrl];
            localStorage.setItem(VOTES_KEY, JSON.stringify(votes));
            return null;
        } else {
            // Add like
            votes[mediaUrl] = {
                mediaUrl,
                type: 'like',
                timestamp: Date.now(),
            };
            localStorage.setItem(VOTES_KEY, JSON.stringify(votes));
            return 'like';
        }
    } catch {
        return null;
    }
}

/**
 * Get total likes count for a media (from localStorage)
 */
export function getLocalLikesCount(): number {
    try {
        const votes = JSON.parse(localStorage.getItem(VOTES_KEY) || '{}') as Record<string, Vote>;
        return Object.values(votes).filter(v => v.type === 'like').length;
    } catch {
        return 0;
    }
}
