/**
 * Lets at most a number of tasks run at once; the rest wait in order.
 */
export class Semaphore {
    private running = 0;

    private readonly waiting: (() => void)[] = [];

    /**
     * @param limit - How many tasks may run at once.
     */
    public constructor(private readonly limit: number) {}

    /**
     * Runs a task when there is room.
     *
     * @param task - The task.
     * @returns What the task returns.
     */
    public async run<T>(task: () => Promise<T>): Promise<T> {
        if (this.running >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve));

        this.running++;

        try {
            return await task();
        } finally {
            this.running--;
            this.waiting.shift()?.();
        }
    }

    /**
     * Runs a task for every item, at most `limit` at once, keeping the order of
     * the results.
     *
     * @param items - The items.
     * @param limit - How many at once.
     * @param task - What to do with each item.
     * @returns The results, in the order of the items.
     */
    public static async map<T, R>(items: readonly T[], limit: number, task: (item: T, index: number) => Promise<R>): Promise<R[]> {
        const semaphore = new Semaphore(limit);

        return await Promise.all(items.map((item, index) => semaphore.run(() => task(item, index))));
    }
}
