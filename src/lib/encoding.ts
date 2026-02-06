/**
 * Fix UTF-8 encoding issues and replace brand names
 */

/**
 * Replace competitor brand names with Netfly
 */
export function replaceBrands(text: string | undefined | null): string {
    if (!text) return '';

    return text
        .replace(/\bFS\b/gi, 'Netfly')
        .replace(/\bFrench[\s-]?Stream\b/gi, 'Netfly')
        .replace(/\bfrench[\s-]?stream\.(?:guru|one|re|com|net|org)/gi, 'netfly.app')
        .replace(/\bfrenchstream\b/gi, 'Netfly');
}

/**
 * Fix UTF-8 encoding issues from API responses
 */
export function fixEncoding(text: string | undefined | null): string {
    if (!text) return '';

    try {
        let fixed = replaceBrands(text);

        // Simple character replacements
        fixed = fixed
            .replace(/Ã©/g, 'é')
            .replace(/Ã¨/g, 'è')
            .replace(/Ãª/g, 'ê')
            .replace(/Ã /g, 'à')
            .replace(/Ã¢/g, 'â')
            .replace(/Ã´/g, 'ô')
            .replace(/Ã®/g, 'î')
            .replace(/Ã¯/g, 'ï')
            .replace(/Ã¹/g, 'ù')
            .replace(/Ã»/g, 'û')
            .replace(/Ã§/g, 'ç')
            .replace(/Ã‰/g, 'É')
            .replace(/Ãˆ/g, 'È')
            .replace(/ÃŠ/g, 'Ê')
            .replace(/Ã€/g, 'À')
            .replace(/Ã‚/g, 'Â')
            .replace(/Ã"/g, 'Ô')
            .replace(/ÃŽ/g, 'Î')
            .replace(/Ã‡/g, 'Ç')
            .replace(/Ã¼/g, 'ü')
            .replace(/Ã«/g, 'ë');

        return fixed;
    } catch (error) {
        return replaceBrands(text);
    }
}

/**
 * Keys to exclude from encoding fix (URLs, IDs, etc.)
 */
const EXCLUDED_KEYS = new Set([
    'url',
    'image',
    'cover',
    'poster',
    'backdrop',
    'trailer',
    'id',
    'imdb_id',
    'slug',
    'link',
    'src',
    'href'
]);

/**
 * Recursively fix encoding in an object, skipping excluded keys
 */
export function fixObjectEncoding<T>(obj: T): T {
    if (typeof obj === 'string') {
        return fixEncoding(obj) as T;
    }

    if (Array.isArray(obj)) {
        return obj.map(item => fixObjectEncoding(item)) as T;
    }

    if (obj && typeof obj === 'object') {
        const fixed: any = {};
        for (const [key, value] of Object.entries(obj)) {
            // Skip excluded keys to verify URLs are not broken
            if (EXCLUDED_KEYS.has(key)) {
                fixed[key] = value;
            } else {
                fixed[key] = fixObjectEncoding(value);
            }
        }
        return fixed as T;
    }

    return obj;
}
