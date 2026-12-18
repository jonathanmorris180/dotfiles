/**
 * AI Notification — Pi port of bin/ai-notification.sh (Claude Code Notification hook).
 *
 * Tells you when a Pi session needs attention, and *what kind* of attention:
 *   - done:     run fully settled (agent_settled, not aborted, outcome completed)
 *   - error:    run settled with an error outcome (includes the error message)
 *   - question: Pi is blocked on a question/selection prompt (ui_prompt_start)
 *   - approval: Pi is blocked on a confirmation dialog (ui_prompt_start, kind confirm)
 * User-aborted runs (Esc) never notify. Neither do prompts the user opened
 * themselves while the agent is idle (e.g. the /usage picker), and nothing
 * notifies when the terminal is frontmost and already showing this pane.
 *
 * Engine ported from the bash script:
 *   - Resolves this session's tmux session/window from $TMUX_PANE (inherited env).
 *   - Shows a tmux display-popup with fzf on the most recently active client:
 *       Yes     -> switch-client to the AI session
 *       No      -> append to the pending-sessions file (read by nvim utils.lua)
 *       Dismiss -> close without recording anything (Esc does the same)
 *   - A pid lockfile prevents overlapping popups; while one is open, new
 *     notifications go to the pending file plus a macOS notification.
 *   - If wezterm is not the frontmost app: send a CLICKABLE macOS notification
 *     via terminal-notifier (brew) that focuses WezTerm and jumps straight to
 *     the session/window — no tmux popup in that case. Without terminal-notifier,
 *     falls back to popup + modal macOS alert.
 *     NOTE: the click action runs with launchd's minimal PATH, so the -execute
 *     command must embed tmux's ABSOLUTE path (resolved at send time).
 *
 * Only runs in TUI mode, so subagents (RPC) and -p/json runs never pop up.
 * The pending-file line format stays compatible with nvim's
 * jump_to_pending_session() parser: "session:window (name) [state] context",
 * with a local "(added YYYY-MM-DD HH:MM)" timestamp appended at end of line.
 */

