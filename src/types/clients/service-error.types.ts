/**
 * How a call to another service went wrong, which decides what the job does next:
 *
 * - `busy`: the service limits the caller or is full; wait.
 * - `missing`: what was asked for does not exist (`404`).
 * - `conflict`: a condition did not hold (`409`, `412`).
 * - `rejected`: the request is not acceptable (`400`, `401`, `403`, `422`).
 * - `unavailable`: the service failed or did not answer; try again.
 */
export type ServiceErrorKind = "busy" | "missing" | "conflict" | "rejected" | "unavailable";
