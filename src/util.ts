/** Small helpers shared by the tools and the UI. */

export function estimateTokens(text: string): number {
	return Math.ceil(text.length / 3.6);
}

export function truncateMiddle(text: string, maxChars: number): string {
	if (text.length <= maxChars) return text;
	const head = Math.floor(maxChars * 0.75);
	return `${text.slice(0, head)}\n\n… [${text.length - head} more characters truncated]`;
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function countOccurrences(haystack: string, needle: string): number {
	if (!needle) return 0;
	let count = 0;
	let index = haystack.indexOf(needle);
	while (index !== -1) {
		count += 1;
		index = haystack.indexOf(needle, index + needle.length);
	}
	return count;
}

/** Compact line diff for approval dialogs and undo previews. */
export function diffPreview(before: string, after: string, maxLines = 300): string {
	const a = before.split("\n");
	const b = after.split("\n");
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
	let endA = a.length - 1;
	let endB = b.length - 1;
	while (endA >= start && endB >= start && a[endA] === b[endB]) {
		endA -= 1;
		endB -= 1;
	}
	const lines: string[] = [];
	if (start > 0) lines.push(`@@ ${start} unchanged line(s) before @@`);
	for (let i = start; i <= endA && lines.length < maxLines; i += 1) lines.push(`- ${a[i]}`);
	for (let i = start; i <= endB && lines.length < maxLines; i += 1) lines.push(`+ ${b[i]}`);
	if (lines.length === 0) return "(no textual change)";
	if (lines.length >= maxLines) lines.push("… diff truncated …");
	return lines.join("\n");
}

export function clamp(value: number, min: number, max: number): number {
	if (!Number.isFinite(value)) return min;
	return Math.min(max, Math.max(min, value));
}
