/** One step of the history of a captioning. */
export interface HistoryEntry {
    readonly status: string;
    readonly at: string;
    readonly reason?: string;
}
