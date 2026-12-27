/**
 * Pre-generated Bangla audio (public/audio/bn/), one MP3 per paragraph/step
 * so playback + transcript highlighting stay in sync on any device — no
 * device Bangla TTS voice needed. Generated at dev time with the free
 * edge-tts bn-BD-NabanitaNeural voice; nothing is sent anywhere at runtime.
 * Files are stored base64-encoded (.mp3.b64) because the repo push route
 * used here is text-only; resolveBnAudioSrc decodes to a blob URL once
 * and caches it. Regenerate with scripts/generate-bn-audio.py.
 */
const pad = (idx: number) => String(idx).padStart(2, '0');

export function bnMeditationAudioSrc(meditationId: string, paragraphIdx: number): string {
  return `/audio/bn/meditations/${meditationId}/${pad(paragraphIdx)}.mp3.b64`;
}

export function bnTechniqueAudioSrc(techniqueId: string, stepIdx: number): string {
  return `/audio/bn/techniques/${techniqueId}/${pad(stepIdx)}.mp3.b64`;
}

/** Learning chapter paragraph: paragraphIndex -1 = section title (00). */
export function bnLearningAudioSrc(docId: string, sectionId: string, paragraphIndex: number): string {
  const slug = docId.replace(/[^a-z0-9]+/gi, '-');
  return `/audio/bn/learning/${slug}/${sectionId}/${pad(paragraphIndex + 1)}.mp3.b64`;
}

const resolvedCache = new Map<string, Promise<string>>();

/** Fetch a .mp3.b64 file and decode it to a playable blob URL (cached). */
export function resolveBnAudioSrc(b64Path: string): Promise<string> {
  let cached = resolvedCache.get(b64Path);
  if (!cached) {
    cached = fetch(b64Path)
      .then((res) => {
        if (!res.ok) throw new Error(`audio ${res.status}`);
        return res.text();
      })
      .then((text) => {
        const binary = atob(text.replace(/\s+/g, ''));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
      });
    resolvedCache.set(b64Path, cached);
    cached.catch(() => resolvedCache.delete(b64Path));
  }
  return cached;
}
