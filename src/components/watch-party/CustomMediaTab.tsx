import { useState, useEffect } from 'react';
import { Upload, Save, Settings } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';

interface CustomMediaTabProps {
    onSelect: (content: {
        title: string;
        mediaUrl: string;
        mediaType: 'movie';
        coverUrl: string;
        streamingOptions: Array<{ url: string; player: string; version: string }>;
    }) => void;
}

export default function CustomMediaTab({ onSelect }: CustomMediaTabProps) {
    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        // Create a local URL for immediate playback (Host)
        const localUrl = URL.createObjectURL(file);

        toast.info('Préparation du partage P2P...');

        onSelect({
            title: file.name,
            mediaUrl: localUrl,
            mediaType: 'movie',
            coverUrl: 'https://images.unsplash.com/photo-1626814026160-2237a95fc5a0?q=80&w=2070&auto=format&fit=crop',
            streamingOptions: [{
                url: localUrl,
                player: 'Fichier Local (P2P)',
                version: 'Rave P2P'
            }],
            // @ts-ignore - passing raw file for P2P
            rawFile: file
        });
    };

    return (
        <div className="h-full flex flex-col justify-center pt-2">
            <div className="relative space-y-4 p-6 rounded-xl bg-white/5 border border-white/10 text-center min-h-[300px] flex flex-col justify-center items-center">
                <div className="relative group cursor-pointer w-full h-full flex flex-col items-center justify-center gap-6 mt-4">
                    <input
                        type="file"
                        accept="video/*"
                        onChange={handleFileUpload}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-0"
                    />

                    <div className="p-6 rounded-full bg-white/5 border border-white/10 group-hover:bg-primary/20 group-hover:border-primary/50 transition-all duration-300 transform group-hover:scale-110">
                        <Upload className="h-10 w-10 text-white/50 group-hover:text-primary transition-colors" />
                    </div>

                    <div className="space-y-1 text-center pointer-events-none">
                        <h3 className="text-lg font-medium text-white/90 group-hover:text-primary transition-colors">
                            Galerie
                        </h3>
                        <p className="text-sm text-white/40 group-hover:text-white/60 transition-colors">
                            Appuyez pour sélectionner un film de votre appareil
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
}
