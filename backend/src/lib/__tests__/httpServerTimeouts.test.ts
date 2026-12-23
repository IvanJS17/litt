import express from "express";
import { once } from "node:events";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { applyHttpServerLimits, listenOrFail } from "../processLifecycle";

// What the request and header timeouts cover, on a real local server with
// small, test-only values: they bound RECEIVING a request (and the header
// timer ends once the headers are in), not a streamed answer, and not the
// idle time between requests on a kept-alive connection.
const LIMITS = {
    headersTimeoutMs: 150,
    requestTimeoutMs: 300,
    keepAliveTimeoutMs: 2_000,
    maxConnections: 100,
};

let server: http.Server | undefined;
let agent: http.Agent | undefined;
afterEach(async () => {
    agent?.destroy();
    server?.closeAllConnections();
    await new Promise((resolve) => server?.close(resolve));
});

async function start(handler: http.RequestListener): Promise<number> {
    // The timers are only checked every `connectionsCheckingInterval`.
    server = http.createServer({ connectionsCheckingInterval: 25 }, handler);
    applyHttpServerLimits(server, LIMITS);
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return (server.address() as AddressInfo).port;
}

function get(port: number, options: http.RequestOptions = {}) {
    return new Promise<{ status: number; body: string; localPort: number | undefined }>((resolve, reject) => {
        const request = http.get({ host: "127.0.0.1", port, ...options }, (response) => {
            let body = "";
            response.setEncoding("utf8");
            response.on("data", (chunk) => (body += chunk));
            response.on("end", () =>
                resolve({ status: response.statusCode ?? 0, body, localPort: request.socket?.localPort }),
            );
            response.on("error", reject);
        });
        request.on("error", reject);
    });
}

describe("the request timeout", () => {
    it("is live: a request that is not fully received in time is answered 408", async () => {
        const port = await start((req, res) => {
            // Answers once the whole request has arrived.
            req.on("end", () => res.end("ok"));
            req.resume();
        });
        const status = await new Promise<string>((resolve) => {
            const socket = net.connect(port, "127.0.0.1", () =>
                // Headers in, the announced body never arrives.
                socket.write("POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\nab"),
            );
            let received = "";
            socket.on("data", (chunk) => (received += chunk));
            socket.on("close", () => resolve(received.split("\r\n")[0]));
        });
        expect(status).toBe("HTTP/1.1 408 Request Timeout");
    });

    it("does not cut an answer that is streamed for longer than the request timeout", async () => {
        const port = await start(async (_req, res) => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            for (let index = 0; index < 8; index++) {
                res.write(`data: ${index}\n\n`);
                await new Promise((resolve) => setTimeout(resolve, 80));
            }
            res.end("data: done\n\n");
        });
        const startedAt = Date.now();
        const answer = await get(port);
        expect(Date.now() - startedAt).toBeGreaterThan(LIMITS.requestTimeoutMs + 150);
        expect(answer.status).toBe(200);
        expect(answer.body).toContain("data: 7\n\n");
        expect(answer.body.endsWith("data: done\n\n")).toBe(true);
    });
});

describe("the header timeout", () => {
    it("does not reset a kept-alive connection that idles longer than it, within the keep-alive timeout", async () => {
        const port = await start((_req, res) => res.end("ok"));
        agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
        const first = await get(port, { agent });
        let closed = false;
        const socket = [...Object.values(agent.freeSockets).flat()][0];
        socket?.on("close", () => (closed = true));

        await new Promise((resolve) => setTimeout(resolve, LIMITS.headersTimeoutMs * 3));
        const second = await get(port, { agent });

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(second.localPort).toBe(first.localPort);
        expect(closed).toBe(false);
    });
});

describe("a connection that sends no headers", () => {
    it("is closed soon after the header timeout, and its place under the cap is free again", async () => {
        // Started the way the API starts, with Node's own checking interval left alone by the test.
        server = listenOrFail(
            express().get("/", (_req, res) => void res.send("ok")),
            0,
            () => {},
            undefined,
            "127.0.0.1",
            { headersTimeoutMs: 200, requestTimeoutMs: 400, keepAliveTimeoutMs: 1_000, maxConnections: 1 },
        );
        await once(server, "listening");
        const port = (server.address() as AddressInfo).port;
        const silent = net.connect(port, "127.0.0.1");
        let received = "";
        silent.on("data", (chunk) => (received += chunk));
        await once(silent, "close");

        expect(received.split("\r\n")[0]).toBe("HTTP/1.1 408 Request Timeout");
        await expect(get(port)).resolves.toMatchObject({ status: 200, body: "ok" });
    }, 5_000);
});
