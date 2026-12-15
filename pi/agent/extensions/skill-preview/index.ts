/**
 * Skill Preview — render the markdown of any currently loaded skill.
 *
 * - Run /skill-preview to pick from all discovered skills. Enter opens a
 *   scrollable markdown rendering of the skill's SKILL.md (frontmatter
 *   stripped); Tab/Esc returns to the list, Esc again closes it.
 * - Run /skill-preview <name> to jump straight to a skill by exact (or
 *   unique case-insensitive prefix) name.
 * - The list shows each skill's description plus its load scope, and an
 *   "explicit-only" marker for skills with disable-model-invocation.
 *   Type to filter the list by skill name; Backspace edits the query and
 *   Esc clears it (Esc again closes the picker).
 * - Scroll by page with ctrl+u / ctrl+d, by line with arrows (or j/k in
 *   the preview); PgUp/PgDn, g/G for top/bottom, and the mouse wheel also
 *   work.
 *   ctrl+g opens the skill's SKILL.md in $VISUAL/$EDITOR; the preview
 *   reloads the file when the editor exits.
 *   The component sets `capturesViewportInput` so pi's fullscreen viewport
 *   defers scroll keys (ctrl+u/ctrl+d etc.) to it instead of scrolling the
 *   transcript while the preview is open.
 */

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import type {
	ExtensionAPI,
	ExtensionCommandContext,
	Skill,
} from "@earendil-works/pi-coding-agent";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem, TUI } from "@earendil-works/pi-tui";
import {
	Key,
	Markdown,
	decodePrintableKey,
	matchesKey,
	truncateToWidth,
	visibleWidth,
} from "@earendil-works/pi-tui";

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/;

/** Lines reserved around the scrollable content in list mode. */
const LIST_CHROME = 6;
/** Lines reserved around the scrollable content in view mode. */
const VIEW_CHROME = 8;
/** Lines scrolled per mouse-wheel notch. */
const WHEEL_STEP = 3;

interface LoadedSkill {
	skill: Skill;
	/** SKILL.md body with frontmatter stripped, or an error placeholder. */
	body: string;
	/** Render-cache for `body`, keyed by width. */
	renderedWidth?: number;
	renderedLines?: string[];
}

interface MouseEvent {
	type: string;
	button?: string;
	wheelDelta?: number;
}

async function loadSkillBody(skill: Skill): Promise<string> {
	try {
		const raw = await readFile(skill.filePath, "utf8");
		const body = raw.replace(FRONTMATTER, "").trim();
		if (body) return body;
		return `*(SKILL.md has no content beyond its frontmatter)*`;
	} catch {
		return `*(could not read ${skill.filePath})*`;
	}
}

/** Exact, then unique case-insensitive prefix match. */
function resolveSkillByName(
	skills: Skill[],
	query: string,
): { skill?: Skill; ambiguous: boolean } {
	const q = query.trim().toLowerCase();
	if (!q) return { ambiguous: false };
	const exact = skills.filter((s) => s.name.toLowerCase() === q);
	if (exact.length > 0)
		return { skill: exact[0], ambiguous: exact.length > 1 };
	const prefix = skills.filter((s) => s.name.toLowerCase().startsWith(q));
	if (prefix.length === 1) return { skill: prefix[0], ambiguous: false };
	return { ambiguous: prefix.length > 1 };
}

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

/**
 * Open `filePath` in $VISUAL/$EDITOR (pi's own fallback order), handing the
 * terminal to the editor while it runs. Resolves to an error message on
 * failure, or undefined on success.
 */
async function editSkillFile(
	tui: TUI,
	filePath: string,
): Promise<string | undefined> {
	const command =
		process.env.VISUAL ||
		process.env.EDITOR ||
		(process.platform === "win32" ? "notepad" : "nano");
	const [editor, ...editorArgs] = command.split(" ");
	tui.stop();
	try {
		process.stdout.write(
			`Opening ${filePath} in ${command}\nPi will resume when the editor exits.\n`,
		);
		// Async spawn (not spawnSync): synchronous calls can race the editor
		// for console input on Windows after stdin is paused.
		const exit = await new Promise<number | string | null>((resolve) => {
			const child = spawn(editor!, [...editorArgs, filePath], {
				stdio: "inherit",
				shell: process.platform === "win32",
			});
			child.on("error", () => resolve(null));
			child.on("close", (code, signal) => resolve(code ?? signal));
		});
		if (exit === null) return `Failed to launch editor: ${command}`;
		if (exit !== 0)
			return `Editor exited with ${typeof exit === "number" ? `code ${exit}` : exit}`;
		return undefined;
	} catch (error) {
		return `Editor failed: ${error instanceof Error ? error.message : String(error)}`;
	} finally {
		tui.start();
		tui.requestRender(true);
	}
}