import { spawn } from "node:child_process";
import {
	appendFileSync,
	mkdirSync,
	readFileSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// ---------- Config ----------

const DEBUG = false; // logs to DATA_DIR/debug.log when enabled
const DATA_DIR = join(homedir(), ".local", "share", "nvim", "tmux");
const LOCK_FILE = join(DATA_DIR, "prompt.lock");
const PENDING_FILE = join(DATA_DIR, "pending-sessions.txt");
const LOG_FILE = join(DATA_DIR, "debug.log");
const SNIPPET_LENGTH = 120; // last assistant message / error snippet
const CONTEXT_LENGTH = 200; // full context line shown in popup/alert
const WINDOW_NAME_LENGTH = 60;
const POPUP_WIDTH = 70;
const POPUP_HEIGHT = 12;
const TERMINAL_PROCESS = "wezterm-gui";
const WEZTERM_BUNDLE_ID = "com.github.wez.wezterm";
const NOTIFICATION_SOUND = "Glass";
const EXEC_TIMEOUT_MS = 3000;

type State = "done" | "error" | "question" | "approval";

const ENABLED_STATES = new Set<State>(["done", "error", "question", "approval"]);

const STATE_LABELS: Record<State, string> = {
	done: "Done",
	error: "Error",
	question: "Needs input",
	approval: "Needs approval",
};

// ---------- Pure helpers ----------

function log(...args: unknown[]): void {
	if (!DEBUG) return;
	try {
		mkdirSync(DATA_DIR, { recursive: true });
		const text = args
			.map((a) => (typeof a === "string" ? a : JSON.stringify(a)))
			.join(" ");
		appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${text}\n`);
	} catch {
		// never let logging break the agent
	}
}

/** Single-quote a string for safe embedding in a /bin/sh command. */
function shellQuote(value: string): string {
	return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Flatten to one line, strip colons (nvim's pending-line parser greeds on
 * ":<digits> "), collapse whitespace, truncate with an ellipsis.
 */
function sanitize(text: string, max: number): string {
	const flat = text.replace(/\s+/g, " ").replace(/:/g, "").trim();
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

interface TmuxLocation {
	session: string;
	window: string;
	windowName: string;
}

/** Local date+time "YYYY-MM-DD HH:MM" — pending entries can be days old. */
function timestamp(now = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/**
 * Neovim-compatible pending line base: "session:window (name) [state] context".
 * The timestamp goes at END of line: nvim's parser greedily matches the last
 * ":<digits><space>", and "HH:MM" at EOL has no trailing space, so the match
 * still lands on session:window. Never append text after the timestamp.
 */
function pendingBaseLine(loc: TmuxLocation, state: State, context: string): string {
	const name = sanitize(loc.windowName, WINDOW_NAME_LENGTH);
	return `${loc.session}:${loc.window} (${name}) [${STATE_LABELS[state]}] ${context}`;
}

function pendingLine(loc: TmuxLocation, state: State, context: string): string {
	return `${pendingBaseLine(loc, state, context)} (added ${timestamp()})`;
}

function isPopupActive(): boolean {
	let pid: number;
	try {
		pid = Number(readFileSync(LOCK_FILE, "utf8").trim());
	} catch {
		return false;
	}
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0); // signal 0: liveness check only
		return true;
	} catch (err) {
		// EPERM: process exists but is owned by someone else — still alive.
		return (err as NodeJS.ErrnoException).code === "EPERM";
	}
}

function appendPending(loc: TmuxLocation, state: State, context: string): void {
	mkdirSync(DATA_DIR, { recursive: true });
	appendFileSync(PENDING_FILE, `${pendingLine(loc, state, context)}\n`);
}

/** Fire-and-forget macOS alert (display alert blocks until clicked; detached). */
function macosAlert(message: string): void {
	const escaped = message.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
	const child = spawn(
		"osascript",
		["-e", `display alert "Pi" message "${escaped}"`],
		{ detached: true, stdio: "ignore" },
	);
	child.unref();
	child.on("error", () => {});
}

/**
 * Clickable Notification Center banner via terminal-notifier: clicking
 * activates WezTerm AND runs tmux switch-client to the session/window.
 * The -execute command runs with launchd's minimal PATH on click, so tmux's
 * absolute path (resolved at send time) is embedded literally.
 * Fire-and-forget.
 */
function macosClickableNotify(
	notifierPath: string,
	tmuxPath: string,
	label: string,
	context: string,
	loc: TmuxLocation,
): void {
	const target = `${loc.session}:${loc.window}`;
	const child = spawn(
		notifierPath,
		[
			"-title",
			`Pi — ${label}`,
			"-message",
			`${context} (${target})`,
			"-sound",
			NOTIFICATION_SOUND,
			"-activate",
			WEZTERM_BUNDLE_ID,
			"-execute",
			`${shellQuote(tmuxPath)} switch-client -t ${shellQuote(target)}`,
			"-group",
			`pi-${loc.session}-${loc.window}`,
		],
		{ detached: true, stdio: "ignore" },
	);
	child.unref();
	child.on("error", () => {});
}

// ---------- Extension ----------

export default function aiNotification(pi: ExtensionAPI) {
	// Per-run state, reset on agent_start.
	let lastOutcome: "completed" | "aborted" | "error" | undefined;
	let lastSnippet = "";
	let lastErrorMessage = "";
	let waitingOnPrompt = false;

	// Binary paths resolved once per session (PATH is stable within a session).
	const binCache = new Map<string, string | null>();
	async function resolveBin(name: string): Promise<string | null> {
		const cached = binCache.get(name);
		if (cached !== undefined) return cached;
		let path: string | null = null;
		try {
			const result = await pi.exec(
				"/bin/sh",
				["-c", `command -v ${name}`],
				{ timeout: EXEC_TIMEOUT_MS },
			);
			const trimmed = result.stdout.trim();
			if (result.code === 0 && trimmed) path = trimmed;
		} catch {
			// fall through to null
		}
		binCache.set(name, path);
		return path;
	}

	async function resolveLocation(): Promise<TmuxLocation | undefined> {
		const pane = process.env.TMUX_PANE;
		if (!pane) return undefined;
		// The format string contains literal tab characters; tmux passes them through.
		const result = await pi.exec(
			"tmux",
			[
				"display-message",
				"-t",
				pane,
				"-p",
				"#{session_name}\t#{window_index}\t#{window_name}",
			],
			{ timeout: EXEC_TIMEOUT_MS },
		);
		if (result.code !== 0) return undefined;
		const parts = result.stdout.replace(/\n$/, "").split("\t");
		if (parts.length < 3 || !parts[0] || !parts[1]) return undefined;
		return {
			session: parts[0],
			window: parts[1],
			windowName: parts.slice(2).join("\t"),
		};
	}

	interface ActiveClient {
		name: string;
		/** Pane the client is currently viewing (its session's active pane). */
		paneId: string;
	}

	async function activeClient(): Promise<ActiveClient | undefined> {
		const result = await pi.exec(
			"tmux",
			[
				"list-clients",
				"-F",
				"#{client_activity}\t#{client_name}\t#{pane_id}",
			],
			{ timeout: EXEC_TIMEOUT_MS },
		);
		if (result.code !== 0) return undefined;
		let best: { activity: number; name: string; paneId: string } | undefined;
		for (const line of result.stdout.split("\n")) {
			const parts = line.split("\t");
			if (parts.length < 3) continue;
			const activity = Number(parts[0]);
			if (!Number.isFinite(activity) || !parts[1]) continue;
			if (!best || activity > best.activity) {
				best = { activity, name: parts[1], paneId: parts[2] };
			}
		}
		return best ? { name: best.name, paneId: best.paneId } : undefined;
	}

	async function isTerminalFocused(): Promise<boolean> {
		try {
			const result = await pi.exec(
				"osascript",
				[
					"-e",
					'tell application "System Events" to get name of first application process whose frontmost is true',
				],
				{ timeout: EXEC_TIMEOUT_MS },
			);
			return result.code === 0 && result.stdout.trim() === TERMINAL_PROCESS;
		} catch {
			return false;
		}
	}

	/**
	 * Launch the fzf popup on the given client, detached. The tmux client
	 * process lives until the popup closes; its pid is the lock, removed on
	 * exit. Yes jumps, No records to pending, Dismiss (or Esc) does nothing.
	 */
	function spawnPopup(
		loc: TmuxLocation,
		client: string,
		state: State,
		context: string,
	): void {
		const label = STATE_LABELS[state];
		const target = `${loc.session}:${loc.window}`;
		const prompt = `Pi ${label} — return to ${target}? `;
		let fzf = `printf 'Yes\\nNo\\nDismiss' | fzf --prompt=${shellQuote(prompt)} --no-info --reverse`;
		if (context) fzf += ` --header=${shellQuote(context)}`;
		const line = pendingBaseLine(loc, state, context);
		const popupCmd = [
			`CHOICE=$(${fzf}) || true`,
			`if [ "$CHOICE" = "Yes" ]; then tmux switch-client -c ${shellQuote(client)} -t ${shellQuote(target)};`,
			// Stamp at click time, not popup-launch time — the popup may sit open.
			`elif [ "$CHOICE" = "No" ]; then printf '%s (added %s)\\n' ${shellQuote(line)} "$(date '+%Y-%m-%d %H:%M')" >> ${shellQuote(PENDING_FILE)}; fi`,
		].join("\n");

		log("launching popup:", popupCmd);
		const child = spawn(
			"tmux",
			[
				"display-popup",
				"-c",
				client,
				"-w",
				String(POPUP_WIDTH),
				"-h",
				String(POPUP_HEIGHT),
				"-E",
				popupCmd,
			],
			{ detached: true, stdio: "ignore" },
		);
		child.unref();
		const pid = child.pid;
		if (!pid) return;
		try {
			mkdirSync(DATA_DIR, { recursive: true });
			writeFileSync(LOCK_FILE, String(pid));
		} catch (err) {
			log("failed to write lock:", err);
		}
		const cleanup = () => {
			try {
				if (readFileSync(LOCK_FILE, "utf8").trim() === String(pid)) {
					unlinkSync(LOCK_FILE);
				}
			} catch {
				// lock already gone or replaced — leave it alone
			}
		};
		child.on("exit", cleanup);
		child.on("error", cleanup);
	}

	/**
	 * Classify-and-dispatch. Fire-and-forget from event handlers: only awaits
	 * short tmux/osascript queries, never the popup itself. Never throws.
	 */
	async function notify(
		state: State,
		detail: string,
		ctx: ExtensionContext,
	): Promise<void> {
		if (!ENABLED_STATES.has(state)) return;
		if (ctx.mode !== "tui") return;
		log("notify:", state, detail);
		if (!process.env.TMUX || !process.env.TMUX_PANE) {
			log("not in tmux, skipping");
			return;
		}
		try {
			const loc = await resolveLocation();
			if (!loc) return;
			const client = await activeClient();
			if (!client) {
				log("no active tmux client, skipping");
				return;
			}
			const focused = await isTerminalFocused();
			if (focused && client.paneId === process.env.TMUX_PANE) {
				// Terminal is frontmost AND the active client is already viewing
				// this exact pane — the user is looking right at it. No popup,
				// no banner, no pending entry needed.
				log("user is viewing this pane, skipping");
				return;
			}
			const sessionLabel =
				ctx.sessionManager.getSessionName() ?? basename(ctx.cwd);
			const context = sanitize(
				[sessionLabel, detail].filter(Boolean).join(" — "),
				CONTEXT_LENGTH,
			);
			const label = STATE_LABELS[state];
			log("dispatch:", state, context, `${loc.session}:${loc.window}`);

			const notifierPath = await resolveBin("terminal-notifier");
			const tmuxPath = notifierPath ? await resolveBin("tmux") : null;
			const canClick = notifierPath !== null && tmuxPath !== null;

			if (isPopupActive()) {
				appendPending(loc, state, context);
				if (!focused && canClick) {
					macosClickableNotify(notifierPath!, tmuxPath!, label, context, loc);
				} else {
					macosAlert(
						`Pi ${label} — added to pending list (${loc.session}:${loc.window})`,
					);
				}
				return;
			}

			if (!focused && canClick) {
				// Away from the terminal: one clickable notification instead of a
				// popup — click lands directly in the right session/window.
				macosClickableNotify(notifierPath!, tmuxPath!, label, context, loc);
				return;
			}

			spawnPopup(loc, client.name, state, context);
			if (!focused) {
				// terminal-notifier unavailable: legacy fallback (popup + modal alert).
				macosAlert(
					`Pi ${label}: ${context} (${loc.session}:${loc.window})`,
				);
			}
		} catch (err) {
			log("notify failed:", err);
		}
	}

	// ---------- Event wiring ----------

	pi.on("agent_start", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		lastOutcome = undefined;
		lastSnippet = "";
		lastErrorMessage = "";
	});

	pi.on("agent_end", (event, ctx) => {
		if (ctx.mode !== "tui") return;
		// Scan backwards for the latest assistant text and the latest error.
		for (let i = event.messages.length - 1; i >= 0; i--) {
			const message = event.messages[i];
			if (message.role !== "assistant") continue;
			if (!lastSnippet) {
				const text = message.content
					.flatMap((block) => (block.type === "text" ? [block.text] : []))
					.join(" ");
				if (text.trim()) lastSnippet = sanitize(text, SNIPPET_LENGTH);
			}
			if (!lastErrorMessage && message.stopReason === "error" && message.errorMessage) {
				lastErrorMessage = sanitize(message.errorMessage, SNIPPET_LENGTH);
			}
			if (lastSnippet && lastErrorMessage) break;
		}
	});

	pi.on("agent_before_settle", (event, ctx) => {
		if (ctx.mode !== "tui") return;
		lastOutcome = event.outcome;
	});

	pi.on("agent_settled", (event, ctx) => {
		if (ctx.mode !== "tui") return;
		if (event.aborted) return; // user pressed Esc — they're already here
		if (lastOutcome === "error") {
			void notify("error", lastErrorMessage || "run ended with an error", ctx);
		} else {
			void notify("done", lastSnippet, ctx);
		}
		lastOutcome = undefined;
	});

	pi.on("ui_prompt_start", (event, ctx) => {
		if (ctx.mode !== "tui") return;
		// Idle means the prompt was opened by the user (e.g. a slash-command
		// picker like /usage), not by the agent asking a question mid-run.
		// The user is already interacting — nothing to notify about.
		if (ctx.isIdle()) return;
		if (waitingOnPrompt) return; // nested prompts coalesce into one span
		waitingOnPrompt = true;
		const state: State = event.kind === "confirm" ? "approval" : "question";
		void notify(state, event.title ?? "", ctx);
	});

	pi.on("ui_prompt_end", (_event, ctx) => {
		if (ctx.mode !== "tui") return;
		waitingOnPrompt = false;
	});
}