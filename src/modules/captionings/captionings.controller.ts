import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from "@nestjs/common";
import { CaptioningSource } from "@prisma/client";
import { CurrentIdentity, RequireScope } from "../auth/auth.decorators";
import { AuditService } from "../audit/audit.service";
import { CaptioningBodySchema, CaptioningListQuerySchema } from "./captioning.schemas";
import { CaptioningsService, type Requester } from "./captionings.service";
import type { CaptioningView } from "./captioning.views";
import type { Identity } from "../../types/auth/identity.types";

interface ReplyLike {
    status(code: number): ReplyLike;
    header(name: string, value: string): ReplyLike;
    send(body: unknown): void;
}

/** `/v1/captionings`: the same requests as the orders, and their status, tracks and history. */
@Controller("v1/captionings")
export class CaptioningsController {
    public constructor(
        private readonly captionings: CaptioningsService,
        private readonly audit: AuditService,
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
     * Lists captionings, newest first, by status, by `reference` or by file.
     *
     * @param identity - Who asks.
     * @param query - Filters and page.
     * @returns One page.
     */
    @Get()
    @RequireScope("captionings:read")
    public async list(@CurrentIdentity() identity: Identity, @Query() query: unknown): Promise<{ items: CaptioningView[]; next_cursor: string | null }> {
        return await this.captionings.list(CaptioningsController.requester(identity), CaptioningListQuerySchema.parse(query));
    }

    /**
     * Reads a captioning: status, tracks, the requests sent to the other services and its history.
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

    private static requester(identity: Identity): Requester {
        return { subject: identity.subject, source: CaptioningSource.api, seesAll: identity.scopes.has("captionings:read_all") };
    }
}
