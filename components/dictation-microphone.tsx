"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MenuShell } from "@/components/menu-shell";
import { useInteractionLayers } from "@/components/interaction-layers";
import { Hint } from "@/components/ui/hint";
import { SettingsMenuTrigger, SettingsRow } from "@/components/settings/controls";
import { SearchMenuList } from "@/components/settings/search-menu-list";
import { useDictationActive } from "@/components/dictation-state";
import { useDictationLanguage } from "@/components/dictation-preference";
import { listAudioInputs, type AudioInputDevice } from "@/components/dictation-devices";

type DictationPreference = ReturnType<typeof useDictationLanguage>;

interface MicrophoneOption {
	id: string;
	value: string | null;
	label: string;
	disconnected: boolean;
}

const SYSTEM_DEFAULT_OPTION: MicrophoneOption = {
	id: "system-default",
	value: null,
	label: "System default",
	disconnected: false,
};

function optionId(label: string): string {
	return `device-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "mic"}`;
}

export function DictationMicrophoneSetting() {
	const preference = useDictationLanguage();
	const active = useDictationActive();
	return <SettingsRow label="Microphone" testid="row-dictation-microphone" dimmed={active}>
		<DictationMicrophonePicker preference={preference} disabled={active} />
	</SettingsRow>;
}

function DictationMicrophonePicker({ preference, disabled }: {
	preference: DictationPreference;
	disabled: boolean;
}) {
	const { language, section, saving, error, load, savePatch } = preference;
	const inputDevice = section?.inputDevice;
	const [open, setOpen] = useState(false);
	const [devices, setDevices] = useState<AudioInputDevice[]>([]);
	const [devicesLoaded, setDevicesLoaded] = useState(false);
	const [deviceError, setDeviceError] = useState<string | null>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const interactions = useInteractionLayers();

	const refreshDevices = useCallback(async (requestPermissionIfNeeded: boolean) => {
		try {
			const next = await listAudioInputs(undefined, { requestPermissionIfNeeded });
			setDevices(next);
			setDevicesLoaded(true);
			setDeviceError(null);
		} catch (e) {
			setDevicesLoaded(true);
			const err = e as { name?: string };
			setDeviceError(
				err?.name === "NotAllowedError" || err?.name === "SecurityError"
					? "Microphone permission denied."
					: "Could not read audio input devices.",
			);
		}
	}, []);

	useEffect(() => {
		void refreshDevices(false);
		const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
		if (!md?.addEventListener) return;
		const onChange = () => { void refreshDevices(false); };
		md.addEventListener("devicechange", onChange);
		return () => { md.removeEventListener("devicechange", onChange); };
	}, [refreshDevices]);

	useEffect(() => { if (disabled) setOpen(false); }, [disabled]);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			const popup = interactions.getTopLayer();
			if (popup?.kind !== "popup" || popup.anchorRef?.current !== triggerRef.current || !interactions.isElementEligible(popup.rootRef.current)) return;
			const target = event.target as Element;
			if (target instanceof Element && target.closest('[data-testid="dictation-microphone-menu"]')) return;
			if (!triggerRef.current?.contains(target)) setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [open, interactions]);

	const items = useMemo<MicrophoneOption[]>(() => {
		const list: MicrophoneOption[] = [SYSTEM_DEFAULT_OPTION];
		const connected = new Set(devices.map((d) => d.label));
		if (inputDevice && devicesLoaded && !connected.has(inputDevice)) {
			list.push({ id: optionId(inputDevice), value: inputDevice, label: inputDevice, disconnected: true });
		}
		for (const device of devices) {
			list.push({ id: optionId(device.label), value: device.label, label: device.label, disconnected: false });
		}
		return list;
	}, [devices, devicesLoaded, inputDevice]);

	const selectedDisconnected = Boolean(
		inputDevice && devicesLoaded && !devices.some((d) => d.label === inputDevice),
	);
	const displayLabel = language === undefined
		? "—"
		: inputDevice === null || inputDevice === undefined
			? "System default"
			: selectedDisconnected
				? `${inputDevice} (disconnected)`
				: inputDevice;

	const pick = async (value: string | null) => {
		if (disabled || saving || language === undefined) return;
		if (await savePatch({ inputDevice: value })) {
			setOpen(false);
			if (interactions.isElementEligible(triggerRef.current) || interactions.isPopupOrigin(triggerRef.current)) triggerRef.current?.focus();
		}
	};

	const combinedError = deviceError ?? error;

	return <>
		<Hint label={combinedError ?? `Dictation microphone: ${displayLabel}`} side="top">
			<SettingsMenuTrigger
				ref={triggerRef}
				value={displayLabel}
				data-testid="dictation-microphone"
				aria-label={`Dictation microphone: ${displayLabel}`}
				aria-expanded={open && !disabled}
				disabled={disabled || saving}
				onClick={() => {
					const nextOpen = !open;
					setOpen(nextOpen);
					if (nextOpen) {
						void refreshDevices(true);
						if (language === undefined) void load().catch(() => {});
					}
				}}
				className="min-w-20 max-w-[65%]"
			/>
		</Hint>
		{open && !disabled && <MenuShell
			anchorRef={triggerRef}
			testid="dictation-microphone-menu"
			onClose={(reason) => { setOpen(false); if (reason === "escape") triggerRef.current?.focus(); return "closed"; }}
			preferredSide="down"
			menuClass="flex w-72 max-w-[calc(100vw-1rem)] flex-col rounded-xl border border-border bg-card p-2 text-xs shadow-xl"
		>
			<div onKeyDown={(event) => {
				if (event.key === "Enter") {
					if (event.target instanceof HTMLInputElement) event.preventDefault();
					event.stopPropagation();
				}
			}}>
				{combinedError && <div role="alert" className="mb-1.5 text-destructive">{combinedError}</div>}
				<SearchMenuList
					items={items}
					itemKey={(item) => item.value ?? "__default__"}
					searchTerms={(item) => [item.label]}
					isSelected={(item) => item.value === (inputDevice ?? null)}
					onPick={(item) => { void pick(item.value); }}
					disabled={saving || language === undefined}
					searchTestid="dictation-microphone-search"
					listTestid="dictation-microphone-list"
					optionTestid={(item) => `dictation-microphone-${item.id}`}
					ariaLabel="Search microphones"
					placeholder="Search microphones…"
					empty="No microphones match."
					renderItem={(item) => (
						<span className="flex w-full items-center justify-between gap-2 text-card-foreground">
							<span className="truncate">{item.label}</span>
							{item.disconnected && <span className="shrink-0 text-[10px] text-muted-foreground">disconnected</span>}
						</span>
					)}
				/>
			</div>
		</MenuShell>}
	</>;
}
