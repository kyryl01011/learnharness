"use client";

export interface AudioInputDevice {
	deviceId: string;
	label: string;
}

const VIRTUAL_DEVICE_IDS = new Set(["default", "communications"]);

/** Extract concrete audioinput devices with non-empty labels, excluding
 *  Chromium's virtual "default"/"communications" aliases (we represent
 *  System default explicitly as null). */
export function extractAudioInputs(devices: readonly MediaDeviceInfo[]): AudioInputDevice[] {
	const seen = new Set<string>();
	const result: AudioInputDevice[] = [];
	for (const device of devices) {
		if (device.kind !== "audioinput") continue;
		if (!device.deviceId || VIRTUAL_DEVICE_IDS.has(device.deviceId)) continue;
		const label = device.label.trim();
		if (!label || seen.has(label)) continue;
		seen.add(label);
		result.push({ deviceId: device.deviceId, label });
	}
	return result;
}

/** Whether enumerateDevices returned audioinput entries with hidden labels
 *  (typical before microphone permission is granted). */
export function hasUnlabeledAudioInputs(devices: readonly MediaDeviceInfo[]): boolean {
	return devices.some((d) => d.kind === "audioinput" && !d.label.trim());
}

/** List concrete audioinput devices. When `requestPermissionIfNeeded` is true
 *  and labels are hidden, briefly acquires and stops an audio stream to reveal
 *  device labels. */
export async function listAudioInputs(
	mediaDevices: MediaDevices | undefined = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined,
	{ requestPermissionIfNeeded = false }: { requestPermissionIfNeeded?: boolean } = {},
): Promise<AudioInputDevice[]> {
	if (!mediaDevices?.enumerateDevices) return [];
	let devices = await mediaDevices.enumerateDevices();
	if (requestPermissionIfNeeded && hasUnlabeledAudioInputs(devices) && mediaDevices.getUserMedia) {
		const probe = await mediaDevices.getUserMedia({ audio: true });
		for (const track of probe.getTracks()) track.stop();
		devices = await mediaDevices.enumerateDevices();
	}
	return extractAudioInputs(devices);
}

/** Resolve a saved microphone label to its current deviceId.
 *  Returns null if the device is not connected. */
export async function resolveAudioInputDeviceId(
	label: string,
	mediaDevices: MediaDevices | undefined = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined,
): Promise<string | null> {
	const devices = await listAudioInputs(mediaDevices, { requestPermissionIfNeeded: true });
	return devices.find((d) => d.label === label)?.deviceId ?? null;
}
