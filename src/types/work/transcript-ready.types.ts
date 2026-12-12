import type { SegmentBody } from "../events/event.types";

/** A part of a result as {@link InboundService} keeps it. */
export interface KeptPart {
    readonly language: string | null;
    readonly sha256: string;
    readonly model: string | null;
    readonly segments: SegmentBody[];
}
