import CryptoJS from 'crypto-js';

// Obfuscated key parts to prevent simple string grep
const K_P1 = 'netfly-secure';
const K_P2 = '-v1-super';
const K_P3 = '-secret-key-2024';

export class SecurityManager {
    private static instance: SecurityManager;
    private isDebugModeDetected = false;

    private constructor() {
        this.initDefenses();
    }

    public static getInstance(): SecurityManager {
        if (!SecurityManager.instance) {
            SecurityManager.instance = new SecurityManager();
        }
        return SecurityManager.instance;
    }

    private getKey(): string {
        return `${K_P1}${K_P2}${K_P3}`;
    }

    public decryptResponse(encryptedData: string): any {
        try {
            const bytes = CryptoJS.AES.decrypt(encryptedData, this.getKey());
            const decryptedString = bytes.toString(CryptoJS.enc.Utf8);

            if (!decryptedString) {
                console.error("Security: Decryption failed (empty result)");
                return null;
            }
            return JSON.parse(decryptedString);
        } catch (e) {
            console.error("Security: Decryption error", e);
            return null;
        }
    }

    private initDefenses() {
        // Only active in production or when explicitly enabled
        if (import.meta.env.MODE === 'development') {
            // return; // Uncomment to disable in dev, but for testing we leave it on partially
        }

        // 1. Anti-Right Click
        document.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            return false;
        });

        // 2. Anti-Shortcuts (F12, Ctrl+Shift+I, etc.)
        document.addEventListener('keydown', (e) => {
            // F12
            if (e.key === 'F12') {
                e.preventDefault();
                return false;
            }
            // Ctrl+Shift+I / J / C
            if (e.ctrlKey && e.shiftKey && (e.key === 'I' || e.key === 'J' || e.key === 'C')) {
                e.preventDefault();
                return false;
            }
            // Ctrl+U (View Source)
            if (e.ctrlKey && e.key === 'u') {
                e.preventDefault();
                return false;
            }
        });

        // 3. Debugger Trap (Disabled for stability)
        // this.startDebuggerTrap();
    }

    private startDebuggerTrap() {
        // Only run if not in development to avoid annoying the dev
        if (import.meta.env.DEV) return;

        setInterval(() => {
            // Tries to trigger the debugger. If DevTools is open, this will hang execution.
            (function () {
                debugger;
            })();
        }, 1000);
    }
}

export const security = SecurityManager.getInstance();
