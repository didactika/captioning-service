/** An answer of another service. */
export interface HttpAnswer<T> {
    readonly status: number;
    readonly body: T;
    readonly headers: Headers;
}

/** How to reach another service. */
export interface ServiceEndpoint {
    /** The name used in the logs and in `webservice_log`. */
    readonly name: string;
    readonly baseUrl: string;
    readonly key: string;
    readonly timeoutMs: number;
}
