/**
 * How a call to another service went wrong, which decides what the job does next:
 *
 * - `busy`: the service limits the caller, is full or asks to come back (`408`, `425`, `429`, `503`); wait.
 * - `denied`: the service does not accept the key of this one (`401`, `403`); an operator must
 *   act, so the job alerts and waits, and only the deadline of the captioning fails it.
 * - `missing`: what was asked for does not exist (`404`).
 * - `conflict`: a condition did not hold (`409`, `412`).
 * - `rejected`: the request is not acceptable (`400`, `422`).
 * - `unavailable`: the service failed or did not answer; try again.
 */
export type ServiceErrorKind = "busy" | "denied" | "missing" | "conflict" | "rejected" | "unavailable";
