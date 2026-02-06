import { supabase } from "@/integrations/supabase/client";

/**
 * Upload a chat image to Supabase Storage and return a public URL.
 * NOTE: We store ONLY the URL in the database (never base64 / binary).
 */
export async function uploadChatImage(roomId: string, file: File): Promise<string> {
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
