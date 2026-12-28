import { TOOLS, ToolInputError, callTool, jsonReplacer } from "./tools.js";

export const SERVER_NAME = "@okpad/mcp";
export const SERVER_VERSION = "0.1.0";
export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

function ok(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function fail(id: string | number | null, code: number, message: string, data?: unknown): JsonRpcResponse {
  return { jsonrpc: "2.0", id, error: data === undefined ? { code, message } : { code, message, data } };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Handles one parsed JSON-RPC message. Returns null for notifications (no response). */
export async function handleMessage(message: unknown): Promise<JsonRpcResponse | null> {
  if (!isRecord(message)) return fail(null, -32600, "Invalid Request");
  const req = message as JsonRpcRequest;
  const hasId = req.id !== undefined && req.id !== null;
  const id = hasId && (typeof req.id === "string" || typeof req.id === "number") ? req.id : null;

  if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
    return hasId ? fail(id, -32600, "Invalid Request") : null;
  }
  const method = req.method;
  if (!hasId) {
    // Notifications such as notifications/initialized and notifications/cancelled need no reply.
    return null;
  }

  switch (method) {
    case "initialize": {
      const params = isRecord(req.params) ? req.params : {};
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : undefined;
      const protocolVersion =
        requested && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : DEFAULT_PROTOCOL_VERSION;
      return ok(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions:
          "OKPad Agent MCP server for the OKPad launchpad on X Layer Mainnet (chain 196). Tools only read live state or build unsigned transactions; nothing is signed or sent.",
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS });
    case "tools/call": {
      const params = isRecord(req.params) ? req.params : {};
      const name = params.name;
      if (typeof name !== "string") return fail(id, -32602, "Invalid params: name must be a string");
      if (!TOOLS.some((t) => t.name === name)) return fail(id, -32602, `Unknown tool: ${name}`);
      try {
        const result = await callTool(name, params.arguments);
        return ok(id, {
          content: [{ type: "text", text: JSON.stringify(result, jsonReplacer, 2) }],
          structuredContent: JSON.parse(JSON.stringify(result, jsonReplacer)),
          isError: false,
        });
      } catch (err) {
        const messageText = err instanceof Error ? err.message : String(err);
        return ok(id, {
          content: [{ type: "text", text: JSON.stringify({ error: messageText, tool: name }) }],
          isError: true,
        });
      }
    }
    default:
      return fail(id, -32601, `Method not found: ${method}`);
  }
}

/** Handles a raw JSON string (single message or batch) and returns the serialized response, or null. */
export async function handleRaw(raw: string): Promise<string | null> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return JSON.stringify(fail(null, -32700, "Parse error"));
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return JSON.stringify(fail(null, -32600, "Invalid Request"));
    const responses = (await Promise.all(parsed.map((m) => handleMessage(m)))).filter((r) => r !== null);
    return responses.length > 0 ? JSON.stringify(responses) : null;
  }
  const response = await handleMessage(parsed);
  return response === null ? null : JSON.stringify(response);
}

type Framing = "newline" | "content-length";

/**
 * Serves MCP over stdio. Accepts newline-delimited JSON (MCP stdio spec) and
 * Content-Length framed messages, replying with the same framing the client used.
 */
export function serveStdio(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): void {
  let buffer = Buffer.alloc(0);
  let queue: Promise<void> = Promise.resolve();

  const send = (payload: string, framing: Framing) => {
    if (framing === "content-length") {
      output.write(`Content-Length: ${Buffer.byteLength(payload, "utf8")}\r\n\r\n${payload}`);
    } else {
      output.write(payload + "\n");
    }
  };

  const dispatch = (raw: string, framing: Framing) => {
    queue = queue.then(async () => {
      const response = await handleRaw(raw);
      if (response !== null) send(response, framing);
    });
  };

  const pump = () => {
    for (;;) {
      const text = buffer.toString("utf8");
      if (/^content-length:/i.test(text.trimStart()) && text.trimStart().length === text.length) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) return;
        const header = buffer.subarray(0, headerEnd).toString("utf8");
        const match = /content-length:\s*(\d+)/i.exec(header);
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const length = Number(match[1]);
        const start = headerEnd + 4;
        if (buffer.length < start + length) return;
        const body = buffer.subarray(start, start + length).toString("utf8");
        buffer = buffer.subarray(start + length);
        dispatch(body, "content-length");
        continue;
      }
      const nl = buffer.indexOf("\n");
      if (nl === -1) return;
      const line = buffer.subarray(0, nl).toString("utf8").trim();
      buffer = buffer.subarray(nl + 1);
      if (line.length > 0) dispatch(line, "newline");
    }
  };

  input.on("data", (chunk: Buffer | string) => {
    buffer = Buffer.concat([buffer, typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk]);
    pump();
  });
}

// Referenced to keep ToolInputError part of the public surface for embedders.
export { ToolInputError };
