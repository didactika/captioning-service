import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { PublishTransitionRequest } from "@resilientmq/core";
import { PrismaService } from "../../database/prisma.service";

/** The status the connector gives a row while one publisher holds its lease. */
const CLAIMED = "PUBLISHING";

/** The status of an order given up because no queue took its routing key; read by the sweeper of the worker. */
export const UNDELIVERED_STATUS = "UNDELIVERED";

/**
 * The orders the publisher gives up: how many times one was tried, and the
 * mark that takes it out of the outbox for good. The mark is written only by
 * the publisher that holds the lease of the row, as the connector writes its
 * own transitions, so that two replicas never settle one order twice.
 */
@Injectable()
export class UndeliveredOrders {
    private readonly namespace: string;

    public constructor(
        config: ConfigService,
        private readonly prisma: PrismaService,
    ) {
        this.namespace = config.getOrThrow<string>("EVENT_NAMESPACE");
    }

    /**
     * How many times the outbox tried a message.
     *
     * @param messageId - The message.
     * @returns The attempts, counted by the connector at each claim.
     */
    public async attemptsOf(messageId: string): Promise<number> {
        const row = await this.prisma.resilientMqOutboxEvent.findFirst({ where: { namespace: this.namespace, messageId }, select: { attempt: true } });

        return row?.attempt ?? 0;
    }

    /**
     * Gives up an order.
     *
     * @param request - The transition the publisher was about to write.
     * @returns Whether the publisher still held the row.
     */
    public async giveUp(request: PublishTransitionRequest): Promise<boolean> {
        const { count } = await this.prisma.resilientMqOutboxEvent.updateMany({
            where: { namespace: this.namespace, messageId: request.event.messageId, status: CLAIMED, serviceId: request.serviceId, instanceId: request.instanceId, fencingToken: String(request.fencingToken) },
            data: {
                status: UNDELIVERED_STATUS,
                serviceId: null,
                instanceId: null,
                fencingToken: null,
                leaseExpiresAt: null,
                nextAttemptAt: null,
                errorName: "UndeliveredOrder",
                errorMessage: request.error?.message ?? "No queue is bound to the routing key of the order.",
                updatedAt: new Date(request.now),
            },
        });

        return count === 1;
    }
}
