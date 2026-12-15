import type { RenditionCandidate } from "../../types/clients/file-manager.types";

/**
 * Which rendition a captioning reads: the lightest one that has audio.
 *
 * Audio-only renditions come first, then the renditions derived from the
 * original, then the original itself, which is the heaviest a provider keeps.
 * Within each group a known size goes first, the smallest first; a rendition
 * whose size the provider does not tell (Bunny's MP4 fallbacks) goes by the
 * height in its key (`play_240p` before `play_360p`). Without the groups the
 * original, the only rendition with a size, won over every lighter one. The
 * file manager applies the same rule to an order for `audio`.
 */
export default class RenditionChoice {
    /**
     * The lightest rendition with audio.
     *
     * @param renditions - The renditions of the file.
     * @returns The rendition, or nothing when none has audio.
     */
    public static lightestWithAudio<T extends RenditionCandidate>(renditions: readonly T[]): T | undefined {
        return renditions.filter((one) => one.has_audio).sort((one, other) => RenditionChoice.compare(one, other))[0];
    }

    /**
     * Orders two renditions, the lighter first.
     *
     * @param one - A rendition.
     * @param other - Another.
     * @returns Negative when `one` is lighter.
     */
    private static compare(one: RenditionCandidate, other: RenditionCandidate): number {
        const group = RenditionChoice.group(one) - RenditionChoice.group(other);

        if (group !== 0) return group;

        const oneSize = one.size_bytes ?? null;
        const otherSize = other.size_bytes ?? null;

        if (oneSize !== null && otherSize !== null) return oneSize - otherSize;
        if (oneSize !== null) return -1;
        if (otherSize !== null) return 1;

        return RenditionChoice.height(one.key) - RenditionChoice.height(other.key);
    }

    private static group(rendition: RenditionCandidate): number {
        if (rendition.kind === "audio") return 0;

        return rendition.kind === "original" ? 2 : 1;
    }

    private static height(key: string): number {
        const match = /(\d+)p\b/.exec(key);

        return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
    }
}
