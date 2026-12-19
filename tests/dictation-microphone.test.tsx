import React, { act } from "react";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { parseHTML } from "linkedom";
import { extractAudioInputs, listAudioInputs, resolveAudioInputDeviceId } from "../components/dictation-devices.ts";
import { setDictationActive } from "../components/dictation-state.ts";
import { notifySettingsSaved } from "../components/settings-signal.ts";
import { useDictation, type Dictation } from "../components/dictation.tsx";
import { InteractionLayersProvider, useInteractionLayers, type InteractionLayersController } from "../components/interaction-layers.tsx";
import type { UserSettings } from "../src/core/index.ts";

let interactionController: InteractionLayersController | undefined;
function InteractionFixture({ children }: { children: React.ReactNode }) { interactionController = useInteractionLayers(); return children; }
function WithLayers({ children }: { children: React.ReactNode }) { return <InteractionLayersProvider><InteractionFixture>{children}</InteractionFixture></InteractionLayersProvider>; }

function fakeDevice(kind: MediaDeviceKind, deviceId: string, label: string): MediaDeviceInfo {
	return { kind, deviceId, label, groupId: "", toJSON() { return { kind, deviceId, label, groupId: "" }; } };
}

test("extractAudioInputs filters virtual aliases, non-audioinput entries, blanks, and duplicates", () => {
	const devices = [
		fakeDevice("audioinput", "default", "Default - MacBook Pro Microphone"),
		fakeDevice("audioinput", "communications", "Communications - MacBook Pro Microphone"),
		fakeDevice("audioinput", "hw-1", "MacBook Pro Microphone"),
		fakeDevice("audioinput", "hw-2", "Rode NT-USB"),
		fakeDevice("audioinput", "hw-3", "Rode NT-USB"),
		fakeDevice("audioinput", "hw-4", "   "),
		fakeDevice("audiooutput", "out-1", "MacBook Pro Speakers"),
		fakeDevice("videoinput", "cam-1", "FaceTime HD Camera"),
	];
	assert.deepEqual(extractAudioInputs(devices), [
		{ deviceId: "hw-1", label: "MacBook Pro Microphone" },
		{ deviceId: "hw-2", label: "Rode NT-USB" },
	]);
});

test("listAudioInputs probes permission once when labels are hidden and requested", async () => {
	let granted = false;
	let stops = 0;
	const md = {
		enumerateDevices: async () => granted
			? [fakeDevice("audioinput", "hw-2", "Rode NT-USB")]
			: [fakeDevice("audioinput", "", "")],
		getUserMedia: async () => {
			granted = true;
			return { getTracks: () => [{ stop() { stops++; } }] } as unknown as MediaStream;
		},
	} as unknown as MediaDevices;

	assert.deepEqual(await listAudioInputs(md, { requestPermissionIfNeeded: false }), []);
	assert.equal(stops, 0);
	assert.deepEqual(await listAudioInputs(md, { requestPermissionIfNeeded: true }), [
		{ deviceId: "hw-2", label: "Rode NT-USB" },
	]);
	assert.equal(stops, 1);
	assert.equal(await resolveAudioInputDeviceId("Rode NT-USB", md), "hw-2");
	assert.equal(await resolveAudioInputDeviceId("Missing Mic", md), null);
});

let dispose: (() => Promise<void>) | undefined;
let restore: (() => void) | undefined;

afterEach(async () => {
	await dispose?.();
	restore?.();
	dispose = undefined;
	restore = undefined;
	interactionController = undefined;
});

test("DictationMicrophoneSetting lists devices, saves choice, and marks disconnected mics", async () => {
	const { window: win, document: doc } = parseHTML("<html><body><div id='root'></div></body></html>");
	let active: Element = doc.body;
	Object.defineProperty(doc, "activeElement", { get: () => active });
	Object.assign(win, { innerWidth: 1280, innerHeight: 900 });
	win.HTMLElement.prototype.focus = function () { active = this; };
	win.HTMLElement.prototype.scrollIntoView = () => {};
	win.HTMLElement.prototype.getBoundingClientRect = () => ({ top: 200, bottom: 230, left: 400, right: 500, width: 100, height: 30, x: 400, y: 200, toJSON() {} });

	const changes = new win.EventTarget();
	const devices = [
		fakeDevice("audioinput", "default", "Default - MacBook Pro Microphone"),
		fakeDevice("audioinput", "hw-1", "MacBook Pro Microphone"),
		fakeDevice("audioinput", "hw-2", "Rode NT-USB"),
	];
	const state = {
		record: { version: 1, dictation: { language: "ru" } } as UserSettings,
		writes: [] as unknown[],
	};
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, value] of Object.entries({
		React, window: win, document: doc, Element: win.Element, HTMLElement: win.HTMLElement,
		HTMLInputElement: win.HTMLInputElement, Event: win.Event, CustomEvent: win.CustomEvent,
		IS_REACT_ACT_ENVIRONMENT: true,
		ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
		requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0),
		cancelAnimationFrame: clearTimeout,
		navigator: {
			userAgent: "",
			platform: "",
			mediaDevices: {
				enumerateDevices: async () => devices,
				addEventListener: changes.addEventListener.bind(changes),
				removeEventListener: changes.removeEventListener.bind(changes),
			},
		},
		fetch: async (url: string, init?: RequestInit) => {
			if (url === "/api/settings") return Response.json({ settings: state.record });
			assert.equal(url, "/api/settings/dictation");
			const body = JSON.parse(init!.body as string);
			state.writes.push(body);
			state.record = { ...state.record, dictation: body };
			return Response.json({ settings: state.record });
		},
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
	}
	restore = () => {
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};

	const { createRoot } = await import("react-dom/client");
	const { DictationMicrophoneSetting } = await import("../components/dictation-microphone.tsx");
	const root = createRoot(doc.getElementById("root")!);
	dispose = async () => { await act(async () => { setDictationActive(false); root.unmount(); }); };

	await act(async () => { root.render(<WithLayers><DictationMicrophoneSetting /></WithLayers>); });
	await act(async () => { notifySettingsSaved("dictation"); });

	const trigger = () => doc.querySelector<HTMLButtonElement>('[data-testid="dictation-microphone"]')!;
	assert.match(trigger().textContent!, /System default/);

	await act(async () => { trigger().click(); });
	const options = [...doc.querySelectorAll<HTMLButtonElement>('[data-testid="dictation-microphone-list"] button')];
	assert.deepEqual(options.map((o) => o.textContent), ["System default", "MacBook Pro Microphone", "Rode NT-USB"]);

	await act(async () => { options[2]!.click(); });
	assert.deepEqual(state.writes, [{ language: "ru", inputDevice: "Rode NT-USB" }]);
	assert.match(trigger().textContent!, /Rode NT-USB/);
	devices.pop();
	await act(async () => { changes.dispatchEvent(new win.Event("devicechange")); });
	assert.match(trigger().textContent!, /Rode NT-USB .*disconnected/);
});

