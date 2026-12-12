import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ProblemError } from "../http/problem.error";

/**
 * Decides whether the service may fetch an address it was given, so that it
 * cannot be used to reach the private network it runs in.
 *
 * Only HTTPS, never a literal private, loopback, link-local or reserved address,
 * never a name that resolves to one, and only the hosts of the list when there
 * is a list.
 */
export class AddressGuard {
    /**
     * @param allowedHosts - The hosts that may be fetched; any public host when empty.
     * @param allowPrivate - Lets private addresses through; for tests and closed networks only.
     */
    public constructor(
        private readonly allowedHosts: readonly string[],
        private readonly allowPrivate: boolean,
    ) {}

    /**
     * Checks an address.
     *
     * @param address - The address.
     * @returns The parsed address.
     * @throws ProblemError when it may not be fetched.
     */
    public async check(address: string): Promise<URL> {
        let url: URL;

        try {
            url = new URL(address);
        } catch {
            throw ProblemError.unprocessable("address_invalid", "The address is not valid.");
        }

        if (url.protocol !== "https:" && !this.allowPrivate) throw ProblemError.unprocessable("address_not_https", "Only HTTPS addresses are accepted.");
        if (url.username || url.password) throw ProblemError.unprocessable("address_invalid", "Addresses with credentials are not accepted.");

        const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();

        if (this.allowedHosts.length > 0 && !this.allowedHosts.includes(host)) {
            throw ProblemError.unprocessable("address_host_not_allowed", "The host of the address is not in the allowed list.");
        }

        if (this.allowPrivate) return url;

        const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((entry) => entry.address);

        if (addresses.length === 0) throw ProblemError.unprocessable("address_unresolvable", "The host of the address does not resolve.");
        if (addresses.some((one) => AddressGuard.isPrivate(one))) {
            throw ProblemError.unprocessable("address_host_not_allowed", "The address points to a private network.");
        }

        return url;
    }

    /**
     * Whether an IP address is private, loopback, link-local, shared or reserved.
     *
     * @param address - An IPv4 or IPv6 address.
     * @returns Whether it is not a public address.
     */
    public static isPrivate(address: string): boolean {
        if (isIP(address) === 4) {
            const [a = 0, b = 0] = address.split(".").map(Number);

            return a === 0 || a === 10 || a === 127 || a >= 224
                || (a === 100 && b >= 64 && b <= 127)
                || (a === 169 && b === 254)
                || (a === 172 && b >= 16 && b <= 31)
                || (a === 192 && b === 168)
                || (a === 198 && (b === 18 || b === 19));
        }

        const lower = address.toLowerCase();

        if (lower.startsWith("::ffff:")) return AddressGuard.isPrivate(lower.slice(7));

        return lower === "::" || lower === "::1" || lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80") || lower.startsWith("ff");
    }
}
