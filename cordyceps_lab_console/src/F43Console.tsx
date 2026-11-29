import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  Beaker,
  ClipboardCheck,
  AlertTriangle,
  QrCode,
  Thermometer,
  Droplets,
  Wind,
  Sun,
  Printer,
  Filter,
  FlaskConical,
  Disc,
  Flame,
  ShieldCheck,
  Database,
  RefreshCw,
  Search,
  ScanLine,
} from 'lucide-react';
import { apiUrl, readJson } from './api';
import './f43-console.css';

function usePersistentState<T>(key: string, initialValue: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = window.localStorage.getItem(`cml_f43_${key}`);
      return saved ? (JSON.parse(saved) as T) : initialValue;
    } catch {
      return initialValue;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(`cml_f43_${key}`, JSON.stringify(value));
    } catch {
      // Storage can be unavailable in private or embedded browser contexts.
    }
  }, [key, value]);

  return [value, setValue] as const;
}

function DeterministicQrSvg({ value, size = 92 }: { value: string; size?: number }) {
  const [src, setSrc] = useState('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, { width: size, margin: 1, errorCorrectionLevel: 'M' })
      .then((dataUrl) => {
        if (active) setSrc(dataUrl);
      })
      .catch(() => {
        if (active) setSrc('');
      });

    return () => {
      active = false;
    };
  }, [size, value]);

  return src ? (
    <img
      width={size}
      height={size}
      src={src}
      alt={`QR code for ${value}`}
      className="bg-white p-1 rounded border border-slate-300 shrink-0"
    />
  ) : (
    <div
      aria-label={`Generating QR code for ${value}`}
      className="bg-white border border-slate-300 rounded shrink-0 grid place-items-center text-slate-500 text-[9px]"
      style={{ width: size, height: size }}
    >
      QR
    </div>
  );
}

const SEED_CULTURE_MASTER_VOLUMES = [
  900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600, 3900, 4200, 4500, 4800,
];

const NAV_TABS = [
  { id: 'DASHBOARD', label: 'Overview', icon: Activity },
  { id: 'SOP_F43', label: 'Media scaling', icon: Beaker },
  { id: 'AGAR_LOG', label: 'Agar worksheet', icon: Disc },
  { id: 'LC_LOG', label: 'Liquid culture worksheet', icon: Filter },
  { id: 'AUTOCLAVE_INOC', label: 'Autoclave & inoculation', icon: Flame },
  { id: 'QR_ENV', label: 'Jar labels & quality events', icon: QrCode },
] as const;

type F43SectionId = (typeof NAV_TABS)[number]['id'];

const sampleBatchIds = new Set(['#AGAR-2026-1101', '#LC-2026-1101', '#MB-2026-1101', '#INOC-2026-1102']);
const isSampleBatchId = (value: string) => sampleBatchIds.has(value.trim().toUpperCase());

type Snapshot = {
  id: string;
  roomLocation: string | null;
  capturedAt: string;
  source: string;
  temperatureC: number | null;
  temperatureStatus: string;
  humidityRh: number | null;
  humidityStatus: string;
  co2Ppm: number | null;
  co2Status: string;
  lux: number | null;
  luxStatus: string;
};

const snapshotMetrics = [
  { label: 'Temperature', value: 'temperatureC', status: 'temperatureStatus', unit: '°C', Icon: Thermometer },
  { label: 'Humidity', value: 'humidityRh', status: 'humidityStatus', unit: '% RH', Icon: Droplets },
  { label: 'CO₂', value: 'co2Ppm', status: 'co2Status', unit: 'ppm', Icon: Wind },
  { label: 'Light', value: 'lux', status: 'luxStatus', unit: 'lx', Icon: Sun },
] as const;

type SnapshotMetric = (typeof snapshotMetrics)[number];

function snapshotReading(snapshot: Snapshot, metric: SnapshotMetric) {
  const value = snapshot[metric.value];
  if (value != null) return `${value} ${metric.unit}`;
  return snapshot[metric.status] === 'missing' ? 'Unmapped' : 'Unavailable';
}

function formatAuditDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}T/.test(value) ? new Date(value).toLocaleString() : value;
}

function optionalNumber(value: string, integer = false) {
  const number = Number(value);
  if (value === '' || !Number.isFinite(number)) return null;
  return Math.max(0, integer ? Math.floor(number) : number);
}

const createOpaqueQrId = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