test("useDictation uses exact deviceId for saved mic and errors without recording when unplugged", async () => {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	class Socket extends EventTarget {
		static OPEN = 1;
		readyState = 1;
		static count = 0;
		constructor() { super(); Socket.count++; }
		send(message: string) {
			if (message.includes("CloseStream")) queueMicrotask(() => this.dispatchEvent(Object.assign(new Event("close"), { code: 1000 })));
		}
		close() {}
	}
	class AudioGraph {
		state = "running";
		destination = {};
		audioWorklet = { addModule: async () => {} };
		createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
	}
	class Worklet { port = {}; connect() {} disconnect() {} }

	let connectedDevices: MediaDeviceInfo[] = [
		fakeDevice("audioinput", "hw-1", "MacBook Pro Microphone"),
		fakeDevice("audioinput", "hw-ext", "Rode NT-USB"),
	];
	const track = Object.assign(new EventTarget(), { stop() {} });
	const constraintsSeen: MediaStreamConstraints[] = [];
	const record: UserSettings = { version: 1, dictation: { language: "ru", inputDevice: "Rode NT-USB" } };

	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [name, value] of Object.entries({
		React, window: dom.window, document: dom.document, CustomEvent: dom.window.CustomEvent,
		WebSocket: Socket, AudioContext: AudioGraph, AudioWorkletNode: Worklet,
		IS_REACT_ACT_ENVIRONMENT: true,
		navigator: {
			userAgent: "",
			platform: "",
			mediaDevices: {
				enumerateDevices: async () => connectedDevices,
				getUserMedia: async (constraints: MediaStreamConstraints) => {
					constraintsSeen.push(constraints);
					return { getTracks: () => [track] };
				},
			},
		},
		fetch: async (url: string) => {
			if (url === "/api/stt/token") return Response.json({ token: "test-token" });
			if (url === "/api/settings") return Response.json({ settings: record, dictationEngine: "deepgram" });
			throw new Error(`Unexpected fetch: ${url}`);
		},
	})) {
		previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
		Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
	}
	restore = () => {
		for (const [name, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, name, descriptor);
			else delete (globalThis as Record<string, unknown>)[name];
		}
	};

	const { createRoot } = await import("react-dom/client");
	let handle!: Dictation;
	function Harness() {
		handle = useDictation({ append: () => {} });
		return null;
	}
	const root = createRoot(dom.document.getElementById("root")!);
	dispose = async () => { await act(async () => { root.unmount(); }); };

	await act(async () => { root.render(<Harness />); });
	await act(async () => { notifySettingsSaved("dictation"); });

	// 1. Connected: requests exact deviceId for Rode NT-USB
	await act(async () => { handle.toggle(); });
	assert.equal(constraintsSeen.length, 1);
	assert.deepEqual((constraintsSeen[0]!.audio as MediaTrackConstraints).deviceId, { exact: "hw-ext" });
	await act(async () => { track.dispatchEvent(new Event("ended")); });
	assert.equal(handle.phase, "idle");
	assert.match(handle.error ?? "", /Rode NT-USB.*not connected/);

	// 2. Disconnected: shows error and does NOT call getUserMedia or open Deepgram WebSocket
	connectedDevices = [fakeDevice("audioinput", "hw-1", "MacBook Pro Microphone")];
	const socketsBefore = Socket.count;
	await act(async () => { handle.toggle(); });
	assert.equal(constraintsSeen.length, 1, "must not fall back to default mic");
	assert.equal(Socket.count, socketsBefore, "must not open Deepgram socket when mic is missing");
	assert.match(handle.error ?? "", /Rode NT-USB.*not connected/);
	assert.equal(handle.phase, "idle");
});
