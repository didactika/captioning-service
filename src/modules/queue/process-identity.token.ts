/**
 * The resolver the queue asks what identifies a piece of work.
 *
 * A token rather than a class, because the queue is meant to be copied into
 * another service as it is: what changes between services is the implementation
 * behind this token, never the queue itself.
 */
export const PROCESS_IDENTITY_RESOLVER = Symbol("PROCESS_IDENTITY_RESOLVER");
