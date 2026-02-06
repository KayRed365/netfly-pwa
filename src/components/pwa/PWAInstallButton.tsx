import { useState, useEffect } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { toast } from 'sonner';

export default function PWAInstallButton() {
    const [installPrompt, setInstallPrompt] = useState<any>(null);
    const [isInstalled, setIsInstalled] = useState(false);

    useEffect(() => {
        const handleBeforeInstallPrompt = (e: any) => {
            // Prevent the mini-infobar from appearing on mobile
            e.preventDefault();
            // Stash the event so it can be triggered later.
            setInstallPrompt(e);
            console.log('PWA Install Prompt Stashed');
        };

        const handleAppInstalled = () => {
            // Clear the deferredPrompt so it can be garbage collected
            setInstallPrompt(null);
            setIsInstalled(true);
            toast.success('Application installée avec succès !');
            console.log('PWA Installed');
        };

        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
        window.addEventListener('appinstalled', handleAppInstalled);

        // Check if already installed
        if (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as any).standalone) {
            setIsInstalled(true);
        }

        return () => {
            window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
            window.removeEventListener('appinstalled', handleAppInstalled);
        };
    }, []);

    const handleInstallClick = async () => {
        if (!installPrompt) {
            // If no prompt is available, it might already be installed or not supported
            if (isInstalled) {
                toast.info('L\'application est déjà installée.');
            } else {
                toast.info('Installation non disponible. Essayez via les paramètres de votre navigateur.');
            }
            return;
        }

        // Show the install prompt
        installPrompt.prompt();

        // Wait for the user to respond to the prompt
        const { outcome } = await installPrompt.userChoice;
        console.log(`User response to the install prompt: ${outcome}`);

        // We've used the prompt, and can't use it again, throw it away
        setInstallPrompt(null);
    };

    if (isInstalled) return null;

    return (
        <button
            onClick={handleInstallClick}
            className="glass-button-primary !rounded-full !px-4 !py-2 flex items-center gap-2 text-xs md:text-sm shadow-glow transition-all hover:scale-105"
            title="Installer l'application"
        >
            <Smartphone className="h-4 w-4" />
            <span className="hidden sm:inline">Installer l'App</span>
            <Download className="h-3 w-3 opacity-70" />
        </button>
    );
}
