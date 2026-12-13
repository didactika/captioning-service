import { ConfigService } from "@nestjs/config";
import { IgnoredEventError, type EventMessage } from "@resilientmq/core";
import { describe, expect, it } from "vitest";
import CanonicalJson from "../../src/modules/events/security/canonical-json";
import { FieldSealer } from "../../src/modules/events/security/field-sealer";
import { MessageGuard } from "../../src/modules/events/security/message-guard";
import { MessageKeys } from "../../src/modules/events/security/message-keys";
import { MessageSigner } from "../../src/modules/events/security/message-signer";
import EnvironmentValidator from "../../src/config/environment.validator";
import { encryptionKeyFiles, signingKeyFiles } from "../support/message-keys";

const TYPE = "transcription.transcribe_media";

function message(payload: Record<string, unknown>, headers: object = {}): EventMessage {
    return { messageId: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", type: TYPE, payload, properties: { headers: { ...headers } } };
}

function keysOf(values: Record<string, unknown>): MessageKeys {
    return new MessageKeys(new ConfigService(values));
}

describe("the security of the messages", () => {
    const signing = signingKeyFiles();
    const sender = keysOf({ EVENT_SIGNING_KEY_FILE: signing.privateKey });
    const signer = new MessageSigner(sender);
    const body = { uuid: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", request: { reference: "example-100001" }, media: { url: "https://media.example.org/grants/abc" } };

    it("writes the same canonical text whatever the order of the keys", () => {
        expect(CanonicalJson.stringify({ b: 1, a: [{ d: null, c: "x" }] })).toBe(CanonicalJson.stringify({ a: [{ c: "x", d: null }], b: 1 }));
    });

    it("signs nothing without a key, and every message with one", () => {
        expect(new MessageSigner(keysOf({})).headersFor({ type: TYPE, messageId: "x", payload: body })).toEqual({});
        expect(Object.keys(signer.headersFor({ type: TYPE, messageId: "x", payload: body }))).toEqual(["x-signature-key", "x-signature"]);
    });

    it("lets through a signed message whose keys were reordered, and tells who signed it", () => {
        const headers = signer.headersFor({ type: TYPE, messageId: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", payload: body });
        const guard = new MessageGuard(new ConfigService({ EVENT_SIGNATURE_CHECK: "require" }), keysOf({ EVENT_TRUSTED_KEYS_FILE: signing.trusted }));
        const reordered = message({ media: { url: body.media.url }, request: body.request, uuid: body.uuid }, headers);

        expect(() => guard.check(reordered)).not.toThrow();
        expect(guard.signerOf(reordered)?.name).toBe("example-signer");
    });

    it("rejects an altered, unsigned or foreign message when signatures are required, and only the first two when verified", () => {
        const headers = signer.headersFor({ type: TYPE, messageId: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", payload: body });
        const trusted = keysOf({ EVENT_TRUSTED_KEYS_FILE: signing.trusted });
        const require = new MessageGuard(new ConfigService({ EVENT_SIGNATURE_CHECK: "require" }), trusted);
        const verify = new MessageGuard(new ConfigService({ EVENT_SIGNATURE_CHECK: "verify" }), trusted);
        const off = new MessageGuard(new ConfigService({}), trusted);
        const foreign = new MessageSigner(keysOf({ EVENT_SIGNING_KEY_FILE: signingKeyFiles().privateKey })).headersFor({ type: TYPE, messageId: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", payload: body });
        const altered = () => message({ ...body, media: { url: "https://attacker.example.net/x" } }, headers);

        expect(() => require.check(altered())).toThrow(IgnoredEventError);
        expect(() => require.check(message(body))).toThrow(/not signed/);
        expect(() => require.check(message(body, foreign))).toThrow(/unknown key/);
        expect(() => verify.check(altered())).toThrow(/does not hold/);
        expect(() => verify.check(message(body))).not.toThrow();
        expect(() => off.check(altered())).not.toThrow();
    });

    it("keeps a key to the types it may sign", () => {
        const limited = signingKeyFiles(["captioning.*"]);
        const headers = new MessageSigner(keysOf({ EVENT_SIGNING_KEY_FILE: limited.privateKey })).headersFor({ type: TYPE, messageId: "6b0f6c3e-2d1a-4f0e-9a51-1f2e3d4c5b6a", payload: body });
        const guard = new MessageGuard(new ConfigService({ EVENT_SIGNATURE_CHECK: "require" }), keysOf({ EVENT_TRUSTED_KEYS_FILE: limited.trusted }));

        expect(() => guard.check(message(body, headers))).toThrow(/may not sign transcription.transcribe_media/);
    });

    it("seals a field for its receiver only, opens it in place, and refuses it moved to another field", () => {
        const receiver = encryptionKeyFiles("transcription");
        const sealer = new FieldSealer(keysOf({ EVENT_RECIPIENT_KEYS_FILE: receiver.recipients }));
        const sealed = sealer.seal(body.media.url, "transcription", TYPE, "media.url");
        const guard = new MessageGuard(new ConfigService({ EVENT_ENCRYPTION_CHECK: "require" }), keysOf({ EVENT_ENCRYPTION_KEY_FILE: receiver.privateKey }));
        const event = message({ ...body, media: { url: sealed } });

        expect(sealed).toMatch(/^sealed:v1:[0-9a-f]{32}:/);
        expect(sealed).not.toContain("media.example.org");
        expect(sealer.seal("x", "translation", TYPE, "media.url")).toBe("x");
        guard.check(event, { [TYPE]: ["media.url"] });
        expect(event.payload).toMatchObject({ media: { url: body.media.url } });
        expect(() => guard.check(message({ ...body, note: sealed }), {})).toThrow(/could not be opened/);
        expect(() => new MessageGuard(new ConfigService({}), keysOf({})).check(message({ ...body, media: { url: sealed } }))).toThrow(/does not hold/);
    });

    it("rejects an expected field in clear only when encryption is required", () => {
        const receiver = encryptionKeyFiles("transcription");
        const required = new MessageGuard(new ConfigService({ EVENT_ENCRYPTION_CHECK: "require" }), keysOf({ EVENT_ENCRYPTION_KEY_FILE: receiver.privateKey }));
        const optional = new MessageGuard(new ConfigService({}), keysOf({ EVENT_ENCRYPTION_KEY_FILE: receiver.privateKey }));

        expect(() => required.check(message(body), { [TYPE]: ["media.url"] })).toThrow(/came in clear: media.url/);
        expect(() => optional.check(message(body), { [TYPE]: ["media.url"] })).not.toThrow();
    });

    it("refuses at start a check without its keys and a key file that is not a key", () => {
        const base = { DATABASE_URL: "postgresql://u:p@db.example.org:5432/service", PUBLIC_BASE_URL: "https://service.example.org", AUTH_KEYS_FILE: "/run/secrets/keys.json" };

        expect(() => EnvironmentValidator.validate("api", { ...base, EVENT_SIGNATURE_CHECK: "require" })).toThrow(/EVENT_TRUSTED_KEYS_FILE/);
        expect(() => keysOf({ EVENT_SIGNING_KEY_FILE: signing.trusted })).toThrow(/EVENT_SIGNING_KEY_FILE/);
        expect(() => keysOf({ EVENT_ENCRYPTION_KEY_FILE: signing.privateKey })).toThrow(/x25519/);
    });
});
