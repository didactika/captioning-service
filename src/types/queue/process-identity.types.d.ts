import type { ProcessType } from "@prisma/client";
import type { ProcessDetailsByType } from "./process-details.types";

/**
 * The values that, together with the process type, say which piece of work a
 * payload is about.
 *
 * Only what identifies the work belongs here: fields describing an attempt, such
 * as `readAt` or `requestedAt`, would make the same work look like new work.
 */
export type ProcessIdentity = readonly (string | number)[];

/** Reads the identity out of the payload of one kind of work. */
export type ProcessIdentityReader<T extends ProcessType> =
    (details: ProcessDetailsByType[T]) => ProcessIdentity;

/**
 * One reader per kind of work.
 *
 * A map rather than a list of field names, so that adding a process type does
 * not compile until it has said what makes two of them the same.
 */
export type ProcessIdentityReaders = {
    [T in ProcessType]: ProcessIdentityReader<T>;
};

/**
 * What the queue asks when it has to decide whether two payloads are the same
 * work.
 *
 * The queue depends on this and on nothing else about the payloads, which is
 * what keeps it free of the process types of any one service.
 */
export interface ProcessIdentityResolver {
    /**
     * The identity of one piece of work.
     *
     * @param type - Kind of work.
     * @param details - Its payload.
     * @returns The identifying values, empty when every request is separate work.
     */
    identityOf<T extends ProcessType>(type: T, details: ProcessDetailsByType[T]): ProcessIdentity;
}
