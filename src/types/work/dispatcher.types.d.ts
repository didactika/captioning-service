import type { ServiceEvent } from "../events/event.types";

/** The order `transcribe_media` or `translate_content`, without its namespace. */
export type Order = Extract<ServiceEvent, { name: "transcribe_media" | "translate_content" }>;
