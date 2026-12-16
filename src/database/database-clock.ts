import { activeClient } from "./transaction-context";

/**
 * "Now" by the clock of the database, which is the one clock every replica
 * shares: the hosts drift apart, the database does not drift from itself.
 * Inside a transaction it is the instant the transaction started, the same
 * `now()` the statements of that transaction write, so that one change gets
 * one instant wherever it is written.
 */
export default class DatabaseClock {
    /**
     * The instant now, by the clock of the database. Raw SQL because Prisma
     * has no way to read the clock of the database.
     *
     * @returns The instant.
     */
    public static async now(): Promise<Date> {
        const [row] = await activeClient().$queryRaw<{ now: Date }[]>`SELECT now() AS "now"`;

        if (!row) throw new Error("The database did not tell its clock");

        return row.now;
    }

    /**
     * An instant some time after now, by the clock of the database.
     *
     * @param ms - How long after now, in milliseconds.
     * @returns The instant.
     */
    public static async after(ms: number): Promise<Date> {
        return new Date((await DatabaseClock.now()).getTime() + ms);
    }
}
