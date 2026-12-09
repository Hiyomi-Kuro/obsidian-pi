import type { App } from "obsidian";
import type { NetworkMode } from "./types";

export interface RequestLogEntry {
	url: string;
	method: string;
	transport: "fetch" | "requestUrl";
	status?: number;
	error?: string;
	at: number;
}

const log: RequestLogEntry[] = [];

export function getRequestLog(): readonly RequestLogEntry[] {
	return log;
}

function record(entry: RequestLogEntry): void {
	log.push(entry);
	if (log.length > 50) log.shift();
}

function stripQuery(url: string): string {
	const index = url.indexOf("?");
	return index === -1 ? url : url.slice(0, index);
}

function isTransportFailure(error: unknown): boolean {
	if (!(error instanceof Error)) return false;
	const message = error.message.toLowerCase();
	return (
		error.name === "TypeError" ||
		message.includes("failed to fetch") ||
		message.includes("load failed") ||
		message.includes("network request failed") ||
		message.includes("cors")
	);
}

function abortError(): Error {
	const error = new Error("The operation was aborted.");
	error.name = "AbortError";
	return error;
}

interface Normalized {
	url: string;
	method: string;
	headers: Record<string, string>;
	body?: string | ArrayBuffer;
	signal?: AbortSignal;
}

async function normalize(input: RequestInfo | URL, init?: RequestInit): Promise<Normalized> {
	const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
	const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
	const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : request?.url ?? String(input);
	const headers: Record<string, string> = {};
	const collect = (source: HeadersInit | undefined | null) => {
		if (!source) return;
		if (source instanceof Headers) source.forEach((value, key) => (headers[key] = value));
		else if (Array.isArray(source)) for (const [key, value] of source) headers[key] = value;
		else for (const [key, value] of Object.entries(source as Record<string, string>)) headers[key] = value;
	};
	collect(request?.headers);
	collect(init?.headers);

	let body: string | ArrayBuffer | undefined;
	const rawBody = init?.body ?? undefined;
	if (rawBody !== undefined && rawBody !== null) {
		if (typeof rawBody === "string") body = rawBody;
		else if (rawBody instanceof ArrayBuffer) body = rawBody;
		else if (ArrayBuffer.isView(rawBody)) {
			const view = rawBody as ArrayBufferView;
			body = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;
		} else if (typeof Blob !== "undefined" && rawBody instanceof Blob) body = await rawBody.text();
		else if (typeof URLSearchParams !== "undefined" && rawBody instanceof URLSearchParams) body = rawBody.toString();
		else if (typeof ReadableStream !== "undefined" && rawBody instanceof ReadableStream) body = await new Response(rawBody).text();
		else body = String(rawBody);
	} else if (request && request.body) {
		body = await request.clone().text();
	}
	return { url, method, headers, body, signal: init?.signal ?? request?.signal ?? undefined };
}

async function viaRequestUrl(app: App, request: Normalized): Promise<Response> {
	if (request.signal?.aborted) throw abortError();
	let onAbort: (() => void) | undefined;
	const aborted = new Promise<never>((_, reject) => {
		if (!request.signal) return;
		onAbort = () => reject(abortError());
		request.signal.addEventListener("abort", onAbort, { once: true });
	});
	try {
		const response = await Promise.race([
			import("obsidian").then((obsidian) =>
				obsidian.requestUrl({
					url: request.url,
					method: request.method,
					headers: request.headers,
					body: request.body,
					throw: false,
				}),
			),
			aborted,
		]);
		const headers = new Headers();
		for (const [key, value] of Object.entries(response.headers ?? {})) {
			try {
				headers.set(key, value);
			} catch {
				// Forbidden or hop-by-hop header.
			}
		}
		return new Response(response.text ?? "", { status: response.status, headers });
	} finally {
		if (onAbort && request.signal) request.signal.removeEventListener("abort", onAbort);
	}
}

/**
 * `fetch` for the pi-ai adapters.
 *
 * `auto` first tries the WebView fetch, which preserves streaming, then falls
 * back to Obsidian's `requestUrl`. requestUrl is buffered, so the whole reply
 * arrives at once — adapters still parse it correctly, the reply just does not
 * render token by token.
 */
export function createNetworkFetch(app: App, mode: NetworkMode): typeof fetch {
	const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const request = await normalize(input, init);
		const label = stripQuery(request.url);
		if (request.signal?.aborted) throw abortError();

		if (mode !== "requestUrl" && typeof globalThis.fetch === "function") {
			try {
				const response = await globalThis.fetch(input as RequestInfo, init);
				record({ url: label, method: request.method, transport: "fetch", status: response.status, at: Date.now() });
				return response;
			} catch (error) {
				if (mode === "web" || !isTransportFailure(error)) {
					record({
						url: label,
						method: request.method,
						transport: "fetch",
						error: error instanceof Error ? error.message : String(error),
						at: Date.now(),
					});
					throw error;
				}
			}
		}

		try {
			const response = await viaRequestUrl(app, request);
			record({ url: label, method: request.method, transport: "requestUrl", status: response.status, at: Date.now() });
			return response;
		} catch (error) {
			record({
				url: label,
				method: request.method,
				transport: "requestUrl",
				error: error instanceof Error ? error.message : String(error),
				at: Date.now(),
			});
			throw error;
		}
	};
	return impl as typeof fetch;
}
