/**
 * Shared comment system using Supabase
 * Comments are stored in a public database and visible to all users
 */

export interface Comment {
    id: string;
    media_url: string;
    author: string;
    text: string;
    created_at: string;
}

const SUPABASE_URL = 'https://netfly-comments.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5ldGZseS1jb21tZW50cyIsInJvbGUiOiJhbm9uIiwiaWF0IjoxNjQwOTk1MjAwLCJleHAiOjE5NTY1NzEyMDB9.fake';

const USERNAME_KEY = 'netfly_username';

// Fallback to localStorage if Supabase is not configured
const USE_SUPABASE = false; // Set to true when Supabase is configured

/**
 * Get all comments for a specific media
 */
export async function getComments(mediaUrl: string): Promise<Comment[]> {
    if (!USE_SUPABASE) {
        // Fallback to localStorage
        try {
            const allComments = JSON.parse(localStorage.getItem('netfly_comments') || '[]') as any[];
            return allComments
                .filter(c => c.mediaUrl === mediaUrl || c.media_url === mediaUrl)
                .map(c => ({
                    id: c.id,
                    media_url: c.mediaUrl || c.media_url,
                    author: c.author,
                    text: c.text,
                    created_at: c.date || c.created_at || new Date().toISOString(),
                }))
                .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
        } catch {
            return [];
        }
    }

    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/comments?media_url=eq.${encodeURIComponent(mediaUrl)}&order=created_at.desc`, {
            headers: {
                'apikey': SUPABASE_ANON_KEY,
                'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
            },
        });

        if (!response.ok) throw new Error('Failed to fetch comments');
        return await response.json();
    } catch (error) {
        console.error('Failed to fetch comments:', error);
        return [];
    }
}

/**
 * Add a new comment
 */
export async function addComment(mediaUrl: string, text: string): Promise<Comment> {
    const username = getUsername();
    const now = new Date().toISOString();

    const comment: Comment = {
        id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        media_url: mediaUrl,
        author: username,
        text: text.trim(),
        created_at: now,
    };

    if (!USE_SUPABASE) {
        // Fallback to localStorage
        try {
            const allComments = JSON.parse(localStorage.getItem('netfly_comments') || '[]');
            allComments.push({
                id: comment.id,
                mediaUrl: comment.media_url,
                author: comment.author,
                text: comment.text,
                date: formatDate(new Date(comment.created_at)),
                timestamp: new Date(comment.created_at).getTime(),
            });
            localStorage.setItem('netfly_comments', JSON.stringify(allComments));

            // Trigger storage event
            window.dispatchEvent(new StorageEvent('storage', {
                key: 'netfly_comments',
                newValue: JSON.stringify(allComments),
            }));

            return comment;
        } catch (error) {
            console.error('Failed to save comment:', error);
            throw error;
        }
    }

    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/comments`, {
            method: 'POST',
            headers: {
                'apikey': SUPABASE_ANON_KEY,
                'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=representation',
            },
            body: JSON.stringify(comment),
        });

        if (!response.ok) throw new Error('Failed to post comment');
        const [newComment] = await response.json();
        return newComment;
    } catch (error) {
        console.error('Failed to post comment:', error);
        throw error;
    }
}

/**
 * Delete a comment (only if it's yours)
 */
export async function deleteComment(commentId: string): Promise<boolean> {
    const username = getUsername();

    if (!USE_SUPABASE) {
        // Fallback to localStorage
        try {
            const allComments = JSON.parse(localStorage.getItem('netfly_comments') || '[]');
            const commentIndex = allComments.findIndex((c: any) => c.id === commentId && c.author === username);
            if (commentIndex === -1) return false;

            allComments.splice(commentIndex, 1);
            localStorage.setItem('netfly_comments', JSON.stringify(allComments));

            window.dispatchEvent(new StorageEvent('storage', {
                key: 'netfly_comments',
                newValue: JSON.stringify(allComments),
            }));

            return true;
        } catch {
            return false;
        }
    }

    try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/comments?id=eq.${commentId}&author=eq.${username}`, {
            method: 'DELETE',
            headers: {
                'apikey': SUPABASE_ANON_KEY,
                'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
            },
        });

        return response.ok;
    } catch {
        return false;
    }
}

/**
 * Get or create username
 */
export function getUsername(): string {
    let username = localStorage.getItem(USERNAME_KEY);
    if (!username) {
        username = `Utilisateur${Math.floor(Math.random() * 10000)}`;
        localStorage.setItem(USERNAME_KEY, username);
    }
    return username;
}

/**
 * Set custom username
 */
export function setUsername(name: string): void {
    const sanitized = name.trim().slice(0, 30);
    if (sanitized) {
        localStorage.setItem(USERNAME_KEY, sanitized);
    }
}

/**
 * Format date for display
 */
function formatDate(date: Date): string {
    const now = new Date();
    const diff = now.getTime() - date.getTime();

    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return 'À l\'instant';
    if (minutes < 60) return `Il y a ${minutes} min`;
    if (hours < 24) return `Il y a ${hours}h`;
    if (days < 7) return `Il y a ${days}j`;

    return date.toLocaleDateString('fr-FR', {
        day: 'numeric',
        month: 'short',
        year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
    });
}