export default function F43Console({ onReturnToLogbook }: { onReturnToLogbook: () => void }) {
  const [activeTab, setActiveTab] = useState<F43SectionId>('DASHBOARD');

  // SOP-CM-F43-V3 Calculator States
  const [customSeedVolMl, setCustomSeedVolMl] = usePersistentState<number>('seed-volume-ml', 1800);
  const [targetJarCount, setTargetJarCount] = usePersistentState<number>('target-jar-count', 144);
  const [fixLsfmTransposition, setFixLsfmTransposition] = usePersistentState<boolean>('fix-lsfm-transposition', true);
  const [lsfmOveragePct, setLsfmOveragePct] = usePersistentState<number>('lsfm-overage-pct', 10);

  // SOP-CML-PD-01 Agar States
  const [agarBatchId, setAgarBatchId] = usePersistentState('agar-batch-id', '');
  const [agarPrepDate, setAgarPrepDate] = usePersistentState('agar-prep-date', '');
  const [agarVolumeL, setAgarVolumeL] = usePersistentState('agar-volume-liters', 1.0);
  const [agarAntibiotic, setAgarAntibiotic] = usePersistentState<'None' | 'Chloramphenicol' | 'Gentamicin'>('agar-antibiotic', 'None');
  const [agarPlateSize, setAgarPlateSize] = usePersistentState<'90mm' | '60mm'>('agar-plate-size', '90mm');
  const [agarYieldPlates, setAgarYieldPlates] = usePersistentState<number | null>('agar-yield-plates', null);
  const [agarGenRef, setAgarGenRef] = usePersistentState('agar-generation-ref', '');
  const [agarSourceId, setAgarSourceId] = usePersistentState('agar-source-id', '');

  // SOP-CML-LC-01 Liquid Culture States
  const [lcBatchId, setLcBatchId] = usePersistentState('lc-batch-id', '')
  const [lcSourceAgar, setLcSourceAgar] = usePersistentState('lc-source-agar', '');
  const [lcPrepDate, setLcPrepDate] = usePersistentState('lc-prep-date', '');
  const [lcFlaskCount, setLcFlaskCount] = usePersistentState<number | null>('lc-flask-count', null);
  const [lcActualPh, setLcActualPh] = usePersistentState<number | null>('lc-actual-ph', null);
  const [lcRpm, setLcRpm] = usePersistentState<number | null>('lc-rpm', null);
  const [ss304SieveVerified, setSs304SieveVerified] = usePersistentState('ss304-sieve-verified', false);
  const [verifiedLcBatch, setVerifiedLcBatch] = usePersistentState('ss304-verified-lc-batch', '');
  const [sieveMicron, setSieveMicron] = usePersistentState('sieve-micron', 500);

  // SOP-CML-LOG-02 Daily Autoclave & Morning Inoculation States
  const [autoclaveDate, setAutoclaveDate] = usePersistentState('autoclave-date', '');
  const [masterBatchLabel, setMasterBatchLabel] = usePersistentState('master-batch-label', '');
  const [inocBatchId, setInocBatchId] = usePersistentState('inoc-batch-id', '')
  const [inocSourceLc, setInocSourceLc] = usePersistentState('inoc-source-lc', '');
  const [inocDate, setInocDate] = usePersistentState('inoc-date', '');
  const [cycles, setCycles] = usePersistentState('autoclave-cycles',
    [1, 2, 3].map((cycle) => ({ cycle, startEnd: '', tempPsi: '', holdMin: null as number | null, jars: null as number | null, ref: '', pass: null as boolean | null })),
  );
  const [culledJars, setCulledJars] = usePersistentState<number>('culled-jars', 0);
  const [wetHarvestG, setWetHarvestG] = usePersistentState<number | null>('wet-harvest-g', null);
  const [dryYieldG, setDryYieldG] = usePersistentState<number | null>('dry-yield-g', null);

  // QR Sticker Range (58mm POSiFLOW PSF20 compatible)
  const [qrCount, setQrCount] = usePersistentState('qr-count', 12);
  const [qrStartJar, setQrStartJar] = usePersistentState('qr-start-jar', 1);
  const [qrOpaqueIds, setQrOpaqueIds] = usePersistentState<Record<string, string>>('qr-opaque-ids', {});
  const [transferDate, setTransferDate] = usePersistentState('transfer-date', '');
  const [operatorInitials, setOperatorInitials] = usePersistentState('operator-initials', '');
  const [qrSearch, setQrSearch] = useState('');
  const [qrLookupResult, setQrLookupResult] = useState<string | null>(null);

  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [snapshotStatus, setSnapshotStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [snapshotRefresh, setSnapshotRefresh] = useState(0);
  const [printAllMode, setPrintAllMode] = useState(false);
  const [contaminationEvents, setContaminationEvents] = usePersistentState<Array<{
    id: string;
    timestamp: string;
    token: string;
    stage: string;
    reason: string;
    rootCause: string;
    operator?: string;
    jarsCulled: number;
  }>>('contamination-events', []);
  const [newContamination, setNewContamination] = useState({
    jarNumber: '',
    stage: '',
    reason: '',
    rootCause: '',
    operator: '',
    jarsCulled: 1,
  });
  const [contaminationError, setContaminationError] = useState('');
  const canVerifyLc = lcBatchId.trim() !== '' && !isSampleBatchId(lcBatchId);
  const isCurrentLcVerified = ss304SieveVerified && canVerifyLc && verifiedLcBatch === lcBatchId.trim();
  const sourceLcVerified = isCurrentLcVerified && inocSourceLc.trim() === lcBatchId.trim();
  const hasSampleBatches = [agarBatchId, lcBatchId, masterBatchLabel, inocBatchId, lcSourceAgar, inocSourceLc].some(isSampleBatchId);
  const hasJarCounts = cycles.some((cycle) => cycle.jars !== null);
  const totalSterilizedToday = cycles.reduce((total, cycle) => total + (cycle.jars ?? 0), 0);
  const darkRoomInstalled = Math.max(0, totalSterilizedToday - culledJars);
  const totalDryRiceSubstrateG = darkRoomInstalled * 20;
  const biologicalEfficiencyPct =
    totalDryRiceSubstrateG > 0 && wetHarvestG !== null ? ((wetHarvestG / totalDryRiceSubstrateG) * 100).toFixed(1) : null;
  const dryYieldPerJar = darkRoomInstalled > 0 && dryYieldG !== null ? (dryYieldG / darkRoomInstalled).toFixed(2) : null;
  const hasInocBatch = inocBatchId.trim() !== '' && !isSampleBatchId(inocBatchId);
  const labelRecordsReady = hasInocBatch && inocSourceLc.trim() !== '' && !isSampleBatchId(inocSourceLc) && inocDate !== '';
  const labelRangeValid = Number.isInteger(qrCount) && qrCount >= 1 && qrCount <= 48
    && Number.isInteger(qrStartJar) && qrStartJar >= 1 && qrStartJar + qrCount - 1 <= totalSterilizedToday;
  const labelTokens = labelRecordsReady && labelRangeValid && activeTab === 'QR_ENV'
    ? Array.from({ length: qrCount }, (_, index) => `${inocBatchId.trim()}-J${String(index + qrStartJar).padStart(3, '0')}`)
    : [];
  const labelsReadyToPrint = labelTokens.length > 0 && labelTokens.every((token) => Boolean(qrOpaqueIds[token]));
  const lsfmTotalMl = Math.round(targetJarCount * 30 * (1 + lsfmOveragePct / 100));
  const lsfmTotalLiters = lsfmTotalMl / 1000;

  useEffect(() => {
    const resetPrintMode = () => setPrintAllMode(false);
    window.addEventListener('afterprint', resetPrintMode);
    return () => window.removeEventListener('afterprint', resetPrintMode);
  }, []);

  useEffect(() => {
    if (activeTab !== 'QR_ENV' || !labelRecordsReady || !labelRangeValid) return;
    setQrOpaqueIds((current) => {
      let changed = false;
      const next = { ...current };
      for (let index = 0; index < qrCount; index += 1) {
        const token = `${inocBatchId.trim()}-J${String(index + qrStartJar).padStart(3, '0')}`;
        if (!next[token]) {
          next[token] = createOpaqueQrId();
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [activeTab, inocBatchId, labelRecordsReady, labelRangeValid, qrCount, qrStartJar, setQrOpaqueIds]);

  useEffect(() => {
    const request = new AbortController();
    fetch(apiUrl('activities'), { signal: request.signal, cache: 'no-store' })
      .then((response) => readJson<Array<{ sensorSnapshots?: Snapshot[] }>>(response, 'Activity API'))
      .then((activities) => {
        if (request.signal.aborted) return;
        const byRoom = new Map<string | null, Snapshot>();
        for (const activity of activities) {
          for (const snapshot of activity.sensorSnapshots ?? []) {
            if (snapshot.source === 'missing' && snapshotMetrics.every((metric) => snapshot[metric.value] == null)) continue;
            const previous = byRoom.get(snapshot.roomLocation);
            if (!previous || snapshot.capturedAt > previous.capturedAt) byRoom.set(snapshot.roomLocation, snapshot);
          }
        }
        setSnapshots([...byRoom.values()].sort((a, b) => (a.roomLocation || '').localeCompare(b.roomLocation || '')));
        setSnapshotStatus('ready');
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setSnapshots([]);
          setSnapshotStatus('error');
        }
      });
    return () => request.abort();
  }, [snapshotRefresh]);

  const printCurrent = (all: boolean) => {
    if (!all && activeTab === 'QR_ENV' && !labelsReadyToPrint) return;
    setPrintAllMode(all);
    window.setTimeout(() => window.print(), 180);
  };

  const lookupQrToken = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    let token = qrSearch.trim();
    try {
      const url = new URL(token, window.location.href);
      if (url.pathname.endsWith('/lab-scan')) token = url.searchParams.get('t')?.trim() || '';
    } catch {
      // Lookup also accepts raw tokens and worksheet IDs.
    }
    if (!token) {
      setQrLookupResult('Enter a QR token, scan link, or worksheet ID.');
      return;
    }

    let serverUnavailable = false;
    try {
      const response = await fetch(`${apiUrl('lab-scan')}?${new URLSearchParams({ t: token })}`);
      if (response.status !== 404) {
        const match = await readJson<{ kind: 'batch' | 'jar'; record: { batchCode?: string; jarCode?: string } }>(response, 'Label lookup');
        const code = match.kind === 'jar' ? match.record.jarCode : match.record.batchCode;
        if (code) {
          setQrLookupResult(`Server ${match.kind} label · ${code}`);
          return;
        }
      }
    } catch {
      serverUnavailable = true;
    }

    const resolvedToken = Object.entries(qrOpaqueIds).find(([, opaqueId]) => opaqueId === token)?.[0] ?? token;
    const contamination = contaminationEvents.find((entry) => entry.token.toLowerCase() === resolvedToken.toLowerCase());
    if (contamination) {
      const source = isSampleBatchId(contamination.token.replace(/-J\d+$/i, '')) ? 'Legacy example quality event' : 'Browser quality event';
      setQrLookupResult(`${source} · ${contamination.stage} · ${contamination.reason}`);
      return;
    }
    const matchingBatch = [inocBatchId, masterBatchLabel, lcBatchId, agarBatchId].find((id) => id.trim().toLowerCase() === resolvedToken.toLowerCase());
    if (matchingBatch) {
      setQrLookupResult(`${isSampleBatchId(matchingBatch) ? 'Legacy example ID' : 'Browser worksheet'} · ${matchingBatch}`);
      return;
    }
    const matchingLabel = Object.keys(qrOpaqueIds).find((id) => id.toLowerCase() === resolvedToken.toLowerCase());
    if (matchingLabel) {
      setQrLookupResult(`${isSampleBatchId(matchingLabel.replace(/-J\d+$/i, '')) ? 'Legacy example label' : 'Browser jar label'} · ${matchingLabel}`);
      return;
    }
    setQrLookupResult(serverUnavailable ? 'No browser match. Server label lookup is unavailable.' : 'No matching server label or browser record.');
  };

  const addContaminationEvent = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const jarNumber = Number(newContamination.jarNumber);
    const { jarsCulled } = newContamination;
    const reason = newContamination.reason.trim();
    const operator = newContamination.operator.trim();
    if (!hasInocBatch || !Number.isInteger(jarNumber) || jarNumber < 1 || jarNumber > totalSterilizedToday) {
      setContaminationError('Enter a recorded jar number from the current inoculation batch.');
      return;
    }
    if (!reason || !newContamination.stage || !operator) {
      setContaminationError('Enter the stage, observed finding, and operator.');
      return;
    }
    if (!Number.isInteger(jarsCulled) || jarsCulled < 1 || jarsCulled > darkRoomInstalled) {
      setContaminationError('The cull count must be between 1 and the remaining jar count.');
      return;
    }
    const token = `${inocBatchId.trim()}-J${String(jarNumber).padStart(3, '0')}`;
    if (contaminationEvents.some((entry) => entry.token.toLowerCase() === token.toLowerCase())) {
      setContaminationError('This reference jar already has a cull entry.');
      return;
    }
    setContaminationEvents((events) => [
      {
        id: createOpaqueQrId(),
        timestamp: new Date().toISOString(),
        token,
        stage: newContamination.stage,
        reason,
        rootCause: newContamination.rootCause.trim(),
        operator,
        jarsCulled,
      },
      ...events,
    ]);
    setCulledJars((count) => count + jarsCulled);
    setContaminationError('');
    setNewContamination({ jarNumber: '', stage: '', reason: '', rootCause: '', operator, jarsCulled: 1 });
  };

  return (
    <div className={`f43-console app-shell min-h-screen bg-slate-950 text-slate-100 flex flex-col ${printAllMode ? 'print-all-mode' : ''}`}>
      {/* Top Header */}
      <header className="border-b border-slate-800 bg-slate-900/90 backdrop-blur sticky top-0 z-30 no-print">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <FlaskConical className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-bold text-lg tracking-tight text-white">
                  Cordyceps Lab Console
                </h1>
                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-mono">
                  Agripie F43
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Browser-saved worksheets and planning tools
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              onClick={onReturnToLogbook}
              className="toolbar-button inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
            >
              <Activity className="w-3.5 h-3.5" />
              Activity Logbook
            </button>
            <button
              onClick={() => printCurrent(false)}
              disabled={activeTab === 'QR_ENV' && !labelsReadyToPrint}
              className="toolbar-button inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700"
            >
              <Printer className="w-3.5 h-3.5" />
              {activeTab === 'QR_ENV' ? 'Print jar labels' : 'Print view'}
            </button>
            <button
              onClick={() => printCurrent(true)}
              className="toolbar-button inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-xs font-bold text-slate-950 border border-amber-400"
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Print worksheet packet
            </button>

          </div>
        </div>

        {/* Navigation Tabs */}
        <nav aria-label="Lab console sections" className="section-nav max-w-7xl mx-auto px-4 flex flex-wrap gap-1 border-t border-slate-800/80 pt-2 pb-2">
          <label className="mobile-section-picker">
            <span className="eyebrow">Sections</span>
            <select
              aria-label="Choose lab console section"
              value={activeTab}
              onChange={(event) => setActiveTab(event.target.value as typeof activeTab)}
            >
              {NAV_TABS.map((tab) => (
                <option key={tab.id} value={tab.id}>{tab.label}</option>
              ))}
            </select>
          </label>
          <div className="desktop-section-tabs">
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition ${
                  active
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'text-slate-300 hover:bg-slate-800/80'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
          </div>
        </nav>
      </header>

      <div className="print-packet" aria-hidden={!printAllMode}>
        <div className="packet-header">
          <div>
            <p className="packet-kicker">CORDYCEPS MILITARIS</p>
            <h1>Agripie F43 worksheet packet</h1>
            <p>Generated {new Date().toLocaleString()}</p>
          </div>
          <div className="packet-stamp">WORKSHEET</div>
        </div>
        <p className="packet-note">Batch fields and quality events come from this browser. Confirm them against the activity logbook before sharing.</p>
        {hasSampleBatches && <p className="packet-note">This worksheet still contains example batch IDs from an earlier version.</p>}

        <section className="packet-section">
          <h2>01 · Media scaling</h2>
          <p>400 mL jar plan · {targetJarCount} jars · {lsfmOveragePct}% LSFM overage</p>
          <table>
            <thead><tr><th>Material</th><th>Calculated requirement</th><th>Basis</th></tr></thead>
            <tbody>
              <tr><td>Parboiled dry rice</td><td>{targetJarCount * 20} g</td><td>20 g / jar</td></tr>
              <tr><td>LSFM broth</td><td>{lsfmTotalMl} mL</td><td>30 mL / jar + overage</td></tr>
              <tr><td>Filtered F43 spawn</td><td>{targetJarCount * 10} mL</td><td>10 mL / jar</td></tr>
              <tr><td>Seed culture batch</td><td>{customSeedVolMl} mL</td><td>Supports {Math.floor(customSeedVolMl / 10)} jars at 10 mL / jar</td></tr>
            </tbody>
          </table>
          <p className="packet-note">Critical F43 control: use spore-dominant liquid spawn; verify sterile 200–1000 µm SS304 filtration before inoculation.</p>
        </section>

        <section className="packet-section">
          <h2>02 · Agar preparation &amp; transfer</h2>
          <table>
            <tbody>
              <tr><th>Batch / source</th><td>{agarBatchId || '—'} · {agarSourceId || '—'}</td></tr>
              <tr><th>Preparation date / generation</th><td>{agarPrepDate || '—'} · {agarGenRef || '—'}</td></tr>
              <tr><th>Media volume / plate setup</th><td>{agarVolumeL} L · {agarPlateSize} · {agarYieldPlates === null ? '—' : `${agarYieldPlates} plates`}</td></tr>
              <tr><th>Antibiotic option</th><td>{agarAntibiotic}</td></tr>
              <tr><th>Enriched PDA formula</th><td>TM MEDIA PDA { (39 * agarVolumeL).toFixed(1) } g · Peptone { (10 * agarVolumeL).toFixed(1) } g · MgSO₄·7H₂O { (0.5 * agarVolumeL).toFixed(2) } g</td></tr>
            </tbody>
          </table>
        </section>

        <section className="packet-section">
          <h2>03 · Liquid culture &amp; filtration gate</h2>
          <table>
            <tbody>
              <tr><th>LC batch / prep date</th><td>{lcBatchId || '—'} · {lcPrepDate || '—'}</td></tr>
              <tr><th>Source agar batch</th><td>{lcSourceAgar || '—'}</td></tr>
              <tr><th>Shaker / broth pH</th><td>{lcFlaskCount === null ? '—' : `${lcFlaskCount} flasks`} · {lcRpm === null ? '—' : `${lcRpm} RPM`} · pH {lcActualPh ?? '—'}</td></tr>
              <tr><th>SS304 verification</th><td>{isCurrentLcVerified ? `Verified · ${sieveMicron} µm` : 'No verification for this batch'}</td></tr>
            </tbody>
          </table>
        </section>

        <section className="packet-section">
          <h2>04 · Autoclave &amp; inoculation register</h2>
          <p>Autoclave {autoclaveDate || '—'} · Master {masterBatchLabel || '—'} · Inoculation {inocBatchId || '—'} ({inocDate || '—'}) · Source culture {inocSourceLc || '—'}</p>
          <table>
            <thead><tr><th>Cycle</th><th>Start / end</th><th>Temp / pressure</th><th>Hold</th><th>Intact jars</th><th>Media reference</th><th>Indicator strip</th></tr></thead>
            <tbody>{cycles.map((cycle) => (
              <tr key={cycle.cycle}><td>{cycle.cycle}</td><td>{cycle.startEnd || '—'}</td><td>{cycle.tempPsi || '—'}</td><td>{cycle.holdMin === null ? '—' : `${cycle.holdMin} min`}</td><td>{cycle.jars ?? '—'}</td><td>{cycle.ref || '—'}</td><td>{cycle.pass === null ? '—' : cycle.pass ? 'Pass' : 'Hold'}</td></tr>
            ))}</tbody>
          </table>
          <p>Recorded intact jars {hasJarCounts ? totalSterilizedToday : '—'} · Culled {hasJarCounts ? culledJars : '—'} · Remaining {hasJarCounts ? darkRoomInstalled : '—'} · Wet harvest {wetHarvestG === null ? '—' : `${wetHarvestG} g`} · Dry yield {dryYieldG === null ? '—' : `${dryYieldG} g`} · BE {biologicalEfficiencyPct === null ? '—' : `${biologicalEfficiencyPct}%`} · Dry / jar {dryYieldPerJar === null ? '—' : `${dryYieldPerJar} g`}</p>
        </section>

        <section className="packet-section">
          <h2>05 · Jar labels &amp; contamination audit</h2>
          {labelRecordsReady && labelRangeValid && <p>QR batch {inocBatchId} · J{String(qrStartJar).padStart(3, '0')}–J{String(qrStartJar + qrCount - 1).padStart(3, '0')} · Source culture {inocSourceLc}</p>}
          {contaminationEvents.length > 0 ? (
            <table>
              <thead><tr><th>Logged</th><th>Jar token</th><th>Stage</th><th>Finding / root cause</th><th>Operator</th><th>Culled</th></tr></thead>
              <tbody>{contaminationEvents.map((entry) => (
                <tr key={entry.id}><td>{formatAuditDate(entry.timestamp)}</td><td>{entry.token}{isSampleBatchId(entry.token.replace(/-J\d+$/i, '')) && ' · Legacy example'}</td><td>{entry.stage}</td><td>{entry.reason}{entry.rootCause && ` · ${entry.rootCause}`}</td><td>{entry.operator || '—'}</td><td>{entry.jarsCulled}</td></tr>
              ))}</tbody>
            </table>
          ) : <p>No contamination events recorded in this local register.</p>}
        </section>

        <section className="packet-section">
          <h2>06 · Saved environmental snapshots</h2>
          {snapshotStatus === 'ready' && snapshots.length > 0 ? (
            <table>
              <thead><tr><th>Room</th><th>Captured</th>{snapshotMetrics.map((metric) => <th key={metric.value}>{metric.label}</th>)}</tr></thead>
              <tbody>{snapshots.map((snapshot) => (
                <tr key={snapshot.id}>
                  <td>{snapshot.roomLocation || 'Unspecified room'}</td>
                  <td>{formatAuditDate(snapshot.capturedAt)}</td>
                  {snapshotMetrics.map((metric) => <td key={metric.value}>{snapshotReading(snapshot, metric)}</td>)}
                </tr>
              ))}</tbody>
            </table>
          ) : <p>{snapshotStatus === 'error' ? 'Saved snapshots unavailable.' : snapshotStatus === 'loading' ? 'Saved snapshots still loading.' : 'No sensor snapshots for configured sensors in recent activity.'}</p>}
        </section>

        <footer className="packet-footer">Cordyceps Lab Console · Browser worksheet</footer>
      </div>

      {/* Main Content */}
      <main className="app-main max-w-7xl w-full mx-auto px-4 py-6 flex-1 space-y-6">
        {hasSampleBatches && <p className="no-print rounded border border-amber-500/40 bg-amber-950/40 p-3 text-sm text-amber-100">This browser still holds example batch IDs from an earlier version. Review the worksheet values and enter your own batch IDs before printing labels.</p>}

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'DASHBOARD' && (
          <div className="space-y-6">
            <section className="worksheet-overview bg-slate-900 border border-slate-800 rounded-xl p-5" aria-labelledby="worksheet-overview">
              <div className="worksheet-heading">
                <div>
                  <h2 id="worksheet-overview" className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                    <Database className="w-4 h-4 text-amber-400" aria-hidden="true" /> Current worksheets
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">These drafts are saved in this browser. Use the activity logbook to record production history.</p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {([
                  { tab: 'AGAR_LOG', label: 'Agar', id: agarBatchId },
                  { tab: 'LC_LOG', label: 'Liquid culture', id: lcBatchId },
                  { tab: 'AUTOCLAVE_INOC', label: 'Sterilized substrate', id: masterBatchLabel },
                  { tab: 'AUTOCLAVE_INOC', label: 'Inoculation', id: inocBatchId },
                ] as const).map((section) => (
                  <button key={section.label} type="button" onClick={() => setActiveTab(section.tab)} className="worksheet-link p-3.5 rounded-lg bg-slate-950 border border-slate-800 text-left">
                    <span className="block text-xs font-semibold text-slate-200">{section.label}</span>
                    <span className="mt-1 block break-words font-mono text-xs text-amber-300">{isSampleBatchId(section.id) ? `Example · ${section.id}` : section.id.trim() || 'Enter batch ID'}</span>
                  </button>
                ))}
              </div>
            </section>

            <section aria-labelledby="saved-snapshots">
              <div className="sensor-toolbar">
                <div>
                  <h2 id="saved-snapshots" className="text-sm font-semibold text-slate-100">Saved environmental snapshots</h2>
                  <p className="mt-1 text-xs text-slate-400">Latest snapshot per room from the most recent 100 logbook activities.</p>
                </div>
                <button type="button" disabled={snapshotStatus === 'loading'} onClick={() => {
                  setSnapshotStatus('loading');
                  setSnapshotRefresh((version) => version + 1);
                }} className="secondary-action no-print">
                  <RefreshCw className={`w-3.5 h-3.5 ${snapshotStatus === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
                </button>
              </div>
              {snapshotStatus === 'loading' && <p role="status" className="mt-4 text-sm text-slate-300">Loading saved snapshots…</p>}
              {snapshotStatus === 'error' && <p role="alert" className="mt-4 rounded-lg border border-rose-400/40 p-3 text-sm text-rose-200">Saved snapshots could not be loaded. Check the logbook connection and refresh.</p>}
              {snapshotStatus === 'ready' && snapshots.length === 0 && <p className="mt-4 rounded-lg border border-slate-700 p-3 text-sm text-slate-300">No sensor snapshots for configured sensors in recent activity. Add room sensors in the logbook settings to capture readings when you log an activity.</p>}
              {snapshotStatus === 'ready' && snapshots.length > 0 && <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                {snapshots.map((snapshot) => (
                  <article key={snapshot.id} className="rounded-xl border border-slate-800 bg-slate-900 p-5">
                    <h3 className="font-semibold text-white">{snapshot.roomLocation || 'Unspecified room'}</h3>
                    <p className="mt-1 text-xs text-slate-400"><time dateTime={snapshot.capturedAt}>{formatAuditDate(snapshot.capturedAt)}</time>{snapshot.source === 'home_assistant' && ' · Home Assistant'}</p>
                    <dl className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                      {snapshotMetrics.map((metric) => <div key={metric.value} className="rounded-lg border border-slate-800 bg-slate-950 p-2.5">
                        <dt className="flex items-center gap-1 text-slate-400"><metric.Icon className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" /> {metric.label}</dt>
                        <dd className="mt-1 font-bold text-white">{snapshotReading(snapshot, metric)}</dd>
                      </div>)}
                    </dl>
                  </article>
                ))}
              </div>}
            </section>
          </div>
        )}

        {/* TAB 2: SOP-CM-F43-V3 SCALING & LSFM */}
        {activeTab === 'SOP_F43' && (
          <div className="space-y-6">
            {/* Interactive 400mL Jar & Custom Seed Calculator */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-4">
                <h2 className="text-sm font-bold uppercase tracking-wider text-amber-400">
                  400 mL Glass Jar Ratio &amp; Batch Broth Calculator
                </h2>
                <p className="text-xs text-slate-300">
                  Standardized bottle parameters: <strong>20.00 g Parboiled Dry Rice</strong> +{' '}
                  <strong>30.00 mL LSFM Broth</strong> (1.50 mL/g dry rice) +{' '}
                  <strong>10.00 mL Filtered Spore-Dominant Spawn</strong> per 400 mL jar.
                </p>
                <div className="flex items-center gap-3">
                  <label htmlFor="target-jar-count" className="text-xs font-semibold text-slate-300">Target 400 mL Jar Count:</label>
                  <input
                    id="target-jar-count"
                    type="number"
                    min={1}
                    value={targetJarCount}
                    onChange={(e) => setTargetJarCount(Math.max(1, Number(e.target.value) || 1))}
                    className="px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm font-mono w-32 text-white"
                  />
                </div>
                <div className="flex items-center gap-3">
                  <label htmlFor="lsfm-overage" className="text-xs font-semibold text-slate-300">LSFM reserve:</label>
                  <input
                    id="lsfm-overage"
                    type="number"
                    min={0}
                    max={50}
                    value={lsfmOveragePct}
                    onChange={(e) => setLsfmOveragePct(Math.min(50, Math.max(0, Number(e.target.value) || 0)))}
                    className="px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm font-mono w-20 text-white"
                  />
                  <span className="text-xs text-slate-400">% overage</span>
                </div>
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                    <div className="text-slate-400">Parboiled Dry Rice</div>
                    <div className="text-base font-bold text-white mt-1">
                      {(targetJarCount * 20).toFixed(0)} g
                    </div>
                    <div className="text-[11px] text-slate-400">
                      ({((targetJarCount * 20) / 1000).toFixed(2)} kg total)
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                    <div className="text-slate-400">LSFM Nutrient Broth</div>
                    <div className="text-base font-bold text-amber-400 mt-1">
                      {lsfmTotalMl} mL
                    </div>
                    <div className="text-[11px] text-slate-400">
                      ({lsfmTotalLiters.toFixed(2)} L incl. reserve)
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                    <div className="text-slate-400">Filtered F43 Spawn</div>
                    <div className="text-base font-bold text-emerald-400 mt-1">
                      {(targetJarCount * 10).toFixed(0)} mL
                    </div>
                    <div className="text-[11px] text-slate-400">10.00 mL / jar</div>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <h2 className="text-sm font-bold uppercase tracking-wider text-amber-400">
                  Custom Seed Culture (Liquid Spawn) Volume Scaler
                </h2>
                <div className="flex items-center gap-3">
                  <label htmlFor="seed-batch-volume" className="text-xs font-semibold text-slate-300">Seed Batch Volume (mL)</label>
                  <input
                    type="number"
                    step={100}
                    id="seed-batch-volume"
                    value={customSeedVolMl}
                    onChange={(e) => setCustomSeedVolMl(Math.max(100, Number(e.target.value)))}
                    className="px-3 py-1.5 rounded bg-slate-950 border border-slate-700 text-sm font-mono w-32 text-white"
                  />
                  <span className="text-xs text-slate-400">
                    Inoculates ~{Math.floor(customSeedVolMl / 10)} jars @ 10 mL/jar
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2 text-xs font-mono">
                  {[
                    { name: 'Glucose', g: (customSeedVolMl * 0.015).toFixed(2) },
                    { name: 'Peptone', g: (customSeedVolMl * 0.005).toFixed(2) },
                    { name: 'Yeast Ext.', g: (customSeedVolMl * 0.0025).toFixed(2) },
                    { name: 'KH2PO4', g: (customSeedVolMl * 0.003).toFixed(2) },
                    { name: 'K2HPO4', g: (customSeedVolMl * 0.001).toFixed(2) },
                    { name: 'MgSO4.7H2O', g: (customSeedVolMl * 0.0005).toFixed(2) },
                    { name: 'NaCl', g: (customSeedVolMl * 0.0005).toFixed(2) },
                  ].map((item) => (
                    <div key={item.name} className="p-2.5 rounded bg-slate-950 border border-slate-800">
                      <div className="text-slate-400 text-[11px]">{item.name}</div>
                      <div className="text-sm font-bold text-white mt-0.5">{item.g} g</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <section className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex flex-wrap items-end justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200">LSFM ingredient scale</h3>
                  <p className="text-xs text-slate-400 mt-1">Calculated for {lsfmTotalLiters.toFixed(2)} L · concentrations from the F43 reference recipe.</p>
                </div>
                <span className="text-xs font-mono text-amber-300">{lsfmTotalMl} mL total</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {[
                  { name: 'D-Glucose', gramsPerL: 10 },
                  { name: 'Sucrose', gramsPerL: 14 },
                  { name: 'Peptone', gramsPerL: 10 },
                  { name: 'Yeast extract', gramsPerL: 10 },
                  { name: 'Malt extract', gramsPerL: 10 },
                  { name: 'MgSO₄·7H₂O', gramsPerL: 0.5 },
                  { name: 'KH₂PO₄', gramsPerL: 3 },
                  { name: 'K₂HPO₄', gramsPerL: 1 },
                  { name: 'Ca(NO₃)₂', gramsPerL: 1 },
                ].map((ingredient) => (
                  <div key={ingredient.name} className="p-3 rounded-lg bg-slate-950 border border-slate-800">
                    <div className="text-[11px] text-slate-400">{ingredient.name}</div>
                    <div className="text-sm font-bold font-mono text-white mt-1">{(ingredient.gramsPerL * lsfmTotalLiters).toFixed(2)} g</div>
                  </div>
                ))}
              </div>
            </section>

            {/* Section 1: Seed Culture Master Table (900mL - 4800mL) */}
            <details className="bg-slate-900 border border-slate-800 rounded-xl p-5 overflow-x-auto">
              <summary className="cursor-pointer text-sm font-semibold text-slate-200">
                Seed culture reference table (900–4800 mL)
              </summary>
              <p className="mt-2 text-xs text-slate-400">Reference conditions: 180–220 RPM at 20–22 °C for 4–7 days.</p>
              <table className="mt-3 w-full text-xs text-left border-collapse font-mono">
                <thead>
                  <tr className="border-b border-slate-700 text-slate-300 bg-slate-950">
                    <th className="p-2">Batch Vol. (mL)</th>
                    <th className="p-2">Glucose (g)</th>
                    <th className="p-2">Peptone (g)</th>
                    <th className="p-2">Yeast Ext. (g)</th>
                    <th className="p-2">KH2PO4 (g)</th>
                    <th className="p-2">K2HPO4 (g)</th>
                    <th className="p-2">MgSO4.7H2O (g)</th>
                    <th className="p-2">NaCl (g)</th>
                  </tr>
                </thead>
                <tbody>
                  {SEED_CULTURE_MASTER_VOLUMES.map((vol) => (
                    <tr
                      key={vol}
                      className={`border-b border-slate-800/70 ${
                        vol === customSeedVolMl ? 'bg-amber-500/15 text-amber-200 font-bold' : ''
                      }`}
                    >
                      <td className="p-2">{vol} mL</td>
                      <td className="p-2">{(vol * 0.015).toFixed(2)}</td>
                      <td className="p-2">{(vol * 0.005).toFixed(2)}</td>
                      <td className="p-2">{(vol * 0.0025).toFixed(2)}</td>
                      <td className="p-2">{(vol * 0.003).toFixed(2)}</td>
                      <td className="p-2">{(vol * 0.001).toFixed(2)}</td>
                      <td className="p-2">{(vol * 0.0005).toFixed(2)}</td>
                      <td className="p-2">{(vol * 0.0005).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>

            {/* Section 2: LSFM Table */}
            <details className="bg-slate-900 border border-slate-800 rounded-xl p-5 overflow-x-auto">
              <summary className="cursor-pointer text-sm font-semibold text-slate-200">LSFM reference table (1–5 L)</summary>
              <div className="flex flex-wrap items-center justify-between gap-2 mt-3 mb-3">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-200">
                  Peptone formulation
                </h3>
                <button
                  onClick={() => setFixLsfmTransposition(!fixLsfmTransposition)}
                  className="text-xs px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700"
                >
                  {fixLsfmTransposition
                    ? 'Compare original printed values'
                    : 'Show corrected values'}
                </button>
              </div>
              {!fixLsfmTransposition && <p className="mb-3 text-xs text-amber-200">Original printed values are shown for comparison and contain transposed quantities.</p>}
              <table className="w-full text-xs text-left border-collapse font-mono">
                <thead>
                  <tr className="border-b border-slate-700 text-slate-300 bg-slate-950">
                    <th className="p-2">Ingredient</th>
                    <th className="p-2">Conc. (%)</th>
                    <th className="p-2">Per 1.0 Liter</th>
                    <th className="p-2">Per 2.5 Liters (2500 mL)</th>
                    <th className="p-2">Per 5.0 Liters</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { name: 'D-Glucose', pct: '1.00%', l1: '10.00 g', l25: '25.00 g', l5: '50.00 g' },
                    { name: 'Sucrose', pct: '1.40%', l1: '14.00 g', l25: '35.00 g', l5: '70.00 g' },
                    { name: 'Peptone', pct: '1.00%', l1: '10.00 g', l25: '25.00 g', l5: '50.00 g' },
                    { name: 'Yeast Extract', pct: '1.00%', l1: '10.00 g', l25: '25.00 g', l5: '50.00 g' },
                    {
                      name: 'Malt Extract',
                      pct: '1.00%',
                      l1: fixLsfmTransposition ? '10.00 g' : '25.00 g',
                      l25: fixLsfmTransposition ? '25.00 g' : '10.00 g',
                      l5: '50.00 g',
                    },
                    {
                      name: 'MgSO4.7H2O',
                      pct: '0.05%',
                      l1: fixLsfmTransposition ? '0.50 g' : '1.25 g',
                      l25: fixLsfmTransposition ? '1.25 g' : '0.50 g',
                      l5: '2.50 g',
                    },
                    {
                      name: 'KH2PO4',
                      pct: '0.30%',
                      l1: fixLsfmTransposition ? '3.00 g' : '7.50 g',
                      l25: fixLsfmTransposition ? '7.50 g' : '3.00 g',
                      l5: '15.00 g',
                    },
                    { name: 'K2HPO4', pct: '0.10%', l1: '1.00 g', l25: '2.50 g', l5: '5.00 g' },
                    { name: 'Ca(NO3)2', pct: '0.10%', l1: '1.00 g', l25: '2.50 g', l5: '5.00 g' },
                  ].map((row) => (
                    <tr key={row.name} className="border-b border-slate-800/70">
                      <td className="p-2 font-sans font-semibold text-white">{row.name}</td>
                      <td className="p-2 text-amber-400">{row.pct}</td>
                      <td className="p-2">{row.l1}</td>
                      <td className="p-2">{row.l25}</td>
                      <td className="p-2">{row.l5}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
        )}

        {/* TAB 3: SOP-CML-PD-01 AGAR LOG */}
        {activeTab === 'AGAR_LOG' && (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <span className="text-xs font-mono text-amber-400">Form ID: SOP-CML-PD-01 (Rev 2.0)</span>
                <h2 className="text-lg font-bold text-white">
                  Agar preparation &amp; transfer worksheet
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div>
                <label htmlFor="agar-batch" className="text-slate-400 block mb-1">Agar Batch ID</label>
                <input
                  id="agar-batch"
                  value={agarBatchId}
                  onChange={(e) => setAgarBatchId(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="agar-date" className="text-slate-400 block mb-1">Prep / Transfer Date</label>
                <input
                  type="date"
                  id="agar-date"
                  value={agarPrepDate}
                  onChange={(e) => setAgarPrepDate(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white"
                />
              </div>
              <div>
                <label htmlFor="agar-volume" className="text-slate-400 block mb-1">Planned media volume (L)</label>
                <input
                  type="number"
                  step="0.5"
                  id="agar-volume"
                  value={agarVolumeL}
                  onChange={(e) => setAgarVolumeL(Math.max(0.25, Number(e.target.value)))}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                />
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-2">
              <div className="font-bold text-amber-400">
                Enriched PDA Formula Auto-Scaled for {agarVolumeL} L (Sterilize: 121 C / 15 psi for 20 mins):
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
                <div>TM MEDIA PDA: {(39 * agarVolumeL).toFixed(1)} g</div>
                <div>Peptone: {(10 * agarVolumeL).toFixed(1)} g</div>
                <div>MgSO4.7H2O: {(0.5 * agarVolumeL).toFixed(2)} g</div>
                <div>Distilled Water: {agarVolumeL.toFixed(2)} L</div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
              <div>
                <label htmlFor="agar-source" className="text-slate-400 block mb-1">Source Master ID</label>
                <input
                  id="agar-source"
                  value={agarSourceId}
                  onChange={(e) => setAgarSourceId(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white"
                />
              </div>
              <div>
                <label htmlFor="agar-generation" className="text-slate-400 block mb-1">Generation Ref</label>
                <select
                  id="agar-generation"
                  value={agarGenRef}
                  onChange={(e) => setAgarGenRef(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white"
                >
                  <option value="">Unrecorded</option>
                  <option value="Master (G0)">Master (G0)</option>
                  <option value="G1 Expansion">G1 Expansion</option>
                  <option value="G2 Production">G2 Production</option>
                </select>
              </div>
              <div>
                <label htmlFor="agar-plate-size" className="text-slate-400 block mb-1">Plate Size</label>
                <select
                  id="agar-plate-size"
                  value={agarPlateSize}
                  onChange={(e) => setAgarPlateSize(e.target.value as '90mm' | '60mm')}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white"
                >
                  <option value="90mm">90mm (~20-25 mL/plate)</option>
                  <option value="60mm">60mm (~8-10 mL/plate)</option>
                </select>
              </div>
              <div>
                <label htmlFor="agar-yield" className="text-slate-400 block mb-1">Total Plates Poured</label>
                <input
                  type="number"
                  min={0}
                  id="agar-yield"
                  value={agarYieldPlates ?? ''}
                  onChange={(e) => setAgarYieldPlates(optionalNumber(e.target.value, true))}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="agar-antibiotic" className="text-slate-400 block mb-1">Optional antibiotic</label>
                <select
                  id="agar-antibiotic"
                  value={agarAntibiotic}
                  onChange={(e) => setAgarAntibiotic(e.target.value as 'None' | 'Chloramphenicol' | 'Gentamicin')}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white"
                >
                  <option>None</option>
                  <option>Chloramphenicol</option>
                  <option>Gentamicin</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: SOP-CML-LC-01 LIQUID CULTURE & SS304 SIEVE GATE */}
        {activeTab === 'LC_LOG' && (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <span className="text-xs font-mono text-amber-400">Form ID: SOP-CML-LC-01 (Rev 2.0)</span>
                <h2 className="text-lg font-bold text-white">
                  Liquid culture preparation &amp; filtration worksheet
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
              <div>
                <label htmlFor="lc-batch" className="text-slate-400 block mb-1">LC Batch ID</label>
                <input
                  id="lc-batch"
                  value={lcBatchId}
                  onChange={(e) => setLcBatchId(e.target.value)}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                />
              </div>
              <label className="field">Preparation date
                <input type="date" value={lcPrepDate} onChange={(event) => setLcPrepDate(event.target.value)} />
              </label>
              <label className="field">Source agar batch ID
                <input value={lcSourceAgar} onChange={(event) => setLcSourceAgar(event.target.value)} />
              </label>
              <div>
                <label htmlFor="lc-flask-count" className="text-slate-400 block mb-1">Rotary Shaker Flask Count (Max 16)</label>
                <input
                  type="number"
                  max={16}
                  min={1}
                  id="lc-flask-count"
                  value={lcFlaskCount ?? ''}
                  onChange={(event) => {
                    const count = optionalNumber(event.target.value, true);
                    setLcFlaskCount(count === null ? null : Math.min(16, Math.max(1, count)));
                  }}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="lc-actual-ph" className="text-slate-400 block mb-1">Pre-Autoclave Actual pH (Target 6.0–6.5)</label>
                <input
                  type="number"
                  step="0.1"
                  id="lc-actual-ph"
                  value={lcActualPh ?? ''}
                  onChange={(event) => setLcActualPh(optionalNumber(event.target.value))}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                />
              </div>
              <div>
                <label htmlFor="lc-rpm" className="text-slate-400 block mb-1">Orbital Shaker RPM (SOP: 180–220)</label>
                <input
                  type="number"
                  id="lc-rpm"
                  value={lcRpm ?? ''}
                  onChange={(event) => setLcRpm(optionalNumber(event.target.value, true))}
                  className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                />
              </div>
            </div>

            {/* Mandatory F43 SS304 Filtration Gate */}
            <div className={`p-4 rounded-xl border flex flex-wrap items-center justify-between gap-4 ${
              isCurrentLcVerified ? 'bg-emerald-950/30 border-emerald-500/40' : 'bg-amber-950/30 border-amber-500/40'
            }`}>
              <div className="space-y-1">
                <div className={`text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 ${
                  isCurrentLcVerified ? 'text-emerald-300' : 'text-amber-300'
                }`}>
                  <ShieldCheck className="w-4 h-4" />
                  Mandatory Agripie F43 QQC &amp; SS304 Sieve Filtration Verification
                </div>
                <p className="text-xs text-slate-300">
                  Before inoculation, pass culture through a sterile SS304 mesh (200–1000 um) to remove heavy aggregates and retain a spore-dominant suspension.
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <label className="flex items-center gap-2 font-semibold text-white cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isCurrentLcVerified}
                    disabled={!canVerifyLc}
                    onChange={(event) => {
                      setSs304SieveVerified(event.target.checked);
                      setVerifiedLcBatch(event.target.checked ? lcBatchId.trim() : '');
                    }}
                    className="rounded border-slate-600"
                  />
                  {isCurrentLcVerified ? `SS304 verified · ${sieveMicron} µm` : 'Verify SS304 for this batch'}
                </label>
                <label className="sr-only" htmlFor="sieve-micron">Sieve aperture in microns</label>
                <input
                  id="sieve-micron"
                  aria-label="Sieve aperture in microns"
                  type="range"
                  min={200}
                  max={1000}
                  step={50}
                  value={sieveMicron}
                  onChange={(e) => setSieveMicron(Number(e.target.value))}
                  className="w-28 accent-emerald-400"
                  disabled={!isCurrentLcVerified}
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: SOP-CML-LOG-02 DAILY AUTOCLAVE & MORNING INOCULATION */}
        {activeTab === 'AUTOCLAVE_INOC' && (
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <span className="text-xs font-mono text-amber-400">Form ID: SOP-CML-LOG-02 (Rev 3.0)</span>
                <h2 className="text-lg font-bold text-white">
                  Autoclave &amp; inoculation worksheet
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label htmlFor="autoclave-date" className="text-slate-400 block mb-1">Autoclave date</label>
                <input id="autoclave-date" type="date" value={autoclaveDate} onChange={(e) => setAutoclaveDate(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white" />
              </div>
              <div>
                <label htmlFor="master-batch" className="text-slate-400 block mb-1">Sterilized master batch</label>
                <input id="master-batch" value={masterBatchLabel} onChange={(e) => setMasterBatchLabel(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white" />
              </div>
              <div>
                <label htmlFor="inoc-batch" className="text-slate-400 block mb-1">Inoculation batch ID</label>
                <input id="inoc-batch" value={inocBatchId} onChange={(e) => setInocBatchId(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white" />
              </div>
              <div>
                <label htmlFor="inoc-date" className="text-slate-400 block mb-1">Inoculation date</label>
                <input id="inoc-date" type="date" value={inocDate} onChange={(e) => setInocDate(e.target.value)} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white" />
              </div>
              <label className="field">Source liquid culture batch ID
                <input value={inocSourceLc} onChange={(event) => setInocSourceLc(event.target.value)} />
              </label>
            </div>

            {inocBatchId.trim() && !sourceLcVerified && (
              <div role="alert" className="rounded-lg border border-amber-500/50 bg-amber-950/40 px-4 py-3 text-xs text-amber-100 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
                <span>This worksheet has no SS304 verification for the inoculation source batch. Record the source ID and its verification in the liquid culture worksheet.</span>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-700 bg-slate-950 text-slate-300">
                    <th className="p-2.5">Cycle</th>
                    <th className="p-2.5">Start / End Time</th>
                    <th className="p-2.5">Temp / Pressure</th>
                    <th className="p-2.5">Hold Time (min)</th>
                    <th className="p-2.5">400mL Jars Intact</th>
                    <th className="p-2.5">Substrate / Media Ref</th>
                    <th className="p-2.5">Indicator Strip</th>
                  </tr>
                </thead>
                <tbody>
                  {cycles.map((c, i) => (
                    <tr key={c.cycle} className="border-b border-slate-800">
                      <td className="p-2.5 font-bold text-amber-400">Cycle {c.cycle}</td>
                      <td className="p-2.5">
                        <input
                          aria-label={`Cycle ${c.cycle} start and end time`}
                          value={c.startEnd}
                          onChange={(e) => setCycles((current) => current.map((cycle, index) => index === i ? { ...cycle, startEnd: e.target.value } : cycle))}
                          className="w-32 px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                        />
                      </td>
                      <td className="p-2.5">
                        <input
                          aria-label={`Cycle ${c.cycle} temperature and pressure`}
                          value={c.tempPsi}
                          onChange={(e) => setCycles((current) => current.map((cycle, index) => index === i ? { ...cycle, tempPsi: e.target.value } : cycle))}
                          className="w-32 px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                        />
                      </td>
                      <td className="p-2.5">
                        <div className="flex items-center gap-1">
                          <input
                            aria-label={`Cycle ${c.cycle} hold time in minutes`}
                            type="number"
                            min={0}
                            value={c.holdMin ?? ''}
                            onChange={(e) => setCycles((current) => current.map((cycle, index) => index === i ? { ...cycle, holdMin: optionalNumber(e.target.value, true) } : cycle))}
                            className="w-16 px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                          />
                          <span>min</span>
                        </div>
                      </td>
                      <td className="p-2.5">
                        <input
                          type="number"
                          min={0}
                          value={c.jars ?? ''}
                          aria-label={`Cycle ${c.cycle} intact jar count`}
                          onChange={(e) => setCycles((current) => current.map((cycle, index) => index === i ? { ...cycle, jars: optionalNumber(e.target.value, true) } : cycle))}
                          className="w-20 px-2 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                        />
                      </td>
                      <td className="p-2.5">
                        <input
                          aria-label={`Cycle ${c.cycle} substrate and media reference`}
                          value={c.ref}
                          onChange={(e) => setCycles((current) => current.map((cycle, index) => index === i ? { ...cycle, ref: e.target.value } : cycle))}
                          className="w-36 px-2 py-1 rounded bg-slate-950 border border-slate-700 text-white"
                        />
                      </td>
                      <td className="p-2.5">
                        <select
                          aria-label={`Cycle ${c.cycle} indicator strip result`}
                          value={c.pass === null ? '' : c.pass ? 'pass' : 'hold'}
                          onChange={(event) => setCycles((current) => current.map((cycle, index) => index === i ? { ...cycle, pass: event.target.value === '' ? null : event.target.value === 'pass' } : cycle))}
                          className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                        >
                          <option value="">Unrecorded</option>
                          <option value="pass">Pass</option>
                          <option value="hold">Hold</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-xs">
              <div className="rounded-lg border border-slate-800 bg-slate-950 p-3.5">
                <div className="text-slate-400">Recorded intact jars</div>
                <strong className="mt-1 block text-lg text-white">{hasJarCounts ? totalSterilizedToday : '—'}</strong>
              </div>
              <label className="field rounded-lg border border-slate-800 bg-slate-950 p-3.5">
                Total jars culled
                <input type="number" min={0} max={totalSterilizedToday} value={culledJars} onChange={(event) => setCulledJars(Math.min(totalSterilizedToday, optionalNumber(event.target.value, true) ?? 0))} />
              </label>
              <label className="field rounded-lg border border-slate-800 bg-slate-950 p-3.5">
                Wet harvest (g)
                <input type="number" min={0} step="any" value={wetHarvestG ?? ''} onChange={(event) => setWetHarvestG(optionalNumber(event.target.value))} />
              </label>
              <label className="field rounded-lg border border-slate-800 bg-slate-950 p-3.5">
                Dry harvest (g)
                <input type="number" min={0} step="any" value={dryYieldG ?? ''} onChange={(event) => setDryYieldG(optionalNumber(event.target.value))} />
              </label>
              <div className="rounded-lg border border-emerald-500/40 bg-slate-950 p-3.5">
                <div className="text-slate-400">Yield per remaining jar</div>
                <strong className="mt-1 block text-lg text-emerald-400">{dryYieldPerJar === null ? '—' : `${dryYieldPerJar} g dry`}</strong>
                {biologicalEfficiencyPct !== null && <span className="text-slate-300">{biologicalEfficiencyPct}% biological efficiency</span>}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: 58MM THERMAL QR STICKER SHEET & CONTAMINATION AUDIT */}
        {activeTab === 'QR_ENV' && (
          <div className="space-y-6">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 no-print">
                <div>
                  <h2 className="text-base font-bold text-white">
                    58 mm jar labels
                  </h2>
                  <p className="text-xs text-slate-400">
                    These QR labels can be looked up in this browser.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label htmlFor="qr-start" className="text-slate-400">Start jar:</label>
                  <input
                    id="qr-start"
                    type="number"
                    min={1}
                    max={999}
                    value={qrStartJar}
                    onChange={(e) => setQrStartJar(Math.min(999, Math.max(1, optionalNumber(e.target.value, true) ?? 1)))}
                    className="w-16 px-2.5 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                  />
                  <label htmlFor="qr-count" className="text-slate-400">Labels:</label>
                  <input
                    id="qr-count"
                    type="number"
                    min={1}
                    max={48}
                    value={qrCount}
                    onChange={(e) => setQrCount(Math.min(48, Math.max(1, optionalNumber(e.target.value, true) ?? 1)))}
                    className="w-20 px-2.5 py-1 rounded bg-slate-950 border border-slate-700 font-mono text-white"
                  />
                </div>
              </div>

              <div className="no-print grid gap-3 sm:grid-cols-2">
                <label className="field">
                  Transfer date
                  <input type="date" value={transferDate} onChange={(event) => setTransferDate(event.target.value)} />
                </label>
                <label className="field">
                  Operator initials
                  <input maxLength={8} value={operatorInitials} onChange={(event) => setOperatorInitials(event.target.value)} placeholder="Not recorded" />
                </label>
              </div>
              {!labelRecordsReady && <p className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">Enter an inoculation batch ID, source liquid culture ID, and inoculation date before preparing labels.</p>}
              {labelRecordsReady && !labelRangeValid && <p className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">Choose a label range within the {totalSterilizedToday} intact jars recorded in the autoclave worksheet.</p>}
              {labelTokens.length > 0 && <div className="sticker-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {labelTokens.map((token) => (
                  <div key={token} className="sticker-card p-3 rounded-lg bg-white text-slate-950 border border-slate-300 flex items-center gap-2.5">
                    {qrOpaqueIds[token]
                      ? <DeterministicQrSvg value={qrOpaqueIds[token]} size={64} />
                      : <div className="grid h-16 w-16 shrink-0 place-items-center border border-slate-300 text-center text-[8px] text-slate-500">Preparing QR</div>}
                    <div className="sticker-copy font-mono text-[10px] leading-tight">
                      <div className="sticker-token font-bold text-xs" aria-label={`Jar ID ${token}`}>{token}</div>
                      <div>Strain: Agripie F43</div>
                      <div className="sticker-source">LC: {inocSourceLc}</div>
                      <div>Inoc: {inocDate}</div>
                      {transferDate && <div>Transfer: {transferDate}</div>}
                      {operatorInitials.trim() && <div>Operator: {operatorInitials.trim()}</div>}
                    </div>
                  </div>
                ))}
              </div>}

            </div>

            <section className="no-print grid grid-cols-1 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-5">
              <form onSubmit={lookupQrToken} className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-white mt-1">QR / batch lookup</h2>
                  <p className="text-xs text-slate-400 mt-1">Search server label tokens or scan links, or use a worksheet ID from this browser.</p>
                </div>
                <label htmlFor="qr-search" className="sr-only">Batch or jar token</label>
                <div className="flex gap-2">
                  <input
                    id="qr-search"
                    value={qrSearch}
                    onChange={(e) => setQrSearch(e.target.value)}
                    placeholder="QR token, scan link, or worksheet ID"
                    className="min-w-0 flex-1 px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 font-mono text-sm text-white"
                  />
                  <button type="submit" className="primary-action">
                    <Search className="w-4 h-4" /> Look up
                  </button>
                </div>
                {qrLookupResult && <div role="status" className="rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-slate-200">{qrLookupResult}</div>}
              </form>

              <form onSubmit={addContaminationEvent} className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-white mt-1">Contamination / cull audit</h2>
                  <p className="text-xs text-slate-400 mt-1">Entries are stored in this browser and update the worksheet cull count.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label htmlFor="contam-jar" className="text-slate-400 block mb-1">Reference jar number</label>
                    <input id="contam-jar" type="number" min={1} max={Math.max(1, totalSterilizedToday)} value={newContamination.jarNumber} required onChange={(e) => setNewContamination((value) => ({ ...value, jarNumber: e.target.value }))} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white" />
                  </div>
                  <div>
                    <label htmlFor="contam-stage" className="text-slate-400 block mb-1">Cultivation stage</label>
                    <select id="contam-stage" required value={newContamination.stage} onChange={(e) => setNewContamination((value) => ({ ...value, stage: e.target.value }))} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white">
                      <option value="">Select a stage</option>
                      <option>Stage I · Dark run</option>
                      <option>Stage II · Pigmentation</option>
                      <option>Stage III · Pinning</option>
                      <option>Stage IV · Stroma growth</option>
                      <option>Stage V · Maturation</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="contam-reason" className="text-slate-400 block mb-1">Finding</label>
                    <input id="contam-reason" required value={newContamination.reason} onChange={(e) => setNewContamination((value) => ({ ...value, reason: e.target.value }))} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white" />
                  </div>
                  <div>
                    <label htmlFor="contam-cause" className="text-slate-400 block mb-1">Root cause / notes</label>
                    <input id="contam-cause" value={newContamination.rootCause} onChange={(e) => setNewContamination((value) => ({ ...value, rootCause: e.target.value }))} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white" />
                  </div>
                  <div>
                    <label htmlFor="contam-operator" className="text-slate-400 block mb-1">Operator</label>
                    <input id="contam-operator" required maxLength={120} value={newContamination.operator} onChange={(event) => setNewContamination((value) => ({ ...value, operator: event.target.value }))} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 text-white" />
                  </div>
                  <div>
                    <label htmlFor="contam-count" className="text-slate-400 block mb-1">Jars culled</label>
                    <input id="contam-count" type="number" min={1} max={Math.max(1, darkRoomInstalled)} value={newContamination.jarsCulled} onChange={(e) => setNewContamination((value) => ({ ...value, jarsCulled: Number(e.target.value) || 1 }))} className="w-full px-3 py-2 rounded bg-slate-950 border border-slate-700 font-mono text-white" />
                  </div>
                </div>
                {contaminationError && <p role="alert" className="text-xs text-rose-200">{contaminationError}</p>}
                {(!hasInocBatch || darkRoomInstalled < 1) && <p className="text-xs text-slate-300">Record the inoculation batch and remaining jars before logging a cull.</p>}
                <button type="submit" disabled={!hasInocBatch || darkRoomInstalled < 1} className="primary-action">
                  <ClipboardCheck className="w-4 h-4" /> Log event &amp; update cull count
                </button>
              </form>
            </section>

            <section className="no-print bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-base font-bold text-white mt-1">Recorded quality events</h2>
                </div>
                <span className="text-xs font-mono text-slate-400">{contaminationEvents.length} entries</span>
              </div>
              {contaminationEvents.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead><tr className="border-b border-slate-700 text-slate-400"><th className="p-2">Logged</th><th className="p-2">Jar token</th><th className="p-2">Stage</th><th className="p-2">Finding / cause</th><th className="p-2">Operator</th><th className="p-2">Culled</th></tr></thead>
                    <tbody>{contaminationEvents.map((entry) => (
                      <tr key={entry.id} className="border-b border-slate-800">
                        <td className="p-2 whitespace-nowrap text-slate-400">{formatAuditDate(entry.timestamp)}</td>
                        <td className="p-2 font-mono text-amber-300">{entry.token}{isSampleBatchId(entry.token.replace(/-J\d+$/i, '')) && ' · Legacy example'}</td>
                        <td className="p-2">{entry.stage}</td>
                        <td className="p-2">{entry.reason}{entry.rootCause && <span className="block text-slate-400 mt-0.5">{entry.rootCause}</span>}</td>
                        <td className="p-2">{entry.operator || '—'}</td>
                        <td className="p-2">{entry.jarsCulled}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              ) : (
                <div className="empty-register">
                  <ScanLine className="w-5 h-5 text-slate-500" />
                  <p>No contamination events recorded.</p>
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
