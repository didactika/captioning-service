/**
 * Measures the whole flow of a bulk captioning: it runs the built worker,
 * publisher and subscriber of this repository against a database and a broker
 * of its own, answers every order on the bus as the file manager, the
 * transcription service and the translation service would (at once, or after
 * BENCH_LATENCY_MS), sends BENCH_CAPTIONINGS orders `caption_file` at once,
 * BENCH_MANUAL of them for files whose speech already has a caption written by
 * a person, and waits until every captioning ended.
 *
 * It prints the time to drain, the captionings and messages per second, the
 * longest time without progress, the order in which the priorities finished,
 * and the resident memory of each process. Run `npm run build` and the
 * migrations on the database first; the database is emptied, so its name
 * must contain "bench".
 *
 *   BENCH_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/captioning_bench \
 *   BENCH_RABBITMQ_URL=amqp://guest:guest@127.0.0.1:5672 \
 *   BENCH_CAPTIONINGS=2000 BENCH_MANUAL=1050 node tools/bench-flow.mjs
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connect } from "amqplib";
import pg from "pg";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const databaseUrl = process.env.BENCH_DATABASE_URL ?? "";
const brokerUrl = process.env.BENCH_RABBITMQ_URL ?? "amqp://guest:guest@127.0.0.1:5672";
const total = Number(process.env.BENCH_CAPTIONINGS ?? 2000);
const manual = Number(process.env.BENCH_MANUAL ?? 0);
const latencyMs = Number(process.env.BENCH_LATENCY_MS ?? 0);
const staggerMs = Number(process.env.BENCH_STAGGER_MS ?? 20);
const timeoutMs = Number(process.env.BENCH_TIMEOUT_SECONDS ?? 1800) * 1000;
const workers = Number(process.env.BENCH_WORKERS ?? 1);
const exchange = `events-bench-${Date.now()}`;
const targets = ["en", "fr", "pt"];

if (!/bench/.test(new URL(databaseUrl || "postgresql://x/none").pathname)) {
    console.error("BENCH_DATABASE_URL must name a database whose name contains \"bench\": the tool empties it.");
    process.exit(1);
}

const database = new pg.Client({ connectionString: databaseUrl });

await database.connect();
await database.query(`TRUNCATE "captioning"."captioning", "captioning"."captioning_tombstone", "operations"."process_queue", "operations"."service_call",
    "operations"."audit_log", "operations"."deleted_record", "mirror_file_manager"."file",
    "resilientmq"."outbox_events", "resilientmq"."inbox_events", "resilientmq"."metric_events" CASCADE`);

const environment = {
    ...process.env,
    SERVICE_ENVIRONMENT: "development",
    SERVICE_LOG_LEVEL: process.env.BENCH_LOG_LEVEL ?? "WARN",
    DATABASE_URL: databaseUrl,
    RABBITMQ_URL: brokerUrl,
    EVENT_EXCHANGE: exchange,
    ORDER_QUEUE: `captioning.inbox.${exchange}`,
    DEFAULT_TARGET_LANGUAGES: targets.join(","),
    SERVICES_TRANSPORT: "bus",
    FILE_MANAGER_TRANSPORT: "bus",
    PUBLIC_BASE_URL: "http://captioning.example.org",
};

const memory = new Map();
const affinity = process.env.BENCH_AFFINITY;
const pin = (pid) => {
    if (affinity && process.platform === "win32") execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).ProcessorAffinity = ${affinity}`]);
};

pin(process.pid);
const probe = "data:text/javascript,setInterval(()=>process.send&&process.send({rss:process.memoryUsage().rss,cpu:process.cpuUsage()}),500).unref()";
const children = [];
let stopping = false;
const start = (name, entry) => {
    const child = spawn(process.execPath, ["--import", probe, path.join(root, "dist", `${entry}.js`)], { env: environment, stdio: ["ignore", "inherit", "inherit", "ipc"] });

    memory.set(name, { peak: 0, cpu: 0 });
    console.log(`${name}: process ${child.pid}`);
    pin(child.pid);
    child.on("message", ({ rss, cpu }) => {
        const kept = memory.get(name);

        kept.cpu = (cpu.user + cpu.system) / 1e6;
        kept.peak = Math.max(kept.peak, rss);
    });
    child.on("exit", (code) => {
        if (code !== null && !stopping) {
            console.error(`${name} stopped with ${code}`);
            process.exit(1);
        }
    });
    children.push(child);
};

process.on("exit", () => { for (const child of children) child.kill(); });
process.on("uncaughtException", (error) => { console.error(error); process.exit(1); });

start("subscriber", "main.subscriber");
start("publisher", "main.publisher");

for (let index = 0; index < workers; index++) start(workers === 1 ? "worker" : `worker ${index + 1}`, "main.worker");

const connection = await connect(brokerUrl);
const channel = await connection.createConfirmChannel();
const siblings = `bench.siblings.${exchange}`;
const orders = ["file-manager.issue_read_grant", "file-manager.read_attachment", "file-manager.store_attachment", "file-manager.revoke_read_grant",
    "transcription.transcribe_media", "transcription.provide_media", "transcription.cancel_transcription", "translation.translate_content", "translation.cancel_translation"];

await channel.assertExchange(exchange, "topic", { durable: true });
await channel.assertQueue(siblings, { exclusive: true });

for (const key of orders) await channel.bindQueue(siblings, exchange, key);

const manualFiles = new Set();
const segments = [{ start_ms: 0, end_ms: 2000, text: "Hola a todos." }, { start_ms: 2000, end_ms: 4000, text: "Empezamos la clase." }];
const vtt = "WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHola a todos.\n\n00:00:02.000 --> 00:00:04.000\nEmpezamos la clase.\n";
const fingerprint = (items) => createHash("sha256").update(JSON.stringify(items.map((one) => ({ start_ms: one.start_ms, end_ms: one.end_ms, text: one.text, ...(one.language === undefined ? {} : { language: one.language }) })))).digest("hex");
let answered = 0;
const pause = () => new Promise((resolve) => { setTimeout(resolve, staggerMs); });
const send = async (name, body) => {
    const payload = { uuid: randomUUID(), fired_at: new Date().toISOString(), ...body };

    channel.publish(exchange, name, Buffer.from(JSON.stringify(payload)), { messageId: payload.uuid, type: name, contentType: "application/json", persistent: true, headers: { type: name } });
};
const answer = async (type, order) => {
    const request = order.request ?? {};
    const reply = { request: { uuid: request.uuid, reference: request.reference }, requester: order.requester, file: order.file };

    switch (type) {
        case "file-manager.issue_read_grant":
            await send("file-manager.read_grant_issued", { ...reply, grant: { uuid: randomUUID(), rendition: "audio", url: `https://files.example.org/v1/grants/${randomUUID()}`, expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
            break;
        case "file-manager.read_attachment":
            if (manualFiles.has(order.file.uuid)) await send("file-manager.attachment_read", { ...reply, attachment: { kind: "caption", key: "es", language: "es" }, content: vtt });
            else await send("file-manager.attachment_read_refused", { ...reply, failure: { reason_code: "attachment_not_found", message: "No such caption.", retryable: false } });
            break;
        case "file-manager.store_attachment":
            await send("file-manager.attachment_stored", { ...reply, attachment: { kind: "caption", key: order.attachment.key } });
            break;
        case "transcription.transcribe_media":
            if (!order.media?.url) {
                await send("transcription.media_requested", { request: { uuid: request.uuid }, attempt: 1 });
                break;
            }
            await transcribe(request.uuid);
            break;
        case "transcription.provide_media":
            await transcribe(request.uuid);
            break;
        case "translation.translate_content":
            await send("translation.translation_started", { request: { uuid: request.uuid } });
            for (const language of order.target_languages) {
                await pause();
                const items = order.content.items.map((item) => ({ ...item, text: `[${language}] ${item.text}` }));

                await send("translation.translation_completed", { request: { uuid: request.uuid }, target: { language, routes: [{ model: "bench" }], item_count: items.length, sha256: fingerprint(items), part: { index: 0, count: 1 }, content: { type: "segments", items } } });
            }
            await pause();
            await send("translation.translation_request_completed", { request: { uuid: request.uuid }, status: "completed", targets: order.target_languages.map((language) => ({ language, status: "done" })) });
            break;
        default:
            return;
    }

    answered += 1;
};
const transcribe = async (uuid) => {
    await send("transcription.transcription_started", { request: { uuid } });
    await pause();
    await send("transcription.language_detected", { request: { uuid }, language: "es" });
    await pause();
    await send("transcription.transcription_completed", { request: { uuid }, transcript: { language: "es", segment_count: segments.length, sha256: fingerprint(segments), part: { index: 0, count: 1 }, segments }, metrics: { model: "bench" } });
};

await channel.prefetch(200);
await channel.consume(siblings, (message) => {
    if (!message) return;

    const type = message.properties.type ?? message.fields.routingKey;
    const order = JSON.parse(message.content.toString("utf8"));

    setTimeout(() => {
        void answer(type, order).then(() => channel.ack(message), () => channel.nack(message, false, false));
    }, latencyMs);
});

for (let wait = 0; ; wait++) {
    try {
        const probeChannel = await connection.createChannel();

        probeChannel.on("error", () => undefined);
        const { consumerCount } = await probeChannel.checkQueue(environment.ORDER_QUEUE);

        await probeChannel.close();

        if (consumerCount > 0) break;
    } catch {
        if (wait > 120) throw new Error("the subscriber did not declare its queue");
    }

    await new Promise((resolve) => { setTimeout(resolve, 500); });
}

const statistics = (await database.query("SELECT count(*) AS present FROM pg_extension WHERE extname = 'pg_stat_statements'")).rows[0].present > 0;

if (statistics) await database.query("SELECT pg_stat_statements_reset()");

const before = (await database.query("SELECT xact_commit FROM pg_stat_database WHERE datname = current_database()")).rows[0];
const priorities = new Map();
const started = Date.now();

for (let index = 0; index < total + manual; index++) {
    const file = randomUUID();
    const uuid = randomUUID();
    const priority = index % 10 === 0 ? "high" : index % 10 === 1 ? "low" : "normal";
    const withManual = index >= total;

    if (withManual) manualFiles.add(file);
    priorities.set(uuid, priority);
    await send("captioning.caption_file", { request: { uuid, reference: `bench-${index}`, priority }, file: { uuid: file }, ...(withManual ? { source_language: "es" } : {}) });
}

await channel.waitForConfirms();

const sent = Date.now();
let lastProgress = { at: Date.now(), ended: 0 };
let longestStall = 0;
let peakJobs = 0;
let peakOutbox = 0;
const samples = [];

for (;;) {
    await new Promise((resolve) => { setTimeout(resolve, 1000); });

    const { rows: [row] } = await database.query(`
        SELECT count(*) FILTER (WHERE "status" IN ('COMPLETED','COMPLETED_WITH_FAILURES','FAILED','CANCELED')) AS ended,
               count(*) FILTER (WHERE "status" = 'COMPLETED') AS completed, count(*) AS known,
               (SELECT count(*) FROM "operations"."process_queue" WHERE "status" IN ('PENDING','RETRYING','PROCESSING')) AS jobs,
               (SELECT count(*) FROM "resilientmq"."outbox_events" WHERE "status" NOT IN ('PUBLISHED','ABANDONED','UNDELIVERED')) AS outbox
        FROM "captioning"."captioning"`);
    const ended = Number(row.ended);

    peakJobs = Math.max(peakJobs, Number(row.jobs));
    peakOutbox = Math.max(peakOutbox, Number(row.outbox));
    samples.push({ second: Math.round((Date.now() - started) / 1000), known: Number(row.known), ended, jobs: Number(row.jobs), outbox: Number(row.outbox) });

    if (ended > lastProgress.ended) lastProgress = { at: Date.now(), ended };

    longestStall = Math.max(longestStall, Date.now() - lastProgress.at);

    if (process.env.BENCH_VERBOSE === "true") console.log(JSON.stringify(samples.at(-1)));
    if (ended >= total + manual || Date.now() - started > timeoutMs) break;
}

const finished = Date.now();
const { rows: ends } = await database.query(`SELECT "uuid", "status", EXTRACT(EPOCH FROM ("finished_at" - "created_at")) AS seconds, "finished_at" FROM "captioning"."captioning"`);
const { rows: [messages] } = await database.query(`SELECT (SELECT count(*) FROM "resilientmq"."outbox_events") AS published, (SELECT count(*) FROM "resilientmq"."inbox_events") AS received,
    (SELECT count(*) FROM "operations"."process_queue") AS jobs, (SELECT count(*) FROM "captioning"."track" WHERE "status" = 'STORED') AS stored`);
const after = (await database.query("SELECT xact_commit FROM pg_stat_database WHERE datname = current_database()")).rows[0];
const top = statistics ? (await database.query(`SELECT calls, round(total_exec_time) AS ms, left(regexp_replace(query, '\\s+', ' ', 'g'), 110) AS query FROM pg_stat_statements
    WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) ORDER BY calls DESC LIMIT ${Number(process.env.BENCH_TOP ?? 25)}`)).rows : [];
const byPriority = {};

for (const one of ends) {
    const priority = priorities.get(one.uuid) ?? "unknown";
    const entry = byPriority[priority] ??= { count: 0, sum: 0 };

    entry.count += 1;
    entry.sum += Number(one.seconds ?? 0);
}

const statuses = {};

for (const one of ends) statuses[one.status] = (statuses[one.status] ?? 0) + 1;

const seconds = (finished - started) / 1000;
const report = {
    captionings: total + manual,
    with_manual_caption: manual,
    sibling_latency_ms: latencyMs,
    sibling_stagger_ms: staggerMs,
    workers,
    seconds_to_send: (sent - started) / 1000,
    seconds_to_drain: seconds,
    captionings_per_second: Number(((total + manual) / seconds).toFixed(1)),
    statuses,
    tracks_stored: Number(messages.stored),
    messages_published: Number(messages.published),
    messages_received: Number(messages.received),
    messages_per_second: Number(((Number(messages.published) + Number(messages.received)) / seconds).toFixed(1)),
    jobs_run: Number(messages.jobs),
    commits: Number(after.xact_commit) - Number(before.xact_commit),
    commits_per_captioning: Math.round((Number(after.xact_commit) - Number(before.xact_commit)) / (total + manual)),
    sibling_answers: answered,
    longest_without_progress_seconds: longestStall / 1000,
    peak_jobs_waiting: peakJobs,
    peak_outbox_waiting: peakOutbox,
    mean_seconds_by_priority: Object.fromEntries(Object.entries(byPriority).map(([key, value]) => [key, Number((value.sum / value.count).toFixed(1))])),
    peak_rss_mib: Object.fromEntries([...memory.entries()].map(([name, value]) => [name, Math.round(value.peak / 1048576)])),
    cpu_seconds: Object.fromEntries([...memory.entries()].map(([name, value]) => [name, Number(value.cpu.toFixed(1))])),
};

console.log(JSON.stringify(report, null, 2));

if (top.length > 0) console.table(top);

if (process.env.BENCH_SAMPLES_FILE) (await import("node:fs")).writeFileSync(process.env.BENCH_SAMPLES_FILE, JSON.stringify(samples));

stopping = true;

for (const child of children) child.kill();

await channel.deleteExchange(exchange).catch(() => undefined);
await connection.close().catch(() => undefined);
await database.end();
process.exit(0);
