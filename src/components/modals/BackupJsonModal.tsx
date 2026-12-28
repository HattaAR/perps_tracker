import { memo, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AlertTriangle, Check, Copy, Download, Upload, X } from 'lucide-react';
import type { WatchlistValidationIssue } from '../../schemas/watchlistExport';
import type {
  WatchlistImportMode,
  WatchlistImportResult,
} from '../../services/watchlistBackup';
import { Button, SegmentedControl, type SegmentedOption } from '../ui/Primitives';

interface BackupJsonModalProps {
  open: boolean;
  walletCount: number;
  onClose: () => void;
  onExportJson: () => string;
  onImportJson: (rawJson: string, mode: WatchlistImportMode) => Promise<WatchlistImportResult>;
}

const IMPORT_MODE_OPTIONS: readonly SegmentedOption<WatchlistImportMode>[] = [
  { value: 'merge', label: 'Merge (Gabungkan)' },
  { value: 'replace', label: 'Replace (Timpa Semua)' },
];

export const BackupJsonModal = memo(function BackupJsonModal({
  open,
  walletCount,
  onClose,
  onExportJson,
  onImportJson,
}: BackupJsonModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const [importMode, setImportMode] = useState<WatchlistImportMode>('merge');
  const [pastedJson, setPastedJson] = useState('');
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [copiedExport, setCopiedExport] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [validationErrors, setValidationErrors] = useState<WatchlistValidationIssue[]>([]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleDownloadExport = () => {
    const json = onExportJson();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement('a');
    link.href = url;
    link.download = `hl-tracker-watchlist-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCopyExport = async () => {
    try {
      await navigator.clipboard.writeText(onExportJson());
      setCopiedExport(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedExport(false);
      }, 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const runImport = async (rawJson: string) => {
    if (!rawJson.trim() || isImporting) return;
    setIsImporting(true);
    setValidationErrors([]);
    try {
      const result = await onImportJson(rawJson, importMode);
      if (!result.ok) {
        setValidationErrors(
          result.issues.length > 0
            ? result.issues
            : [
                {
                  path: 'root',
                  message: result.error ?? 'Validasi gagal',
                  formatted: result.error ?? 'Validasi gagal',
                },
              ],
        );
        return;
      }
      setPastedJson('');
      setSelectedFileName(null);
      setValidationErrors([]);
      onClose();
    } finally {
      setIsImporting(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    const text = await file.text();
    setPastedJson(text);
    setValidationErrors([]);
    e.target.value = '';
    await runImport(text);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export / Import Watchlist JSON"
      data-testid="backup-json-modal"
      className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-[640px] rounded-t-[14px] sm:rounded-[10px] bg-surface-panel border-t sm:border border-white/[0.12] overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden pt-2 pb-0.5 flex justify-center bg-rail shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-white/[0.18]" />
        </div>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-rail border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-baseline gap-2.5 min-w-0">
            <h2 className="text-[15px] font-semibold text-text-primary">
              Export / Import Watchlist JSON
            </h2>
            <span className="text-[11px] text-text-muted">Skema v1 · Validasi Zod Strict</span>
          </div>
          <Button
            variant="secondary"
            size="icon"
            onClick={onClose}
            aria-label="Tutup modal"
            className="shrink-0"
          >
            <X className="w-4 h-4 text-text-secondary" />
          </Button>
        </div>

        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="space-y-0.5 min-w-0">
            <div className="text-[12.5px] font-semibold text-text-primary">
              Cadangkan Watchlist Lokal (<span className="num-mono">{walletCount}</span> Wallet)
            </div>
            <div className="text-[11px] text-text-muted">
              Termasuk label, catatan pribadi, tag &amp; status Pin · Tanpa cache harga
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => void handleCopyExport()}>
              {copiedExport ? (
                <Check className="w-3.5 h-3.5 text-perp-long" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-text-secondary" />
              )}
              <span>{copiedExport ? 'Tersalin' : 'Salin JSON'}</span>
            </Button>
            <Button variant="secondary" size="sm" onClick={handleDownloadExport}>
              <Download className="w-3.5 h-3.5 text-text-secondary" />
              <span>Export JSON</span>
            </Button>
          </div>
        </div>

        <div className="px-4 sm:px-5 py-4 space-y-3.5 overflow-y-auto overscroll-contain">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
              <span className="text-text-secondary">Mode Impor:</span>
              <SegmentedControl
                options={IMPORT_MODE_OPTIONS}
                value={importMode}
                onChange={setImportMode}
                ariaLabel="Mode impor watchlist JSON"
                size="xs"
                accentActive
              />
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleFileChange}
                className="hidden"
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="w-3.5 h-3.5 text-accent-brand" />
                <span>Pilih File .json</span>
              </Button>
            </div>
          </div>

          <textarea
            rows={5}
            value={pastedJson}
            onChange={(e) => {
              setPastedJson(e.target.value);
              if (validationErrors.length > 0) setValidationErrors([]);
            }}
            aria-label="Tempel isi file JSON backup"
            placeholder='Tempel isi file JSON backup di sini: {"schemaVersion": 1, "exportedAt": "...", "wallets": [...]}'
            className="w-full rounded-[7px] bg-surface-input border border-border-default hover:border-border-strong focus:border-accent-brand-border p-3 text-[16px] sm:text-[11.5px] leading-[1.55] text-text-body placeholder:text-text-dim num-mono resize-y transition-colors"
          />

          {validationErrors.length > 0 ? (
            <div
              role="alert"
              data-testid="backup-zod-error"
              className="rounded-[7px] bg-[#191012] border border-[#E55353]/30 px-3.5 py-3 flex items-start gap-2.5"
            >
              <AlertTriangle
                className="w-4 h-4 text-perp-short shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1 min-w-0">
                <div className="text-[12px] font-semibold text-[#FECACA]">
                  Validasi Zod Strict Gagal
                  {selectedFileName ? ` — File ${selectedFileName}` : ''} Ditolak (Data Lama Aman)
                </div>
                <ul className="space-y-0.5 text-[11px] text-[#FCA5A5] num-mono">
                  {validationErrors.slice(0, 6).map((err, idx) => (
                    <li key={`${err.path}:${idx}`} className="break-words">
                      • {err.formatted}
                    </li>
                  ))}
                  {validationErrors.length > 6 ? (
                    <li className="text-text-secondary">
                      ...dan {validationErrors.length - 6} error lainnya
                    </li>
                  ) : null}
                </ul>
              </div>
            </div>
          ) : null}
        </div>

        <div className="px-4 sm:px-5 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:py-3.5 bg-rail border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <span className="text-[11px] text-text-muted">
            {importMode === 'merge'
              ? 'Alamat duplikat dilewati agar catatan & Pin lama tetap utuh.'
              : 'Mode Replace mengganti seluruh watchlist secara atomik di Dexie.'}
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="ghost" size="sm" onClick={onClose}>
              Tutup
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void runImport(pastedJson)}
              disabled={!pastedJson.trim() || isImporting}
            >
              {isImporting ? 'Memvalidasi...' : 'Validasi & Impor JSON'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
});
