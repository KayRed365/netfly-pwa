import { useState, useEffect, useRef, useCallback } from 'react';
import SimplePeer, { Instance as PeerInstance } from 'simple-peer';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

interface TransferState {
    isTransferring: boolean;
    progress: number;
    fileName: string | null;
    fileUrl: string | null;
    role: 'host' | 'guest';
}

interface ChunkData {
    type: 'meta' | 'chunk' | 'end';
    payload?: any;
    chunkIndex?: number;
    totalChunks?: number;
}

export function useFileTransfer(
    roomId: string,
    userId: string,
    isHost: boolean,
    participants: any[]
) {
    const [transferState, setTransferState] = useState<TransferState>({
        isTransferring: false,
        progress: 0,
        fileName: null,
        fileUrl: null,
        role: isHost ? 'host' : 'guest'
    });

    const peersRef = useRef<{ [key: string]: PeerInstance }>({});
    const incomingFileRef = useRef<{
        chunks: ArrayBuffer[];
        totalSize: number;
        receivedSize: number;
        mimeType: string;
        expectedChunks: number;
    } | null>(null);

    // Keep track of participants to manage connections
    const participantsRef = useRef(participants);
    participantsRef.current = participants;

    // --- SIGNALING ---
    const sendSignal = async (targetId: string, signalData: any) => {
        await supabase.channel(`room_${roomId}`).send({
            type: 'broadcast',
            event: 'p2p_signal',
            payload: {
                senderId: userId,
                targetId,
                signal: signalData
            }
        });
    };

    const createPeer = (targetId: string, initiator: boolean) => {
        if (peersRef.current[targetId]) return peersRef.current[targetId];

        console.log(`Creating peer for ${targetId} (initiator: ${initiator})`);
        const peer = new SimplePeer({
            initiator,
            trickle: false, // Simple signaling for now
            objectMode: false // ArrayBuffers
        });

        peer.on('signal', (signal) => {
            sendSignal(targetId, signal);
        });

        peer.on('connect', () => {
            console.log(`Connected to ${targetId}`);
            toast.success(initiator ? `Connecté à un invité` : `Connecté au Host`);
        });

        peer.on('data', (data: Uint8Array) => {
            handleIncomingData(data);
        });

        peer.on('error', (err) => {
            console.error('Peer error:', err);
        });

        peer.on('close', () => {
            console.log(`Peer ${targetId} closed`);
            delete peersRef.current[targetId];
        });

        peersRef.current[targetId] = peer;
        return peer;
    };

    const handleIncomingData = (data: Uint8Array) => {
        // We expect the first byte (or a simple protocol) to denote message type
        // But for simplicity, we'll try to parse JSON for meta, fallback to chunk for binary

        // Check if it's text (JSON)
        const textDecoder = new TextDecoder();
        try {
            // Create a small view to peek
            const str = textDecoder.decode(data);
            if (str.startsWith('{"type":')) {
                const msg = JSON.parse(str);
                if (msg.type === 'meta') {
                    console.log('Received Meta:', msg);
                    incomingFileRef.current = {
                        chunks: [],
                        totalSize: msg.size,
                        receivedSize: 0,
                        mimeType: msg.mimeType,
                        expectedChunks: msg.totalChunks
                    };
                    setTransferState(prev => ({
                        ...prev,
                        isTransferring: true,
                        progress: 0,
                        fileName: msg.name
                    }));
                    return;
                } else if (msg.type === 'end') {
                    console.log('Received End');
                    finalizeFile();
                    return;
                }
            }
        } catch (e) {
            // Not JSON, assume chunk
        }

        // Process as Chunk
        if (incomingFileRef.current) {
            incomingFileRef.current.chunks.push(data);
            incomingFileRef.current.receivedSize += data.byteLength;

            const progress = Math.round((incomingFileRef.current.receivedSize / incomingFileRef.current.totalSize) * 100);
            setTransferState(prev => ({ ...prev, progress }));
        }
    };

    const finalizeFile = () => {
        if (!incomingFileRef.current) return;

        const blob = new Blob(incomingFileRef.current.chunks, { type: incomingFileRef.current.mimeType });
        const url = URL.createObjectURL(blob);

        setTransferState(prev => ({
            ...prev,
            isTransferring: false,
            progress: 100,
            fileUrl: url
        }));
        toast.success('Fichier reçu ! Lecture...');

        // Cleanup
        incomingFileRef.current = null;
    };

    // --- SENDING ---
    const sendFileP2P = (file: File) => {
        // 1. Send Meta
        const meta = JSON.stringify({
            type: 'meta',
            name: file.name,
            size: file.size,
            mimeType: file.type,
            totalChunks: Math.ceil(file.size / (16 * 1024))
        });

        broadcastData(new TextEncoder().encode(meta));

        // 2. Chunk & Send
        const chunkSize = 16 * 1024; // 16KB safe limit for WebRTC
        let offset = 0;

        setTransferState(prev => ({ ...prev, isTransferring: true, progress: 0, fileName: file.name }));

        const reader = new FileReader();
        reader.onload = (e) => {
            if (!e.target?.result) return;
            const buffer = e.target.result as ArrayBuffer;

            broadcastData(new Uint8Array(buffer));

            offset += chunkSize;
            const progress = Math.min(100, Math.round((offset / file.size) * 100));
            setTransferState(prev => ({ ...prev, progress }));

            if (offset < file.size) {
                readNextChunk();
            } else {
                // End
                const endMsg = JSON.stringify({ type: 'end' });
                broadcastData(new TextEncoder().encode(endMsg));
                setTransferState(prev => ({ ...prev, isTransferring: false }));
                toast.success('Envoi terminé !');
            }
        };

        const readNextChunk = () => {
            const slice = file.slice(offset, offset + chunkSize);
            reader.readAsArrayBuffer(slice);
        };

        readNextChunk();
    };

    const broadcastData = (data: Uint8Array) => {
        Object.values(peersRef.current).forEach(peer => {
            if (peer.connected) {
                try {
                    peer.send(data);
                } catch (err) {
                    console.error('Send error:', err);
                }
            }
        });
    };

    // --- EFFECTS ---

    // Listen for signaling
    useEffect(() => {
        const channel = supabase.channel(`room_${roomId}`);
        channel.on('broadcast', { event: 'p2p_signal' }, ({ payload }) => {
            if (payload.targetId !== userId) return;

            console.log('Got signal from', payload.senderId);

            // If we don't have a peer, create one (non-initiator usually)
            if (!peersRef.current[payload.senderId]) {
                // If I am Host, I initiate. If I am Guest, I accept.
                // Actually, simplest is: Host initiates to everyone.
                // So if I am Guest, I receive offer.
                const isInitiator = false; // Usually only host initiates
                const peer = createPeer(payload.senderId, isInitiator);
                peer.signal(payload.signal);
            } else {
                peersRef.current[payload.senderId].signal(payload.signal);
            }
        }).subscribe();

        return () => {
            channel.unsubscribe();
        };
    }, [roomId, userId]);

    // Host: Manage connections to participants
    useEffect(() => {
        if (!isHost) return;

        participants.forEach(p => {
            if (p.participant_id !== userId && !peersRef.current[p.participant_id]) {
                createPeer(p.participant_id, true);
            }
        });
    }, [participants, isHost, userId]);

    return {
        transferState,
        sendFileP2P
    };
}
