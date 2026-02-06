import { useState, useEffect, useRef } from 'react';
import { Send, Smile, Sticker, ImagePlus, X, Loader2 } from 'lucide-react';
import {
  ChatMessage,
  sendMessage,
  getRoomMessages,
  subscribeToMessages,
  sendReaction,
  subscribeToReactions,
  LiveReaction,
  getParticipantId,
} from '@/lib/watch-party';
import { uploadChatImage } from '@/lib/watch-party-storage';
// import TelegramStickerPicker from './TelegramStickerPicker';
import EmojiReactionPicker from './EmojiReactionPicker';
import LiveEmojiOverlay from './LiveEmojiOverlay';
// import SmartSticker from './SmartSticker';

interface ChatPanelProps {
  roomId: string;
  onReaction?: (reaction: LiveReaction) => void;
}

export default function ChatPanel({ roomId, onReaction }: ChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState('');
  const [showStickerPicker, setShowStickerPicker] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [liveReactions, setLiveReactions] = useState<LiveReaction[]>([]);

  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const currentParticipantId = getParticipantId();

  // Load initial messages
  useEffect(() => {
    getRoomMessages(roomId).then(setMessages);
  }, [roomId]);

  // Subscribe to new messages
  useEffect(() => {
    const unsubscribe = subscribeToMessages(roomId, (newMessage) => {
      setMessages(prev => [...prev, newMessage]);
    });
    return unsubscribe;
  }, [roomId]);

  // Subscribe to live reactions
  useEffect(() => {
    const unsubscribe = subscribeToReactions(roomId, (reaction) => {
      setLiveReactions(prev => [...prev, reaction]);
      onReaction?.(reaction);

      // Remove reaction after animation
      setTimeout(() => {
        setLiveReactions(prev => prev.filter(r => r.id !== reaction.id));
      }, 3000);
    });
    return unsubscribe;
  }, [roomId, onReaction]);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = async () => {
    if (isUploading) return;

    const textToSend = inputValue.trim();
    const fileToSend = imageFile;

    if (!textToSend && !fileToSend) return;

    // Clear text immediately for UX
    setInputValue('');

    // Upload image if present (store only URL in DB)
    if (fileToSend) {
      setIsUploading(true);
      try {
        const publicUrl = await uploadChatImage(roomId, fileToSend);
        const msg = await sendMessage(roomId, publicUrl, 'image');
        if (msg) {
          console.log('Image message sent:', msg);
        } else {
          console.error('Failed to send image message');
        }
      } catch (error) {
        console.error('Error uploading image:', error);
        // Try fallback: send as data URL if upload fails
        try {
          const reader = new FileReader();
          reader.onload = async () => {
            const dataUrl = reader.result as string;
            await sendMessage(roomId, dataUrl, 'image');
          };
          reader.readAsDataURL(fileToSend);
        } catch (err) {
          console.error('Fallback also failed:', err);
        }
      } finally {
        setIsUploading(false);
        setImageFile(null);
        if (imagePreview) URL.revokeObjectURL(imagePreview);
        setImagePreview(null);
      }
    }

    // Send text if present
    if (textToSend) {
      await sendMessage(roomId, textToSend);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleStickerSelect = async (stickerUrl: string, stickerType: 'tgs' | 'webp' | 'webm') => {
    // Send the sticker URL as the content with the type info
    await sendMessage(roomId, stickerUrl, 'sticker', stickerType);
    setShowStickerPicker(false);
  };

  const handleEmojiReaction = async (emojiId: string) => {
    await sendReaction(roomId, emojiId);
    setShowEmojiPicker(false);
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith('image/')) return;

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) return;

    // Clear previous preview URL
    if (imagePreview) {
      try {
        URL.revokeObjectURL(imagePreview);
      } catch {
        // ignore
      }
    }

    setImageFile(file);
    setImagePreview(URL.createObjectURL(file));

    // Allow re-selecting the same file
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Parse URLs in message
  const formatMessage = (content: string) => {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = content.split(urlRegex);

    return parts.map((part, i) => {
      if (urlRegex.test(part)) {
        return (
          <a
            key={i}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline hover:text-primary/80"
          >
            {part}
          </a>
        );
      }
      return part;
    });
  };

  // Render sticker based on type
  const renderSticker = (msg: ChatMessage) => {
    const stickerUrl = msg.content || '';
    const stickerType = msg.sticker_id as 'tgs' | 'webp' | 'webm' | null;

    // If it's a Telegram sticker URL
    if (stickerUrl.startsWith('http')) {
      return (
        /* <SmartSticker
          sticker={{
            index: 0,
            url: stickerUrl,
            extension: stickerType || 'webp',
            type: stickerType === 'tgs' ? 'animated' : stickerType === 'webm' ? 'video' : 'static',
            is_animated: stickerType === 'tgs',
            is_video: stickerType === 'webm',
          }}
          size={96}
        /> */
        <img src={stickerUrl} alt="sticker" className="w-24 h-24 object-contain" />
      );
    }

    // Fallback for old sticker format
    return (
      <img
        src={`/stickers/${msg.sticker_id}.gif`}
        alt="sticker"
        className="w-24 h-24 object-contain"
        onError={(e) => {
          (e.target as HTMLImageElement).src = '/placeholder.svg';
        }}
      />
    );
  };

  return (
    <div className="chat-container flex flex-col h-full relative" style={{ pointerEvents: 'auto' }}>
      {/* Live emoji overlay */}
      <LiveEmojiOverlay reactions={liveReactions} />

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3 scrollbar-hide">
        {messages.length === 0 ? (
          <div className="text-center text-muted-foreground text-sm py-8">
            Pas encore de messages. Commencez la conversation !
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.participant_id === currentParticipantId ? 'items-end' : 'items-start'
                }`}
            >
              <span className="text-[10px] text-muted-foreground mb-1">
                {msg.participant_name}
              </span>
              <div
                className={`max-w-[85%] rounded-2xl px-3 py-2 ${msg.participant_id === currentParticipantId
                  ? 'bg-primary text-primary-foreground rounded-br-md'
                  : 'bg-glass-hover rounded-bl-md'
                  }`}
              >
                {msg.sticker_id === 'image' ? (
                  // Handle images (sticker_id = 'image' is the marker)
                  <img
                    src={msg.content || ''}
                    alt="Image partagée"
                    className="max-w-full max-h-48 rounded-lg object-contain"
                    loading="lazy"
                  />
                ) : msg.message_type === 'sticker' ? (
                  <div className="w-24 h-24">
                    {renderSticker(msg)}
                  </div>
                ) : msg.message_type === 'image' ? (
                  <img
                    src={msg.content || ''}
                    alt="Image partagée"
                    className="max-w-full max-h-48 rounded-lg object-contain"
                    loading="lazy"
                  />
                ) : msg.message_type === 'system' ? (
                  <span className="text-xs italic text-muted-foreground">
                    {msg.content}
                  </span>
                ) : (
                  <span className="text-sm break-words">
                    {formatMessage(msg.content || '')}
                  </span>
                )}
              </div>
              <span className="text-[9px] text-muted-foreground mt-0.5">
                {new Date(msg.created_at).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit'
                })}
              </span>
            </div>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Pickers */}
      {showStickerPicker && (
        <div className="absolute bottom-full left-0 p-4 bg-background border border-border rounded-lg shadow-xl mb-2 text-xs text-muted-foreground">
          Stickers temporairement désactivés.
          <button onClick={() => setShowStickerPicker(false)} className="block mt-2 text-primary">Fermer</button>
        </div>
      )}

      {showEmojiPicker && (
        <EmojiReactionPicker
          onSelect={handleEmojiReaction}
          onClose={() => setShowEmojiPicker(false)}
        />
      )}

      {/* Image Preview */}
      {imagePreview && (
        <div className="px-3 py-2 border-t border-glass-border">
          <div className="relative inline-block">
            <img src={imagePreview} alt="Preview" className="max-h-24 rounded-lg" />
            <button
              onClick={() => {
                if (imagePreview) {
                  try {
                    URL.revokeObjectURL(imagePreview);
                  } catch {
                    // ignore
                  }
                }
                setImagePreview(null);
                setImageFile(null);
              }}
              className="absolute -top-2 -right-2 p-1 rounded-full bg-destructive text-destructive-foreground"
              disabled={isUploading}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          {isUploading && (
            <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              Envoi de l’image…
            </div>
          )}
        </div>
      )}

      {/* Input */}
      <div className="p-3 border-t border-glass-border">
        <div className="flex items-center gap-2">
          {/* Hidden file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            onChange={handleImageSelect}
            className="hidden"
          />

          <button
            onClick={() => fileInputRef.current?.click()}
            className="p-2 rounded-full hover:bg-glass-hover transition-colors"
            title="Envoyer une image"
          >
            <ImagePlus className="h-5 w-5 text-muted-foreground" />
          </button>
          <button
            onClick={() => {
              setShowStickerPicker(!showStickerPicker);
              setShowEmojiPicker(false);
            }}
            className="p-2 rounded-full hover:bg-glass-hover transition-colors"
            title="Stickers Telegram"
          >
            <Sticker className="h-5 w-5 text-muted-foreground" />
          </button>
          <button
            onClick={() => {
              setShowEmojiPicker(!showEmojiPicker);
              setShowStickerPicker(false);
            }}
            className="p-2 rounded-full hover:bg-glass-hover transition-colors"
            title="Réactions emoji"
          >
            <Smile className="h-5 w-5 text-muted-foreground" />
          </button>
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Message..."
            className="flex-1 bg-glass-hover rounded-full px-4 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/50"
          />
          <button
            onClick={handleSend}
            disabled={isUploading || (!inputValue.trim() && !imagePreview)}
            className="p-2 rounded-full bg-primary text-primary-foreground disabled:opacity-50 disabled:cursor-not-allowed transition-all hover:scale-105"
          >
            {isUploading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Send className="h-5 w-5" />}
          </button>
        </div>
      </div>
    </div>
  );
}
