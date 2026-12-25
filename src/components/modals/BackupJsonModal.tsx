import { memo, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Check, Copy, Download, Upload, X } from 'lucide-react';
import type { WatchlistValidationIssue } from '../../schemas/watchlistExport';
import type {
  WatchlistImportMode,
  WatchlistImportResult,
} from '../../services/watchlistBackup';

interface BackupJsonModalProps {
  open: boolean;
  walletCount: number;
  onClose: () => void;
  onExportJson: () => string;
  onImportJson: (rawJson: string, mode: WatchlistImportMode) => Promise<WatchlistImportResult>;
}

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
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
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
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[680px] rounded-[16px] bg-[#0E1116] border border-white/[0.08] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header (Frame 3 Blok 2B) */}
        <div className="px-6 py-4 border-b border-white/[0.04] flex items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-[14.5px] font-semibold text-[#F5F7FA]">
              Export / Import Watchlist JSON
            </h2>
            <span className="text-[11px] text-[#5A6372]">
              Skema v1 · Validasi Zod Strict
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal"
            className="p-1 rounded-md text-[#6E7785] hover:text-[#F5F7FA] hover:bg-white/[0.05] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Section 1: Export */}
        <div className="px-6 py-4 border-b border-white/[0.04] flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="text-[12.5px] font-semibold text-[#F5F7FA]">
              Cadangkan Watchlist Lokal ({walletCount} Wallet)
            </div>
            <div className="text-[11px] text-[#6E7785]">
              Termasuk label, catatan pribadi, tag &amp; status Pin · Tanpa cache harga
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyExport}
              className="h-[31px] px-3 rounded-[8px] hover:bg-white/[0.05] inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#8B94A3] hover:text-[#F5F7FA] transition-colors cursor-pointer"
            >
              {copiedExport ? (
                <Check className="w-3.5 h-3.5 text-[#22C55E]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedExport ? 'Tersalin' : 'Salin JSON'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadExport}
              className="h-[31px] px-3.5 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] border border-white/[0.09] inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#F5F7FA] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#8B94A3]" />
              <span>Export JSON</span>
            </button>
          </div>
        </div>

        {/* Section 2: Import (File Upload OR Direct JSON Paste) */}
        <div className="px-6 py-4 space-y-3.5 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[11.5px]">
              <span className="text-[#6E7785]">Mode Impor:</span>
              <button
                type="button"
                onClick={() => setImportMode('merge')}
                className={`px-2.5 py-1 rounded-[6px] transition-colors cursor-pointer ${
                  importMode === 'merge'
                    ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                    : 'text-[#6E7785] hover:text-[#E5E7EB]'
                }`}
              >
                Merge (Gabungkan)
              </button>
              <button
                type="button"
                onClick={() => setImportMode('replace')}
                className={`px-2.5 py-1 rounded-[6px] transition-colors cursor-pointer ${
                  importMode === 'replace'
                    ? 'bg-[#161B22] text-[#F5F7FA] font-semibold'
                    : 'text-[#6E7785] hover:text-[#E5E7EB]'
                }`}
              >
                Replace (Timpa Semua)
              </button>
            </div>

            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#D5DCE6] hover:text-[#F5F7FA] transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#D4F63D]" />
                <span>Pilih File .json</span>
              </button>
            </div>
          </div>

          <textarea
            rows={5}
            value={pastedJson}
            onChange={(e) => {
              setPastedJson(e.target.value);
              if (validationErrors.length > 0) setValidationErrors([]);
            }}
            placeholder='Atau tempel isi file JSON backup di sini: {"schemaVersion": 1, "exportedAt": "...", "wallets": [...]}'
            className="w-full rounded-[10px] bg-[#11141A] border border-white/[0.07] p-3 text-[11.5px] leading-[1.55] text-[#E5E7EB] placeholder:text-[#454D5A] num-mono focus:outline-none focus:border-white/[0.16] resize-y"
          />

          {/* Strict Zod Validation Error Box (Frame 3 Blok 2B) */}
          {validationErrors.length > 0 ? (
            <div
              role="alert"
              className="rounded-[10px] bg-[#1C1013] border border-[#EF4444]/[0.22] px-3.5 py-3 flex items-start gap-3"
            >
              <span className="w-[3px] self-stretch rounded-full bg-[#EF4444] shrink-0" />
              <div className="space-y-1 min-w-0">
                <div className="text-[12px] font-semibold text-[#FECACA]">
                  Validasi Zod Strict Gagal
                  {selectedFileName ? ` — File ${selectedFileName}` : ''} Ditolak (Data Lama
                  Aman)
                </div>
                <ul className="space-y-0.5 text-[11px] text-[#FCA5A5] num-mono">
                  {validationErrors.slice(0, 6).map((err, idx) => (
                    <li key={`${err.path}:${idx}`} className="break-words">
                      • {err.formatted}
                    </li>
                  ))}
                  {validationErrors.length > 6 ? (
                    <li className="text-[#8B94A3]">
                      ...dan {validationErrors.length - 6} error lainnya
                    </li>
                  ) : null}
                </ul>
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-[#5A6372]">
              {importMode === 'merge'
                ? 'Alamat duplikat dilewati agar catatan & Pin lama tetap utuh.'
                : 'Mode Replace mengganti seluruh watchlist secara atomik di Dexie.'}
            </span>
            <button
              type="button"
              onClick={() => void runImport(pastedJson)}
              disabled={!pastedJson.trim() || isImporting}
              className="h-[32px] px-4 rounded-[8px] bg-[#161B22] hover:bg-[#1E2530] disabled:opacity-40 border border-white/[0.10] text-[12px] font-semibold text-[#F5F7FA] transition-colors cursor-pointer"
            >
              {isImporting ? 'Memvalidasi...' : 'Validasi & Impor JSON'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
