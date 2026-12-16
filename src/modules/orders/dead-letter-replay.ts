import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { connect, type GetMessage } from "amqplib";
import { PrismaService } from "../../database/prisma.service";
import type { ReplayOptions, ReplayReport } from "../../types/orders/dead-letter.types";

/** The headers that count the deliveries and failures of a message; a replayed message starts without them. */
const COUNTING_HEADERS = /^(x-death|x-delivery-count|x-acquired-count|x-first-death-.*|x-last-death-.*|x-resilientmq-.*)$/;

/**
 * Sends the messages of the dead-letter queue of the subscriber
 * (`ORDER_DEAD_LETTER_QUEUE`) back to its queue (`ORDER_QUEUE`), so that an
 * order or an event that failed `ORDER_MAX_ATTEMPTS` times, for example while
 * the database was down, is applied after all. Each message goes back as it
 * was, its signature intact, without the headers that counted its failures,
 * straight to the queue of the subscriber and not to the exchange, so that no
 * other service receives it again. Its line in the inbox, left as failed, is
 * reopened, so that it is not taken for a duplicate.
 *
 * A message is removed from the dead-letter queue only once the broker
 * confirmed it back in the queue. Messages of another type than the one
 * asked for are left where they were.
 */
@Injectable()
export class DeadLetterReplay {
    private readonly logger = new Logger(DeadLetterReplay.name);

    public constructor(
        private readonly config: ConfigService,
        private readonly prisma: PrismaService,
    ) {}

    /**
     * Replays messages.
     *
     * @param options - How many, and of which type.
     * @returns What was replayed and what was left.
     */
    public async replay(options: ReplayOptions): Promise<ReplayReport> {
        const queue = this.config.getOrThrow<string>("ORDER_QUEUE");
        const dead = this.config.get<string>("ORDER_DEAD_LETTER_QUEUE") ?? `${queue}.dead`;
        const namespace = this.config.getOrThrow<string>("EVENT_NAMESPACE");
        const connection = await connect(this.config.getOrThrow<string>("RABBITMQ_URL"));
        const channel = await connection.createConfirmChannel();
        const left: GetMessage[] = [];
        const report: ReplayReport = { replayed: 0, left: 0 };

        try {
            await channel.checkQueue(dead);

            while (report.replayed < options.limit) {
                const message = await channel.get(dead, { noAck: false });

                if (!message) break;

                const type = typeof message.properties.type === "string" ? message.properties.type : undefined;

                if (options.type && type !== options.type) {
                    left.push(message);

                    continue;
                }

                const messageId = typeof message.properties.messageId === "string" ? message.properties.messageId : undefined;

                if (messageId) await this.prisma.resilientMqInboxEvent.updateMany({ where: { namespace, messageId, status: "ERROR" }, data: { status: "RETRY", attempt: 0 } });

                const headers = Object.fromEntries(Object.entries((message.properties.headers ?? {}) as Record<string, unknown>).filter(([name]) => !COUNTING_HEADERS.test(name)));

                channel.sendToQueue(queue, message.content, { ...message.properties, headers, persistent: true });
                await channel.waitForConfirms();
                channel.ack(message);
                report.replayed += 1;
            }
        } finally {
            for (const message of left) channel.nack(message, false, true);

            report.left = left.length;
            await channel.close();
            await connection.close();
        }

        this.logger.log(`Replayed ${report.replayed} messages from ${dead} to ${queue}; left ${report.left} of other types`);

        return report;
    }
}
