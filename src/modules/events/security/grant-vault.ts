import { Injectable } from "@nestjs/common";
import { createPublicKey } from "node:crypto";
import EventCrypto from "./event-crypto";
import { MessageKeys } from "./message-keys";
import type { CaptioningJobDetails } from "../../../types/queue/process-details.types";
import type { ProcessOutcome } from "../../../types/queue/process-queue.types";
import type { GrantJobDetails, KeptGrant } from "../../../types/work/remote-cleanup.types";

/** What the address of a grant is sealed with, so that it opens only as one. */
const CONTEXT = "captioning.process_queue\ngrant.url";

/**
 * Keeps the address of a read grant out of the database in clear. A job that
 * carries a grant keeps its address sealed for this service, with the public
 * half of its `EVENT_ENCRYPTION_KEY_FILE`, only while the job may still run,
 * and keeps the uuid of the grant for good, which is what revokes it. Without
 * that key the address is kept as it arrived, and still removed once the job is done.
 */
@Injectable()
export class GrantVault {
    public constructor(private readonly keys: MessageKeys) {}

    /**
     * The grant as a job keeps it.
     *
     * @param grant - The grant, with its address in clear.
     * @param grant.uuid - The grant, when the file manager told it.
     * @param grant.url - Its address.
     * @param grant.rendition - The rendition it reads.
     * @returns The grant, its address sealed when possible.
     */
    public keep(grant: { uuid?: string; url: string; rendition: string }): { url: string; rendition: string; uuid?: string } {
        const [first] = this.keys.opening.values();
        const url = first ? EventCrypto.seal(grant.url, createPublicKey(first), CONTEXT) : grant.url;

        return { url, rendition: grant.rendition, ...(grant.uuid ? { uuid: grant.uuid } : {}) };
    }

    /**
     * The address of a grant a job keeps.
     *
     * @param grant - The grant, as kept.
     * @returns Its address in clear, or `null` when it is no longer kept.
     */
    public open(grant: KeptGrant): string | null {
        if (!grant.url) return null;

        return EventCrypto.isSealed(grant.url) ? EventCrypto.open(grant.url, this.keys.opening, CONTEXT) : grant.url;
    }

    /**
     * The outcome of a job with the address of its grant removed, unless the
     * job will run again and needs it.
     *
     * @param details - The details of the job.
     * @param outcome - How it went.
     * @returns The outcome, its details without the address when the job is done.
     */
    public static settled(details: CaptioningJobDetails, outcome: ProcessOutcome): ProcessOutcome {
        if (outcome.result === "retry" || outcome.result === "notYet") return outcome;

        const current = (outcome.newDetails ?? details) as unknown as GrantJobDetails;

        if (!current.grant?.url) return outcome;

        const { url: _url, ...reference } = current.grant;

        return { ...outcome, newDetails: { ...current, grant: reference } as unknown as CaptioningJobDetails };
    }

    /**
     * The details of a job with the address of its grant removed.
     *
     * @param details - The details.
     * @returns The details without the address.
     */
    public static scrubbed<T>(details: T): T {
        const current = details as unknown as GrantJobDetails;

        if (!current?.grant?.url) return details;

        const { url: _url, ...reference } = current.grant;

        return { ...current, grant: reference } as unknown as T;
    }
}
