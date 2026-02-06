import { useState, useEffect } from 'react';
import { MessageCircle, Send, Trash2, User } from 'lucide-react';
import {
    getComments,
    addComment,
    deleteComment,
    getUsername,
    setUsername as setUsernamePersist,
    type Comment,
} from '@/lib/comments';

interface CommentSectionProps {
    mediaUrl: string;
    apiComments?: Array<{ author: string; text: string; date?: string }>;
}

export default function CommentSection({ mediaUrl, apiComments = [] }: CommentSectionProps) {
    const [userComments, setUserComments] = useState<Comment[]>([]);
    const [newComment, setNewComment] = useState('');
    const [username, setUsername] = useState('');
    const [isEditingName, setIsEditingName] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);

    useEffect(() => {
        setUsername(getUsername());
        loadComments();

        // Listen for comments from other tabs
        const handleStorage = (e: StorageEvent) => {
            if (e.key === 'netfly_comments') {
                loadComments();
            }
        };

        window.addEventListener('storage', handleStorage);
        return () => window.removeEventListener('storage', handleStorage);
    }, [mediaUrl]);

    const loadComments = async () => {
        const comments = await getComments(mediaUrl);
        setUserComments(comments);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newComment.trim() || isSubmitting) return;

        setIsSubmitting(true);
        try {
            await addComment(mediaUrl, newComment);
            setNewComment('');
            await loadComments();
        } catch (error) {
            console.error('Failed to post comment:', error);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (commentId: string) => {
        if (await deleteComment(commentId)) {
            await loadComments();
        }
    };

    const handleSaveUsername = () => {
        if (username.trim()) {
            setUsernamePersist(username);
            setIsEditingName(false);
        }
    };

    // Merge API comments and user comments
    const allComments = [
        ...userComments,
        ...apiComments.map((c, i) => ({
            id: `api-${i}`,
            media_url: mediaUrl,
            author: c.author,
            text: c.text,
            created_at: c.date || new Date().toISOString(),
            isApiComment: true,
        })),
    ];

    return (
        <div className="max-w-2xl space-y-6">
            {/* Username Section */}
            <div className="glass-card p-4">
                <div className="flex items-center gap-3">
                    <User className="h-5 w-5 text-muted-foreground" />
                    {isEditingName ? (
                        <div className="flex flex-1 gap-2">
                            <input
                                type="text"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && handleSaveUsername()}
                                className="flex-1 rounded-lg bg-glass-hover px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                                placeholder="Votre pseudo"
                                maxLength={30}
                                autoFocus
                            />
                            <button
                                onClick={handleSaveUsername}
                                className="glass-button !py-2 !px-4 text-sm"
                            >
                                OK
                            </button>
                        </div>
                    ) : (
                        <div className="flex flex-1 items-center justify-between">
                            <span className="font-medium">{username}</span>
                            <button
                                onClick={() => setIsEditingName(true)}
                                className="text-sm text-muted-foreground hover:text-foreground"
                            >
                                Modifier
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Comment Form */}
            <form onSubmit={handleSubmit} className="glass-card p-4">
                <div className="mb-3 flex items-center gap-2">
                    <MessageCircle className="h-5 w-5 text-primary" />
                    <h3 className="font-semibold">Ajouter un commentaire</h3>
                </div>
                <textarea
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                    placeholder="Partagez votre avis..."
                    className="mb-3 w-full rounded-lg bg-glass-hover px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary resize-none"
                    rows={3}
                    maxLength={500}
                />
                <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">
                        {newComment.length}/500
                    </span>
                    <button
                        type="submit"
                        disabled={!newComment.trim() || isSubmitting}
                        className="glass-button-primary !py-2 !px-4 text-sm disabled:opacity-50"
                    >
                        <Send className="h-4 w-4" />
                        Publier
                    </button>
                </div>
            </form>

            {/* Comments List */}
            <div className="space-y-3">
                {allComments.length > 0 ? (
                    allComments.map((comment) => (
                        <div key={comment.id} className="glass-card p-4">
                            <div className="mb-2 flex items-start justify-between">
                                <div className="flex items-center gap-2">
                                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20">
                                        <User className="h-4 w-4 text-primary" />
                                    </div>
                                    <div>
                                        <span className="font-medium">{comment.author}</span>
                                        {comment.created_at && (
                                            <span className="ml-2 text-sm text-muted-foreground">
                                                {new Date(comment.created_at).toLocaleDateString('fr-FR', {
                                                    day: 'numeric',
                                                    month: 'short',
                                                    hour: '2-digit',
                                                    minute: '2-digit',
                                                })}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                {!('isApiComment' in comment) && comment.author === getUsername() && (
                                    <button
                                        onClick={() => handleDelete(comment.id)}
                                        className="text-muted-foreground hover:text-destructive transition-colors"
                                        title="Supprimer"
                                    >
                                        <Trash2 className="h-4 w-4" />
                                    </button>
                                )}
                            </div>
                            <p className="text-muted-foreground leading-relaxed">{comment.text}</p>
                        </div>
                    ))
                ) : (
                    <div className="glass-card p-8 text-center">
                        <MessageCircle className="mx-auto mb-3 h-12 w-12 text-muted-foreground opacity-50" />
                        <p className="text-muted-foreground">
                            Aucun commentaire pour le moment.
                            <br />
                            Soyez le premier à partager votre avis !
                        </p>
                    </div>
                )}
            </div>
        </div>
    );
}
