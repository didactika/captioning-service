/**
 * Waits until every server of tests/compose.yaml answers, so that the suite
 * does not start against a server that is still booting.
 */
import { connect } from "node:net";

const servers = [
    ["PostgreSQL", 58532],
    ["RabbitMQ", 58772],
];

const open = (port) => new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");

    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
});

for (const [name, port] of servers) {
    let ready = false;

    for (let attempt = 0; attempt < 90 && !ready; attempt++) {
        ready = await open(port);
        if (!ready) await new Promise((resolve) => setTimeout(resolve, 2000));
    }

    if (!ready) {
        process.stderr.write(`${name} did not answer on port ${port}\n`);
        process.exit(1);
    }

    process.stdout.write(`${name} is up\n`);
}

await new Promise((resolve) => setTimeout(resolve, 5000));
