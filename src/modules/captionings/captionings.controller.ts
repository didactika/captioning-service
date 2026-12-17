import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, Res } from "@nestjs/common";
import { CaptioningSource } from "@prisma/client";
import { HalPages } from "../../shared/http/hal-pages";
import { CurrentIdentity, RequireScope } from "../auth/auth.decorators";
import { AuditService } from "../audit/audit.service";
import { CaptioningBodySchema, CaptioningListQuerySchema, RetranscribeBodySchema } from "./captioning.schemas";
import { CaptioningsService } from "./captionings.service";
import type { CaptioningView, LanguageView, Requester } from "../../types/captionings/captionings.types";
import type { RetranscribeOptions, ReviewDecision } from "../../types/captionings/review.types";
import type { Identity } from "../../types/auth/identity.types";
import type { ReplyLike } from "../../types/http/http.types";
import type { HalPage } from "../../types/http/hal.types";
import type { RequestLike } from "../../types/http/problem.types";

/** `/v1/captionings`: the same requests as the orders, their status, languages and history, the retry of a failed language, the text of a language still kept, and the decisions of a review. */
@Controller("v1/captionings")
export class CaptioningsController {
    public constructor(
        private readonly captionings: CaptioningsService,
        private readonly audit: AuditService,
        private readonly hal: HalPages,
    ) {}

    /**
     * Asks for the captioning of a file. A repeated `request.uuid` answers 200
     * with the captioning that already exists and creates no new work.
     *
     * @param identity - Who asks.
     * @param body - The request, as in the order `caption_file`.
     * @param reply - The reply, to set 201 or 200.
     */
    @Post()
    @RequireScope("captionings:write")
    public async create(@CurrentIdentity() identity: Identity, @Body() body: unknown, @Res() reply: ReplyLike): Promise<void> {
        const requester = CaptioningsController.requester(identity);
        const submission = await this.captionings.submit(requester, CaptioningBodySchema.parse(body));

        if (submission.created) this.audit.record({ subject: identity.subject, action: "request_captioning", target: "captioning", targetUuid: submission.captioning.uuid, result: "ok" });

        reply.status(submission.created ? 201 : 200).header("content-type", "application/json").send(await this.captionings.get(requester, submission.captioning.uuid));
    }

    /**
     * Lists captionings, newest first, by status, by `reference` or its prefix, by file, by target language, or by the status of their languages.
     *
     * @param identity - Who asks.
     * @param query - Filters and page.
     * @param request - The request, whose address the links repeat.
     * @returns One page in HAL.
     */
    @Get()
    @RequireScope("captionings:read")
    public async list(@CurrentIdentity() identity: Identity, @Query() query: unknown, @Req() request: RequestLike): Promise<HalPage<CaptioningView>> {
        return this.hal.page(await this.captionings.list(CaptioningsController.requester(identity), CaptioningListQuerySchema.parse(query)), request.url ?? "/v1/captionings");
    }

    /**
     * Reads a captioning: status, languages, the requests sent to the other services and its history.
     *
     * @param identity - Who asks.
     * @param uuid - The captioning.
     * @returns The captioning.
     */
    @Get(":uuid")
    @RequireScope("captionings:read")
    public async get(@CurrentIdentity() identity: Identity, @Param("uuid", ParseUUIDPipe) uuid: string): Promise<CaptioningView> {
        return await this.captionings.get(CaptioningsController.requester(identity), uuid);
    }

    /**
     * Reads one language of a captioning: its uuid, status, history, failure and attempts.
     *
     * @param identity - Who asks.
     * @param uuid - The captioning.
     * @param language - The language.
     * @returns The language.
     */
    @Get(":uuid/languages/:language")
    @RequireScope("captionings:read")
    public async language(@CurrentIdentity() identity: Identity, @Param("uuid", ParseUUIDPipe) uuid: string, @Param("language") language: string): Promise<LanguageView> {
        return await this.captionings.language(CaptioningsController.requester(identity), uuid, language);
    }

    /**
     * Reads the text of a language, in WebVTT, while the service keeps it: a
     * reviewer reads the held text before deciding. A reviewer
     * (`captionings:review`) reads the captioning of any requester, as the
     * decisions act on them.
     *
     * @param identity - Who asks.
     * @param uuid - The captioning.
     * @param language - The language.
     * @param reply - The reply, to send `text/vtt`.
     */
    @Get(":uuid/languages/:language/content")
    @RequireScope("captionings:read", "captionings:review")
    public async content(@CurrentIdentity() identity: Identity, @Param("uuid", ParseUUIDPipe) uuid: string, @Param("language") language: string, @Res() reply: ReplyLike): Promise<void> {
        const requester = CaptioningsController.requester(identity);
        const text = await this.captionings.content({ ...requester, seesAll: requester.seesAll || identity.scopes.has("captionings:review") }, uuid, language);

        reply.status(200).header("content-type", "text/vtt; charset=utf-8").send(text);
    }

