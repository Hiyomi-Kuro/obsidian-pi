import { describe, expect, it } from "vitest";
import { SessionStore, deriveTitle } from "../src/sessions";
import { createFakeApp } from "./helpers/fake-app";
import type { AgentMessage } from "@earendil-works/pi-agent-core";

function user(text: string): AgentMessage {
	return { role: "user", content: text, timestamp: Date.now() } as AgentMessage;
}

function assistant(text: string): AgentMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "openai-completions",
		provider: "test",
		model: "test",
		usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		stopReason: "stop",
		timestamp: Date.now(),
	} as AgentMessage;
}

describe("SessionStore", () => {
	it("creates, appends, reloads and lists sessions", async () => {
		const { app } = createFakeApp();
		const store = new SessionStore(app, () => "Pi");
		const meta = await store.create("New chat", { provider: "p", modelId: "m" });

		await store.append(meta.id, [user("find my meeting notes"), assistant("done")]);
		await store.append(meta.id, [user("second turn")]);

		const loaded = await store.load(meta.id);
		expect(loaded?.messages).toHaveLength(3);
		expect(deriveTitle(loaded!.messages[0])).toBe("find my meeting notes");

		const list = await store.list();
		expect(list).toHaveLength(1);
		expect(list[0].messageCount).toBe(3);
	});

	it("rewrites, renames, forks and removes", async () => {
		const { app } = createFakeApp();
		const store = new SessionStore(app, () => "Pi");
		const meta = await store.create("Chat", {});
		await store.append(meta.id, [user("one"), assistant("two"), user("three")]);

		await store.rename(meta.id, "Renamed");
		expect((await store.load(meta.id))?.meta.title).toBe("Renamed");

		await store.rewrite(meta.id, [user("only")]);
		expect((await store.load(meta.id))?.messages).toHaveLength(1);

		const fork = await store.fork(meta.id, 1, "Fork");
		const forked = await store.load(fork.id);
		expect(forked?.meta.parentId).toBe(meta.id);
		expect(forked?.messages).toHaveLength(1);

		await store.remove(fork.id);
		expect(await store.load(fork.id)).toBeNull();
	});

	it("survives a corrupted trailing line", async () => {
		const { app, adapter } = createFakeApp();
		const store = new SessionStore(app, () => "Pi");
		const meta = await store.create("Chat", {});
		await store.append(meta.id, [user("hello")]);
		const path = store.pathFor(meta.id);
		await adapter.append(path, "\n{not json}\n");

		const loaded = await store.load(meta.id);
		expect(loaded?.messages).toHaveLength(1);
	});

	it("exports markdown", async () => {
		const { app } = createFakeApp();
		const store = new SessionStore(app, () => "Pi");
		const meta = await store.create("Chat", {});
		await store.append(meta.id, [user("hi"), assistant("hello")]);
		const markdown = await store.exportMarkdown(meta.id);
		expect(markdown).toContain("## User");
		expect(markdown).toContain("hello");
	});
});
