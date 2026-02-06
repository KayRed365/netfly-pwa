// Telegram Stickers API Integration
// We call a Supabase backend function to bypass browser CORS limitations.

const FUNCTION_BASE_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/telegram-stickers`;

// Sticker types
export interface TelegramSticker {
  index: number;
  url: string;
  extension: 'tgs' | 'webp' | 'webm';
  type: 'animated' | 'static' | 'video';
  is_animated: boolean;
  is_video: boolean;
}

export interface StickerPack {
  name: string;
  title?: string;
  sticker_type: string;
  sticker_count: number;
  has_animated: boolean;
  has_video: boolean;
  files: TelegramSticker[];
  preview_url?: string;
}

export interface PackInfo {
  name: string;
  title: string;
  sticker_count: number;
  has_animated: boolean;
  has_video: boolean;
  preview_url?: string;
}

export interface CloudinaryFile {
  format: string;
  public_id: string;
  size: number;
  url: string;
}

export interface CloudinaryListResponse {
  files: CloudinaryFile[];
  showing?: number;
  total?: number;
  total_files?: number;
}

export interface PacksEndpointResponse {
  count?: number;
  packs: PackInfo[];
}

export interface DownloadPackResponse {
  message: string;
  pack: StickerPack;
  status: string;
}

// Cache for loaded packs
const packCache = new Map<string, StickerPack>();
const packsListCache: PackInfo[] = [];
let packsListLoaded = false;

/**
 * Parse pack info from Cloudinary file list
 */
function parsePacksFromCloudinary(files: CloudinaryFile[]): PackInfo[] {
  const packsMap = new Map<
    string,
    {
      name: string;
      count: number;
      hasAnimated: boolean;
      hasVideo: boolean;
      previewUrl: string;
    }
  >();

  for (const file of files) {
    // Extract pack name from public_id: "telegram_stickers/PackName/001.webm"
    const match = file.public_id.match(/telegram_stickers\/([^\/]+)\//);
    if (!match) continue;

    const packName = match[1];
    const extension = file.url.split('.').pop()?.toLowerCase() || '';

    if (!packsMap.has(packName)) {
      packsMap.set(packName, {
        name: packName,
        count: 0,
        hasAnimated: false,
        hasVideo: false,
        previewUrl: file.url,
      });
    }

    const pack = packsMap.get(packName)!;
    pack.count++;

    if (extension === 'tgs') {
      pack.hasAnimated = true;
    } else if (extension === 'webm') {
      pack.hasVideo = true;
    }
  }

  return Array.from(packsMap.values()).map((p) => ({
    name: p.name,
    title: p.name,
    sticker_count: p.count,
    has_animated: p.hasAnimated,
    has_video: p.hasVideo,
    preview_url: p.previewUrl,
  }));
}

/**
 * Generate preview URL for a sticker pack (first sticker image)
 */
function generatePackPreviewUrl(packName: string, hasAnimated = false): string {
  // Don't generate URLs that don't exist - return empty string instead
  // Preview URL will be fetched from actual pack files when downloaded
  return '';
}

/**
 * Fetch available sticker packs
 */
export async function fetchStickerPacks(): Promise<PackInfo[]> {
  // Return cached list if available
  if (packsListLoaded && packsListCache.length > 0) {
    return packsListCache;
  }

  try {
    const response = await fetch(`${FUNCTION_BASE_URL}/packs`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Failed to fetch packs: ${response.status}`);

    const data = (await response.json()) as unknown as Partial<PacksEndpointResponse & CloudinaryListResponse>;

    // New upstream format: { packs: PackInfo[] }
    let packs: PackInfo[] = [];
    if (Array.isArray((data as PacksEndpointResponse).packs)) {
      // Add preview_url if missing (but don't generate fake ones)
      packs = (data as PacksEndpointResponse).packs.map(p => ({
        ...p,
        has_animated: p.has_animated ?? false,
        has_video: p.has_video ?? false,
        preview_url: p.preview_url || undefined,
      }));
    } else if (Array.isArray((data as CloudinaryListResponse).files)) {
      // Legacy format (Cloudinary listing)
      packs = parsePacksFromCloudinary((data as CloudinaryListResponse).files);
    }

    // Cache the list
    packsListCache.length = 0;
    packsListCache.push(...packs);
    packsListLoaded = true;

    return packs;
  } catch (error) {
    console.error('Error fetching sticker packs:', error);
    return [];
  }
}

/**
 * Fetch/download a specific sticker pack by name
 */
export async function fetchStickerPack(packName: string): Promise<StickerPack | null> {
  // Check cache first
  if (packCache.has(packName)) {
    return packCache.get(packName)!;
  }

  try {
    const response = await fetch(`${FUNCTION_BASE_URL}/download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ pack: packName }),
    });

    if (!response.ok) throw new Error(`Failed to fetch pack: ${response.status}`);

    const data: DownloadPackResponse = await response.json();

    if (data.pack) {
      // Enhance pack with preview_url from first sticker if not present
      if (!data.pack.preview_url && data.pack.files && data.pack.files.length > 0) {
        data.pack.preview_url = data.pack.files[0].url;
      }
      
      // Cache the pack
      packCache.set(packName, data.pack);
      return data.pack;
    }

    return null;
  } catch (error) {
    console.error(`Error fetching pack ${packName}:`, error);
    return null;
  }
}

/**
 * Search for sticker packs
 */
export async function searchStickerPacks(query: string): Promise<PackInfo[]> {
  const allPacks = await fetchStickerPacks();
  const lowerQuery = query.toLowerCase();
  return allPacks.filter(
    (pack) => pack.name.toLowerCase().includes(lowerQuery) || pack.title?.toLowerCase().includes(lowerQuery)
  );
}

/**
 * Get cached pack or fetch if not available
 */
export function getCachedPack(packName: string): StickerPack | null {
  return packCache.get(packName) || null;
}

/**
 * Clear pack cache
 */
export function clearPackCache(): void {
  packCache.clear();
  packsListCache.length = 0;
  packsListLoaded = false;
}

/**
 * Popular packs (for sorting/prioritizing)
 */
export const POPULAR_PACKS = ['Lovelypeachy', 'Minecraft', 'LeagueOfLegends', 'Valorant', 'Fortnite'];