    /**
     * Asks again for a failed language of a captioning: a translation is
     * translated again from the text of the speech, the original is stored
     * again. A captioning that had ended is reopened and ends again once its
     * languages end. Only its own requester may.
     *
     * @param identity - Who asks.
     * @param uuid - The captioning.
     * @param language - The language.
     * @returns The captioning after the retry.
     */
    @Post(":uuid/languages/:language/retry")
    @HttpCode(202)
    @RequireScope("captionings:write")
    public async retry(@CurrentIdentity() identity: Identity, @Param("uuid", ParseUUIDPipe) uuid: string, @Param("language") language: string): Promise<CaptioningView> {
        const view = await this.captionings.retry(CaptioningsController.requester(identity), uuid, language);

        this.audit.record({ subject: identity.subject, action: "retry_language", target: "captioning", targetUuid: uuid, result: "ok" });

        return view;
    }

    /**
     * Cancels a captioning in progress, and the work the other services do for it.
     *
     * @param identity - Who asks.
     * @param uuid - The captioning.
     * @returns The captioning after the cancellation.
     */
    @Delete(":uuid")
    @HttpCode(202)
    @RequireScope("captionings:write")
    public async cancel(@CurrentIdentity() identity: Identity, @Param("uuid", ParseUUIDPipe) uuid: string): Promise<CaptioningView> {
        const view = await this.captionings.cancel(CaptioningsController.requester(identity), uuid);

        this.audit.record({ subject: identity.subject, action: "cancel_captioning", target: "captioning", targetUuid: uuid, result: "ok" });

        return view;
    }

    /**
     * Approves a captioning that waits for a review: its held tracks are stored
     * and it ends as any other.
     *
     * @param identity - Who decides.
     * @param uuid - The captioning.
     * @returns The captioning, publishing.
     */
    @Post(":uuid/approve")
    @HttpCode(202)
    @RequireScope("captionings:review")
    public async approve(@CurrentIdentity() identity: Identity, @Param("uuid", ParseUUIDPipe) uuid: string): Promise<CaptioningView> {
        return await this.decide(identity, uuid, "approve");
    }

    /**
     * Sends a captioning that waits for a review back to the transcription:
     * its held tracks are discarded and it starts again, with the same uuid.
     * An optional body asks for a transcript mode and a longest region
     * (`{ "transcript_mode": "clean", "region_max_seconds": 30 }`), kept for every
     * later transcription of the captioning; an option left out keeps the one it had.
     *
     * @param identity - Who decides.
     * @param uuid - The captioning.
     * @param body - The optional body.
     * @returns The captioning, waiting.
     */
    @Post(":uuid/retranscribe")
    @HttpCode(202)
    @RequireScope("captionings:review")
    public async retranscribe(@CurrentIdentity() identity: Identity, @Param("uuid", ParseUUIDPipe) uuid: string, @Body() body: unknown): Promise<CaptioningView> {
        const parsed = RetranscribeBodySchema.parse(body ?? {});

        return await this.decide(identity, uuid, "retranscribe", {
            ...(parsed.transcript_mode ? { transcriptMode: parsed.transcript_mode } : {}),
            ...(parsed.region_max_seconds !== undefined ? { regionMaxSeconds: parsed.region_max_seconds } : {}),
        });
    }

    /**
     * Rejects a captioning that waits for a review: it fails with
     * `review_rejected` and nothing is stored.
     *
     * @param identity - Who decides.
     * @param uuid - The captioning.
     * @returns The captioning, failed.
     */
    @Post(":uuid/reject")
    @HttpCode(200)
    @RequireScope("captionings:review")
    public async reject(@CurrentIdentity() identity: Identity, @Param("uuid", ParseUUIDPipe) uuid: string): Promise<CaptioningView> {
        return await this.decide(identity, uuid, "reject");
    }

    private async decide(identity: Identity, uuid: string, decision: ReviewDecision, options: RetranscribeOptions = {}): Promise<CaptioningView> {
        const view = await this.captionings.review(uuid, decision, options);

        this.audit.record({ subject: identity.subject, action: `${decision}_captioning`, target: "captioning", targetUuid: uuid, result: "ok" });

        return view;
    }

    private static requester(identity: Identity): Requester {
        return { subject: identity.subject, source: CaptioningSource.api, seesAll: identity.scopes.has("captionings:read_all") };
    }
}
