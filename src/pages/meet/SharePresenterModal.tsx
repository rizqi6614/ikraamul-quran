import React, { useState, useRef } from 'react';
import {
  MonitorUp,
  Film,
  FileImage,
  FileText,
  X,
  Volume2,
  Send,
  Info
} from 'lucide-react';

interface SharePresenterModalProps {
  onClose: () => void;
  onShareScreen: () => Promise<void>;
  onShareVideoFile: (file: File) => Promise<void>;
  onShareImageFiles: (files: File[]) => Promise<void>;
  onSendDocumentLink: (title: string, url: string) => Promise<void>;
  isScreenShareSupported: boolean;
}

export const SharePresenterModal: React.FC<SharePresenterModalProps> = ({
  onClose,
  onShareScreen,
  onShareVideoFile,
  onShareImageFiles,
  onSendDocumentLink,
  isScreenShareSupported
}) => {
  const [docTitle, setDocTitle] = useState('');
  const [docUrl, setDocUrl] = useState('');
  const [sendingLink, setSendingLink] = useState(false);

  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const handlePickVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    onClose();
    await onShareVideoFile(file);
  };

  const handlePickImages = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    onClose();
    await onShareImageFiles(files);
  };

  const handleSendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const url = docUrl.trim();
    if (!url) return;
    setSendingLink(true);
    try {
      await onSendDocumentLink(docTitle.trim() || 'Materi / Dokumen Meet', url);
      setDocTitle('');
      setDocUrl('');
      onClose();
    } finally {
      setSendingLink(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-slate-900 border border-slate-700 text-white rounded-3xl max-w-lg w-full p-5 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-blue-600/20 text-blue-300 border border-blue-500/30">
              Presentasi &amp; Materi
            </span>
            <h2 className="text-base sm:text-lg font-extrabold mt-1">
              Bagikan Layar, Dokumen &amp; Video
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Tampilkan PPT, Word, PDF, gambar slide, atau video beserta suaranya
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Option 1: Screen Share with Audio */}
        <button
          type="button"
          onClick={async () => {
            onClose();
            await onShareScreen();
          }}
          className={`w-full text-left p-4 rounded-2xl border transition flex items-start gap-3.5 cursor-pointer ${
            isScreenShareSupported
              ? 'bg-blue-600/15 hover:bg-blue-600/25 border-blue-500/40'
              : 'bg-slate-800/60 border-slate-700 opacity-75'
          }`}
        >
          <div className="w-11 h-11 rounded-2xl bg-blue-600 text-white flex items-center justify-center shrink-0">
            <MonitorUp className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="font-extrabold text-xs sm:text-sm text-white">
                Share Layar / Jendela / Tab
              </p>
              <span className="inline-flex items-center gap-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                <Volume2 className="w-2.5 h-2.5" />
                + Suara
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
              Terbaik untuk <strong>PowerPoint (PPT), Word, PDF, Excel, atau YouTube</strong>. Saat popup browser muncul, centang <strong>&ldquo;Bagikan audio tab/sistem&rdquo;</strong> agar suara ikut terdengar.
            </p>
            {!isScreenShareSupported && (
              <p className="text-[10px] text-amber-300 font-semibold mt-1">
                Browser HP ini belum mendukung share layar langsung — gunakan opsi Presentasi File di bawah!
              </p>
            )}
          </div>
        </button>

        {/* Hidden file inputs */}
        <input
          ref={videoInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/*"
          className="hidden"
          onChange={handlePickVideo}
        />
        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/*"
          multiple
          className="hidden"
          onChange={handlePickImages}
        />

        {/* Option 2 & 3: Local Video & Slide Images */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => videoInputRef.current?.click()}
            className="text-left p-3.5 rounded-2xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 hover:border-emerald-500/60 transition space-y-1.5 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-emerald-600/20 text-emerald-300 flex items-center justify-center">
              <Film className="w-4 h-4" />
            </div>
            <p className="font-bold text-xs text-white">Putar Video + Suara</p>
            <p className="text-[10px] text-slate-400 leading-relaxed">
              Pilih file MP4/WebM dari perangkat untuk diputar langsung bersama peserta.
            </p>
          </button>

          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="text-left p-3.5 rounded-2xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700 hover:border-amber-500/60 transition space-y-1.5 cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center">
              <FileImage className="w-4 h-4" />
            </div>
            <p className="font-bold text-xs text-white">Slide Gambar (PNG/JPG)</p>
            <p className="text-[10px] text-slate-400 leading-relaxed">
              Pilih 1 atau beberapa gambar materi untuk digeser sebagai slide presentasi.
            </p>
          </button>
        </div>

        {/* Option 4: Share Document Link to Chat (PPT/Word/PDF/Drive) */}
        <form
          onSubmit={handleSendLink}
          className="p-4 rounded-2xl bg-slate-800/60 border border-slate-700 space-y-2.5"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
            <FileText className="w-4 h-4 text-teal-400" />
            <span>Kirim Link Dokumen (PPT / Word / PDF / Drive) ke Chat</span>
          </div>
          <input
            type="text"
            value={docTitle}
            onChange={(e) => setDocTitle(e.target.value)}
            placeholder="Judul dokumen (misal: Materi Tajwid.pdf)"
            className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
          />
          <div className="flex gap-2">
            <input
              type="url"
              required
              value={docUrl}
              onChange={(e) => setDocUrl(e.target.value)}
              placeholder="https://drive.google.com/... atau link Canva/PDF"
              className="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={sendingLink}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Kirim</span>
            </button>
          </div>
          <p className="text-[10px] text-slate-400 flex items-start gap-1">
            <Info className="w-3 h-3 shrink-0 mt-0.5 text-slate-500" />
            <span>
              Semua peserta bisa langsung membuka/mengunduh file PDF, Word, atau PPT dari panel Chat.
            </span>
          </p>
        </form>
      </div>
    </div>
  );
};
