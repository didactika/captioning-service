import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../database/prisma.service";
import SegmentFingerprint from "../tracks/segment-fingerprint";
import type { JoinedResult, KeptPart } from "../../types/work/transcript-ready.types";

/** How many parts are read from the database at once. */
const PAGE = 16;

/**
 * Joins the parts of a result kept by the ledger, in the order of their
 * index, a page at a time, and checks the fingerprint the other service gave
 * as they are read: a long transcription is never loaded in one query.
 */
@Injectable()
export class ResultParts {
    public constructor(private readonly prisma: PrismaService) {}

    /**
     * The segments of a result, joined.
     *
     * @param captioningUuid - The captioning.
     * @param origin - `transcription`, or `translation:<language>`.
     * @returns The segments and the first part, or `null` when a part is missing or the fingerprint does not match.
     */
    public async join(captioningUuid: string, origin: string): Promise<JoinedResult | null> {
        const stream = SegmentFingerprint.stream();
        const segments: JoinedResult["segments"] = [];
        let first: KeptPart | null = null;
        let expected = 0;
        let index = 0;

        for (;;) {
            const page = await this.prisma.resultPart.findMany({
                where: { captioningUuid, origin, index: { gte: index } },
                orderBy: { index: "asc" },
                take: PAGE,
                select: { index: true, count: true, payload: true },
            });

            for (const part of page) {
                if (part.index !== index) return null;

                const kept = part.payload as unknown as KeptPart;

                if (!first) {
                    first = kept;
                    expected = part.count;
                }

                stream.add(kept.segments);
                segments.push(...kept.segments);
                index += 1;
            }

            if (page.length < PAGE || index >= expected) break;
        }

        if (!first || index < expected) return null;

        return stream.digest() === first.sha256 ? { segments, first } : null;
    }
}
