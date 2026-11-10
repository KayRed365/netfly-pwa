import { supabase } from "@/integrations/supabase/client";

/**
 * Upload a chat image to Supabase Storage and return a public URL.
 * NOTE: We store ONLY the URL in the database (never base64 / binary).
 */
const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function uploadChatImage(roomId: string, file: File): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) throw new Error("Format d'image non autorisé");
  if (file.size > MAX_IMAGE_BYTES) throw new Error("Image trop lourde (5 Mo max)");
  if (!/^[0-9a-f-]{8,64}$/i.test(roomId)) throw new Error("Salon invalide");
  const ext = (file.name.split(".").pop() || "png").toLowerCase();
  const safeExt = ext.replace(/[^a-z0-9]/g, "").slice(0, 8) || "png";

  const fileName = `${crypto.randomUUID()}.${safeExt}`;
  const path = `chat_images/${roomId}/${fileName}`;

  const { error: uploadError } = await supabase.storage
    .from("watch_party")
    .upload(path, file, {
      contentType: file.type || undefined,
      upsert: false,
    });

  if (uploadError) {
    throw uploadError;
  }

  const { data } = supabase.storage.from("watch_party").getPublicUrl(path);
  if (!data?.publicUrl) {
    throw new Error("Impossible de générer l'URL publique");
  }

  return data.publicUrl;
}