/**
 * Clamp `scroll` to the valid range for `count` rows in a `view`-line
 * viewport, keeping row `focus` (if given) visible.
 */
function clampScroll(
	scroll: number,
	count: number,
	view: number,
	focus?: number,
): number {
	const max = Math.max(0, count - view);
	let s = clamp(scroll, 0, max);
	if (focus !== undefined) {
		if (focus < s) s = focus;
		else if (focus >= s + view) s = focus - view + 1;
	}
	return clamp(s, 0, max);
}

async function openPreview(
	ctx: ExtensionCommandContext,
	skills: Skill[],
	initialMode: "list" | "view",
	initialIndex: number,
) {
	if (ctx.mode !== "tui") {
		ctx.ui.notify("Skill preview requires interactive mode", "warning");
		return;
	}

	const bodies = await Promise.all(skills.map(loadSkillBody));
	const entries: LoadedSkill[] = skills.map((skill, i) => ({
		skill,
		body: bodies[i]!,
	}));

	await ctx.ui.custom((tui, theme, keybindings, done) => {
		let mode = initialMode;
		let cursor = clamp(initialIndex, 0, entries.length - 1);
		let listScroll = 0;
		let viewScroll = 0;
		/** Case-insensitive name filter for the picker list. */
		let query = "";
		let editing = false;
		/** Transient editor-error line, shown until the next keypress. */
		let notice: string | undefined;

		/** Open the highlighted skill file in the user's editor. */
		const openInEditor = async () => {
			if (editing) return;
			const entry = entries[cursor]!;
			editing = true;
			try {
				const error = await editSkillFile(tui, entry.skill.filePath);
				if (error) {
					notice = error;
				} else {
					// Pick up any edits made in the editor.
					entry.body = await loadSkillBody(entry.skill);
					entry.renderedWidth = undefined;
					entry.renderedLines = undefined;
				}
			} finally {
				editing = false;
				tui.requestRender();
			}
		};

		const isEditKey = (data: string) =>
			matchesKey(data, "ctrl+g") ||
			keybindings.matches(data, "app.editor.external");

		/** Absolute indices of entries matching the current query. */
		const visibleIndices = (): number[] => {
			const q = query.toLowerCase();
			return entries
				.map((_, i) => i)
				.filter((i) => entries[i]!.skill.name.toLowerCase().includes(q));
		};

		/** Move the cursor by `delta` within the filtered list, wrapping. */
		const moveCursor = (delta: number) => {
			const vis = visibleIndices();
			if (vis.length === 0) return;
			const pos = vis.indexOf(cursor);
			const next =
				pos === -1 ? 0 : (pos + delta + vis.length) % vis.length;
			cursor = vis[next]!;
		};

		/** Jump the cursor by a page within the filtered list, clamped. */
		const pageCursor = (direction: number, page: number) => {
			const vis = visibleIndices();
			if (vis.length === 0) return;
			const pos = Math.max(0, vis.indexOf(cursor));
			cursor = vis[clamp(pos + direction * page, 0, vis.length - 1)]!;
		};

		/** Update the filter and reset selection to the first match. */
		const setQuery = (q: string) => {
			query = q;
			cursor = visibleIndices()[0] ?? 0;
			listScroll = 0;
		};

		/** Page-scroll keys: raw defaults plus the user's viewport bindings. */
		const isPageUp = (data: string) =>
			matchesKey(data, Key.pageUp) ||
			matchesKey(data, "ctrl+u") ||
			keybindings.matches(data, "tui.altScreen.pageUp") ||
			keybindings.matches(data, "tui.altScreen.halfPageUp");
		const isPageDown = (data: string) =>
			matchesKey(data, Key.pageDown) ||
			matchesKey(data, "ctrl+d") ||
			keybindings.matches(data, "tui.altScreen.pageDown") ||
			keybindings.matches(data, "tui.altScreen.halfPageDown");

		/** Rendered markdown lines for an entry, cached by width. */
		const markdownLines = (entry: LoadedSkill, width: number): string[] => {
			if (entry.renderedLines && entry.renderedWidth === width)
				return entry.renderedLines;
			const markdown = new Markdown(entry.body, 0, 0, getMarkdownTheme());
			entry.renderedWidth = width;
			// Copy: lines returned by render() are owned by the component.
			entry.renderedLines = [...markdown.render(width)];
			return entry.renderedLines;
		};

		const listRow = (entry: LoadedSkill, index: number, width: number) => {
			const pointer =
				index === cursor ? theme.fg("accent", "> ") : "  ";
			let row = `${pointer}${theme.bold(entry.skill.name)}`;
			if (entry.skill.disableModelInvocation)
				row += theme.fg("dim", " · explicit-only");
			if (entry.skill.description)
				row += theme.fg("dim", ` — ${entry.skill.description}`);
			if (entry.skill.sourceInfo.scope !== "user")
				row += theme.fg(
					"dim",
					` [${entry.skill.sourceInfo.scope}]`,
				);
			// Right-align the file path so long descriptions don't hide it.
			const rawPath = entry.skill.filePath.replace(homedir(), "~");
			const path = theme.fg(
				"dim",
				truncateToWidth(rawPath, Math.max(10, Math.floor(width / 2))),
			);
			const pathWidth = visibleWidth(path);
			const left = truncateToWidth(row, Math.max(0, width - pathWidth - 1));
			const pad = " ".repeat(
				Math.max(1, width - visibleWidth(left) - pathWidth),
			);
			return truncateToWidth(left + pad + path, width);
		};

		const renderList = (width: number): string[] => {
			const maxView = Math.max(5, tui.terminal.rows - LIST_CHROME);
			const vis = visibleIndices();
			const rows =
				vis.length > 0
					? vis.map((i) => listRow(entries[i]!, i, width))
					: [theme.fg("dim", "  no matching skills")];
			const focus = vis.indexOf(cursor);
			listScroll = clampScroll(
				listScroll,
				rows.length,
				maxView,
				focus >= 0 ? focus : undefined,
			);
			const title = query
				? ` ${theme.fg("accent", theme.bold("Loaded skills"))} ${theme.fg("dim", "filter:")} ${theme.fg("accent", query)} ${theme.fg("dim", `(${vis.length}/${entries.length})`)}`
				: ` ${theme.fg("accent", theme.bold("Loaded skills"))}`;
			return [
				theme.fg("accent", "─".repeat(width)),
				truncateToWidth(title, width),
				"",
				...rows.slice(listScroll, listScroll + maxView),
				"",
				notice
					? truncateToWidth(theme.fg("warning", ` ${notice}`), width)
					: "",
				truncateToWidth(
					theme.fg(
						"dim",
						" ↑↓ select · type to filter · Enter preview · ctrl+g edit · Esc clear/close",
					),
					width,
				),
				theme.fg("accent", "─".repeat(width)),
			];
		};

		const renderView = (width: number): string[] => {
			const entry = entries[cursor]!;
			const maxView = Math.max(5, tui.terminal.rows - VIEW_CHROME);
			const lines = markdownLines(entry, width);
			viewScroll = clampScroll(viewScroll, lines.length, maxView);
			const clipped = lines.length > maxView;
			const pos = clipped
				? `   ${viewScroll + 1}-${Math.min(viewScroll + maxView, lines.length)}/${lines.length}`
				: "";
			return [
				theme.fg("accent", "─".repeat(width)),
				truncateToWidth(` ${theme.bold(entry.skill.name)}`, width),
				truncateToWidth(
					theme.fg("dim", ` ${entry.skill.description}`),
					width,
				),
				truncateToWidth(
					theme.fg("dim", ` ${entry.skill.filePath}`),
					width,
				),
				"",
				...lines.slice(viewScroll, viewScroll + maxView),
				"",
				notice
					? truncateToWidth(theme.fg("warning", ` ${notice}`), width)
					: "",
				truncateToWidth(
					theme.fg(
						"dim",
						` ctrl+u/ctrl+d scroll · ↑↓ lines · g/G ends · ctrl+g edit · Tab list · Esc close${pos}`,
					),
					width,
				),
				theme.fg("accent", "─".repeat(width)),
			];
		};

		return {
			// Receive viewport scroll keys (ctrl+u/ctrl+d in the user's
			// keybindings) instead of letting pi scroll the transcript.
			capturesViewportInput: true,
			render(width: number): string[] {
				return mode === "list"
					? renderList(width)
					: renderView(width);
			},
			invalidate() {
				for (const entry of entries) {
					entry.renderedWidth = undefined;
					entry.renderedLines = undefined;
				}
			},
			handleInput(data: string) {
				if (editing) return;
				notice = undefined;
				if (mode === "list") {
					if (matchesKey(data, Key.up)) {
						moveCursor(-1);
						tui.requestRender();
					} else if (matchesKey(data, Key.down)) {
						moveCursor(1);
						tui.requestRender();
					} else if (isPageUp(data) || isPageDown(data)) {
						const page = Math.max(
							5,
							tui.terminal.rows - LIST_CHROME,
						);
						pageCursor(isPageUp(data) ? -1 : 1, page);
						tui.requestRender();
					} else if (matchesKey(data, Key.enter)) {
						const vis = visibleIndices();
						if (vis.length > 0) {
							if (!vis.includes(cursor)) cursor = vis[0]!;
							mode = "view";
							viewScroll = 0;
							tui.requestRender();
						}
					} else if (isEditKey(data)) {
						if (visibleIndices().includes(cursor)) void openInEditor();
					} else if (matchesKey(data, Key.escape)) {
						if (query) {
							setQuery("");
							tui.requestRender();
						} else {
							done(undefined);
						}
					} else if (
						keybindings.matches(data, "tui.editor.deleteCharBackward")
					) {
						if (query) {
							setQuery(query.slice(0, -1));
							tui.requestRender();
						}
					} else {
						// Printable characters (incl. Kitty-protocol sequences)
						// extend the filter query.
						const code = data.charCodeAt(0);
						const ch =
							decodePrintableKey(data) ??
							(data.length === 1 && code >= 32 && code !== 127
								? data
								: undefined);
						if (ch) {
							setQuery(query + ch);
							tui.requestRender();
						}
					}
					return;
				}

				const viewHeight = () =>
					Math.max(5, tui.terminal.rows - VIEW_CHROME);
				if (matchesKey(data, Key.up) || data === "k") {
					viewScroll--;
				} else if (matchesKey(data, Key.down) || data === "j") {
					viewScroll++;
				} else if (isPageUp(data)) {
					viewScroll -= viewHeight();
				} else if (isPageDown(data)) {
					viewScroll += viewHeight();
				} else if (matchesKey(data, Key.home) || data === "g") {
					viewScroll = 0;
				} else if (matchesKey(data, Key.end) || data === "G") {
					viewScroll = Number.MAX_SAFE_INTEGER;
				} else if (isEditKey(data)) {
					void openInEditor();
					return;
				} else if (
					matchesKey(data, Key.tab) ||
					matchesKey(data, Key.escape)
				) {
					mode = "list";
					tui.requestRender();
					return;
				} else {
					return;
				}
				tui.requestRender();
			},
			handleMouse(event: MouseEvent) {
				if (event.type !== "wheel" || !event.wheelDelta) return;
				const step =
					event.wheelDelta > 0 ? WHEEL_STEP : -WHEEL_STEP;
				if (mode === "list") {
					moveCursor(Math.sign(step));
				} else {
					viewScroll += step;
				}
				tui.requestRender();
				return { handled: true, render: true };
			},
		};
	});
}

