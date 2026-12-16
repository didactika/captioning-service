/** A service key made for a test. */
export interface TestKey {
    readonly id: string;
    readonly token: string;
    readonly header: { authorization: string };
}

/** A key to declare in the keys file. */
export interface KeySpec {
    readonly id: string;
    readonly scopes?: readonly string[];
    readonly expiresAt?: string;
}
