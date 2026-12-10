import { useEffect, useRef, useState } from "react";
import {
  type CameraChoice, type Config, CAMERA_REFRESH, cameraKeySaved, connectCamera, forgetCamera, listCameras,
} from "./config";
import { Card, Row, Select, SubRow, Toggle } from "./controls";
import type { Texts } from "./i18n";

/** What connecting or listing ended with: a code from the native side. */
type Status = "" | "connecting" | "connected" | string;

/** The camera card in the Dock, from a UniFi Protect console. The API key is
 * typed here and handed to Windows Credential Manager; it never comes back. */
export function CameraSettings({ config, texts: t, locale, onChange }: {
  config: Config; texts: Texts; locale: string; onChange: (patch: Partial<Config>) => void;
}) {
  const on = !!config.dockCamera;
  const [address, setAddress] = useState(config.cameraConsole ?? "");
  const [key, setKey] = useState("");
  const [keySaved, setKeySaved] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [status, setStatus] = useState<Status>("");
  const [version, setVersion] = useState("");
  const [renewed, setRenewed] = useState(false);
  const [cameras, setCameras] = useState<CameraChoice[]>([]);
  const mounted = useRef(true);
  const generation = useRef(0);
  /** The console and certificate the shown list came from. */
  const listedFrom = useRef("");
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    mounted.current = true;
    void cameraKeySaved().then((saved) => { if (mounted.current) setKeySaved(saved); }).catch(() => { });
    return () => { mounted.current = false; };
  }, []);

  // The list of cameras, from the console as trusted, each time the card
  // shows; not again right after Connect, which brought the list with it.
  const connected = on && !!config.cameraConsole && !!config.cameraCertificate;
  useEffect(() => {
    if (!connected || !config.cameraConsole || !config.cameraCertificate) return;
    const from = `${config.cameraConsole} ${config.cameraCertificate}`;
    if (listedFrom.current === from) return;
    listedFrom.current = from;
    const expected = ++generation.current;
    void listCameras(config.cameraConsole, config.cameraCertificate).then((list) => {
      if (mounted.current && generation.current === expected) setCameras(list);
    }).catch((code: unknown) => {
      if (mounted.current && generation.current === expected) setStatus(typeof code === "string" ? code : "unexpected");
    });
  }, [connected, config.cameraConsole, config.cameraCertificate]);

  const typing = !keySaved || replacing;
  const ready = address.trim() !== "" && (!typing || key.trim() !== "") && status !== "connecting";
  function connect() {
    if (!ready) return;
    const expected = ++generation.current;
    setStatus("connecting");
    setRenewed(false);
    connectCamera(address.trim(), typing ? key.trim() : null).then((found) => {
      if (!mounted.current || generation.current !== expected) return;
      setRenewed(!!config.cameraCertificate && config.cameraConsole === found.console
        && config.cameraCertificate !== found.certificate);
      setCameras(found.cameras);
      setVersion(found.version);
      setStatus("connected");
      setKeySaved(true);
      setReplacing(false);
      setKey("");
      setAddress(found.console);
      listedFrom.current = `${found.console} ${found.certificate}`;
      // Keep the camera chosen before, or take the first one that is on.
      const kept = found.cameras.find((camera) => camera.id === config.cameraId)
        ?? found.cameras.find((camera) => camera.online) ?? found.cameras[0];
      change.current({
        cameraConsole: found.console,
        cameraCertificate: found.certificate,
        cameraId: kept?.id ?? null,
        cameraName: kept?.name ?? null,
      });
    }).catch((code: unknown) => {
      if (mounted.current && generation.current === expected) setStatus(typeof code === "string" ? code : "unexpected");
    });
  }

  function forget() {
    const expected = ++generation.current;
    void forgetCamera().then(() => {
      if (!mounted.current || generation.current !== expected) return;
      setKeySaved(false);
      setReplacing(false);
      setCameras([]);
      setStatus("");
      setVersion("");
      setRenewed(false);
      listedFrom.current = "";
      change.current({ cameraConsole: null, cameraCertificate: null, cameraId: null, cameraName: null });
    }).catch(() => { if (mounted.current) setStatus("keyStore"); });
  }

  const message = status === "connecting" ? t.cameraConnecting
    : status === "connected" ? [t.cameraConnected.replace("{version}", version), renewed ? t.cameraCertificateRenewed : ""].filter(Boolean).join(" ")
      : status === "" ? ""
        : ({
          offline: t.cameraErrorOffline,
          unauthorized: t.cameraErrorKey,
          key: t.cameraErrorKeyFormat,
          keyNeeded: t.cameraErrorKeyNeeded,
          notFound: t.cameraErrorApi,
          certificate: t.cameraErrorCertificate,
          address: t.cameraErrorAddress,
          keyStore: t.cameraErrorKeyStore,
        } as Record<string, string>)[status] ?? t.cameraErrorUnexpected;

  // The camera chosen before stays listed while the list loads.
  const listed = config.cameraId && !cameras.some((camera) => camera.id === config.cameraId)
    ? [...cameras, { id: config.cameraId, name: config.cameraName ?? config.cameraId, online: true }]
    : cameras;
  const seconds = config.cameraRefreshSeconds ?? 30;
  const offered: readonly number[] = CAMERA_REFRESH.choices;
  const choices = offered.includes(seconds) ? offered : [...offered, seconds].sort((a, b) => a - b);
  const certificate = config.cameraCertificate?.toUpperCase().match(/../g) ?? [];

  return <Card title={t.camera}>
    <Row label={t.dockCamera} hint={t.dockCameraHint}>
      <Toggle label={t.dockCamera} checked={on} onChange={(dockCamera) => onChange({ dockCamera })} />
    </Row>
    <SubRow label={t.cameraConsole} hint={t.cameraConsoleHint} open={on} stacked>
      <form className="camera-connect" onSubmit={(event) => { event.preventDefault(); connect(); }}>
        <input className="text-input" dir="ltr" spellCheck={false} autoComplete="off" maxLength={260}
          aria-label={t.cameraAddress} placeholder="192.168.1.1" value={address}
          onChange={(event) => { setAddress(event.target.value); setStatus(""); }} />
        {typing
          ? <input className="text-input" type="password" dir="ltr" spellCheck={false} autoComplete="off" maxLength={512}
            aria-label={t.cameraKey} placeholder={t.cameraKey} value={key}
            onChange={(event) => { setKey(event.target.value); setStatus(""); }} />
          : <button type="button" className="push" onClick={() => setReplacing(true)}>{t.cameraKeyReplace}</button>}
        <button type="submit" className="push" disabled={!ready}>
          {status === "connecting" ? t.cameraConnecting : t.cameraConnect}
        </button>
      </form>
      <div role="status" className="row-hint" aria-live="polite">
        {message || (keySaved && !replacing ? t.cameraKeySaved : "")}
      </div>
    </SubRow>
    <SubRow label={t.cameraChoice} hint={t.cameraChoiceHint} open={on && listed.length > 0}>
      <Select label={t.cameraChoice} value={config.cameraId ?? ""} placeholder={t.cameraChoose}
        options={listed.map((camera) => ({
          value: camera.id,
          label: camera.online ? camera.name : `${camera.name} (${t.cameraOffline})`,
        }))}
        onChange={(id) => onChange({ cameraId: id, cameraName: listed.find((camera) => camera.id === id)?.name ?? null })} />
    </SubRow>
    <SubRow label={t.cameraRefresh} hint={t.cameraRefreshHint} open={on}>
      <Select label={t.cameraRefresh} value={String(seconds)}
        options={choices.map((value) => ({ value: String(value), label: duration(value, locale) }))}
        onChange={(value) => onChange({ cameraRefreshSeconds: Number(value) })} />
    </SubRow>
    <SubRow label={t.cameraForget}
      hint={certificate.length === 32
        ? `${t.cameraCertificate}: ${certificate.slice(0, 4).join(":")}…${certificate.slice(-4).join(":")}` : undefined}
      open={on && (keySaved || !!config.cameraConsole)}>
      <button type="button" className="push" onClick={forget}>{t.cameraForget}</button>
    </SubRow>
  </Card>;
}

/** "30 s" or "2 min", in the reader's language. */
function duration(seconds: number, locale: string) {
  const minutes = seconds >= 60 && seconds % 60 === 0;
  try {
    return new Intl.NumberFormat(locale, {
      style: "unit", unit: minutes ? "minute" : "second", unitDisplay: "short",
    }).format(minutes ? seconds / 60 : seconds);
  } catch {
    return minutes ? `${seconds / 60} min` : `${seconds} s`;
  }
}
