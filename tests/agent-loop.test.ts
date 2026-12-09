import { describe, expect, it } from "vitest";
import { Agent, type AgentMessage } from "@earendil-works/pi-agent-core";
import { ProviderRegistry } from "../src/providers/registry";
import { DEFAULT_SETTINGS, type PiSettings } from "../src/types";

/**
 * End-to-end proof that Obsidian Pi runs the official Pi agent loop against a
 * real provider adapter (openai-completions) with a real tool round-trip.
 *
 * The transport is faked at the `fetch` boundary with SSE, so no network and no
 * API key are involved, but parsing, tool-call extraction, tool execution and
 * the second request all run through official Pi code.
 */

const SSE_HEADERS = { "content-type": "text/event-stream" };

function chunk(payload: unknown): string {
	return `data: ${JSON.stringify(payload)}\n\n`;
}

function toolCallStream(): Response {
	const base = {
		id: "chatcmpl-1",
		object: "chat.completion.chunk",
		created: 1,
		model: "test-model",
	};
	const body =
		chunk({
			...base,
			choices: [
				{
					index: 0,
					delta: {
						role: "assistant",
						tool_calls: [
							{
								index: 0,
								id: "call_1",
								type: "function",
								function: { name: "read", arguments: '{"path":"notes/a.md"}' },
							},
						],
					},
					finish_reason: null,
				},
			],
		}) +
		chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }) +
		"data: [DONE]\n\n";
	return new Response(body, { status: 200, headers: SSE_HEADERS });
}

function textStream(text: string): Response {
	const base = { id: "chatcmpl-2", object: "chat.completion.chunk", created: 1, model: "test-model" };
	const body =
		chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] }) +
		chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] }) +
		"data: [DONE]\n\n";
	return new Response(body, { status: 200, headers: SSE_HEADERS });
}

function settingsForTest(): PiSettings {
	return {
		...DEFAULT_SETTINGS,
		providers: [
			{
				id: "fake",
				name: "Fake provider",
				api: "openai-completions",
				baseUrl: "https://fake.local/v1",
				apiKey: "test-key",
				models: [{ id: "test-model", contextWindow: 128000, maxTokens: 4096 }],
				network: "auto",
			},
		],
		activeProviderId: "fake",
		activeModelId: "test-model",
	};
}

describe("official agent loop with a real provider adapter", () => {
	it("calls a tool, feeds the result back, and finishes", async () => {
		const requests: string[] = [];
		let call = 0;
		const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			call += 1;
			requests.push(typeof init?.body === "string" ? init.body : String(init?.body ?? ""));
			return call === 1 ? toolCallStream() : textStream("All done.");
		}) as typeof fetch;

		const settings = settingsForTest();
		const registry = new ProviderRegistry(() => settings, () => fakeFetch);
		const model = registry.getActiveModel();
		expect(model?.id).toBe("test-model");

		const toolCalls: string[] = [];
		const agent = new Agent({
			streamFn: registry.createStreamFn(),
			initialState: {
				systemPrompt: "You are a test agent.",
				model: model!,
				tools: [
					{
						name: "read",
						label: "Read",
						description: "Read a file",
						parameters: {
							type: "object",
							properties: { path: { type: "string" } },
							required: ["path"],
							additionalProperties: false,
						},
						execute: async (_id, params) => {
							toolCalls.push((params as { path: string }).path);
							return { content: [{ type: "text", text: "file body" }], details: {} };
						},
					},
				],
			},
			convertToLlm: (messages) => messages as never,
			toolExecution: "sequential",
		});

		await agent.prompt("Please read notes/a.md");

		expect(toolCalls).toEqual(["notes/a.md"]);
		expect(call).toBe(2);

		const messages = agent.state.messages.filter((m) => m.role !== "system") as AgentMessage[];
		const roles = messages.map((message) => message.role);
		expect(roles).toEqual(["user", "assistant", "toolResult", "assistant"]);

		const toolResult = messages[2] as { content: { text?: string }[] };
		expect(toolResult.content[0].text).toBe("file body");

		const final = messages[3] as { content: { type: string; text?: string }[] };
		expect(final.content[0].text).toBe("All done.");

		// The second request must contain the tool result, i.e. the loop fed it back.
		expect(requests[1]).toContain("file body");
	}, 20000);
});
