import React, { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Trash2, Upload, X } from 'lucide-react';
import { getUserInitials } from '../../constants/navigation';
import { validateProfilePhotoFile } from '../../services/profile/profileService';
import { PROFILE_PHOTO_POLICY } from '../../types/profile';
import { FeedbackBanner } from '../FeedbackBanner';

interface ProfilePhotoEditorProps {
  fullName: string;
  currentImage: string | null;
  isOpen: boolean;
  isBusy: boolean;
  onSavePhoto: (file: File) => Promise<void>;
  onRemovePhoto: () => Promise<void>;
  onClose: () => void;
}

export function ProfilePhotoEditor({
  fullName,
  currentImage,
  isOpen,
  isBusy,
  onSavePhoto,
  onRemovePhoto,
  onClose,
}: ProfilePhotoEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSelectedFile(null);
      setPreviewUrl(null);
      setError(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isBusy, isOpen, onClose]);

  if (!isOpen) return null;

  const initials = getUserInitials(fullName);
  const displayedImage = previewUrl ?? currentImage;

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = event.target.files?.[0];
    if (!file) return;

    const validation = validateProfilePhotoFile(file);
    if (!validation.valid) {
      setSelectedFile(null);
      setPreviewUrl(null);
      setError(validation.error ?? 'Invalid image file.');
      event.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.startsWith('data:image/')) {
        setSelectedFile(file);
        setPreviewUrl(reader.result);
      } else {
        setError('Unable to preview the selected image. Please try another file.');
      }
    };
    reader.onerror = () => {
      setError('Failed to read the selected image file.');
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (!selectedFile || isBusy) return;
    setError(null);
    try {
      await onSavePhoto(selectedFile);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to save profile photo right now.',
      );
    }
  };

  const handleRemove = async () => {
    if (isBusy) return;
    setError(null);
    try {
      await onRemovePhoto();
      setSelectedFile(null);
      setPreviewUrl(null);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to remove profile photo right now.',
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#102342]/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-photo-editor-title"
    >
      <div className="w-full max-w-md rounded-3xl bg-[#FAF3E3] border border-[#102342]/16 p-5 sm:p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h2
              id="profile-photo-editor-title"
              className="text-lg font-bold tracking-tight text-[#102342]"
            >
              Profile Photograph
            </h2>
            <p className="text-xs text-[#102342]/70">
              Allowed formats: {PROFILE_PHOTO_POLICY.allowedLabel} · Max {PROFILE_PHOTO_POLICY.maxSizeLabel}
            </p>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close photo editor"
            className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 rounded-xl flex items-center justify-center text-[#102342]/70 hover:text-[#102342] hover:bg-[#102342]/8 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Live Preview Circle */}
        <div className="flex flex-col items-center gap-3 py-2">
          <div className="w-28 h-28 rounded-full overflow-hidden bg-[#102342] text-[#FFB020] ring-4 ring-[#F3E4C6] shadow-md flex items-center justify-center">
            {displayedImage ? (
              <img
                src={displayedImage}
                alt={`Profile preview for ${fullName}`}
                className="w-full h-full object-cover"
              />
            ) : (
              <span
                className="text-3xl font-bold tracking-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {initials}
              </span>
            )}
          </div>
          <p className="text-xs text-[#102342]/70 text-center">
            {selectedFile
              ? `Ready to save: ${selectedFile.name} (${(selectedFile.size / 1024).toFixed(0)} KB)`
              : currentImage
                ? 'Current profile photo'
                : 'Default initials avatar'}
          </p>
        </div>

        {error && <FeedbackBanner tone="error">{error}</FeedbackBanner>}

        {/* Hidden native file input */}
        <input
          ref={fileInputRef}
          type="file"
          accept={PROFILE_PHOTO_POLICY.allowedMimeTypes.join(',')}
          onChange={handleFileChange}
          className="sr-only"
          aria-label="Choose profile photo file"
        />

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#102342] hover:bg-[#1B345E] disabled:opacity-60 text-[#F3E4C6] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Upload className="w-4 h-4 text-[#FFB020]" aria-hidden="true" />
            <span>{selectedFile || currentImage ? 'Choose Different Photo' : 'Choose Photo'}</span>
          </button>

          {selectedFile && (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleSave}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#FFB020] hover:bg-[#ECA014] disabled:opacity-60 text-[#102342] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isBusy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Saving photo…</span>
                </>
              ) : (
                <>
                  <Camera className="w-4 h-4" aria-hidden="true" />
                  <span>Save Profile Photo</span>
                </>
              )}
            </button>
          )}

          {currentImage && (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleRemove}
              className="w-full min-h-[44px] px-4 rounded-xl border border-[#B91C1C]/30 hover:bg-[#FEF2F2] disabled:opacity-50 text-[#991B1B] font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              <span>Remove Current Photo</span>
            </button>
          )}
        </div>

        <FeedbackBanner tone="info" title="Development storage notice">
          Profile photos are validated locally and kept in browser memory for your active
          session only. Persistent object storage will connect via POST /profile/photo when
          the Python FastAPI backend is added.
        </FeedbackBanner>
      </div>
    </div>
  );
}