export default function (pi: ExtensionAPI) {
	pi.registerCommand("skill-preview", {
		description: "Preview the markdown of a loaded skill",
		getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
			const items = pi
				.getCommands()
				.filter((command) => command.source === "skill")
				.map((command) => ({
					name: command.name.replace(/^skill:/, ""),
					description: command.description,
				}))
				.filter((item) =>
					item.name.toLowerCase().startsWith(prefix.toLowerCase()),
				)
				.map((item) => ({
					value: item.name,
					label: item.name,
					description: item.description,
				}));
			return items.length > 0 ? items : null;
		},
		handler: async (args, ctx) => {
			const skills = [...(ctx.getSystemPromptOptions().skills ?? [])];
			if (skills.length === 0) {
				ctx.ui.notify("No skills are currently loaded", "warning");
				return;
			}
			skills.sort((a, b) => a.name.localeCompare(b.name));

			const { skill, ambiguous } = resolveSkillByName(skills, args);
			if (args.trim() && !skill && !ambiguous) {
				ctx.ui.notify(
					`No loaded skill matches "${args.trim()}"`,
					"error",
				);
				return;
			}
			if (skill && !ambiguous) {
				await openPreview(ctx, skills, "view", skills.indexOf(skill));
				return;
			}

			// No argument (or ambiguous name): open the picker list, with
			// the cursor on the first prefix match when one exists.
			let initialIndex = 0;
			const q = args.trim().toLowerCase();
			if (q) {
				const match = skills.findIndex((s) =>
					s.name.toLowerCase().startsWith(q),
				);
				if (match >= 0) initialIndex = match;
			}
			await openPreview(ctx, skills, "list", initialIndex);
		},
	});
}
