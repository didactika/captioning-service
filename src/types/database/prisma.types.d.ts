/** What Prisma hands a `warn`/`error` log listener. */
export interface PrismaLogEvent {
    timestamp: Date;
    message: string;
    target: string;
}
