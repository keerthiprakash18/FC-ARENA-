'use client';

import { confirmAction } from '@/components/fc/confirmation-provider';
import { FcNotice } from '@/components/fc/fc-ui';
import {
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  authenticatedRequest,
  authenticatedUpload,
} from '@/lib/auth-client';
import { prepareLogoUpload } from '@/lib/logo-upload';


const MAX_FILE_SIZE =
  15 * 1024 * 1024;


export function TournamentLogoUpload({
  tournamentId,
  initialUrl,
  onUploaded,
}: {
  tournamentId: string;
  initialUrl:
    string | null;
  onUploaded?: (nextUrl: string | null) => void;
}) {
  const inputRef =
    useRef<HTMLInputElement | null>(
      null,
    );

  const objectUrlRef =
    useRef<string | null>(
      null,
    );

  const [
    logoUrl,
    setLogoUrl,
  ] =
    useState<string | null>(
      initialUrl,
    );

  const [
    previewUrl,
    setPreviewUrl,
  ] =
    useState<string | null>(
      initialUrl,
    );

  const [
    dragging,
    setDragging,
  ] =
    useState(false);

  const [
    uploading,
    setUploading,
  ] =
    useState(false);

  const [
    removing,
    setRemoving,
  ] =
    useState(false);

  const [
    progress,
    setProgress,
  ] =
    useState(0);

  const [
    error,
    setError,
  ] =
    useState('');
  const [message, setMessage] = useState('');


  useEffect(() => {
    setLogoUrl(
      initialUrl,
    );

    setPreviewUrl(
      initialUrl,
    );
  }, [
    initialUrl,
  ]);


  useEffect(
    () => () => {
      if (
        objectUrlRef.current
      ) {
        URL.revokeObjectURL(
          objectUrlRef.current,
        );
      }
    },
    [],
  );


  function validateFile(
    file:
      File,
  ) {
    if (file.size === 0) {
      return 'Select a Tournament logo image to upload.';
    }

    if (
      file.size >
      MAX_FILE_SIZE
    ) {
      return 'Tournament logo source file must be 15 MB or smaller.';
    }

    return null;
  }


  function replaceLocalPreview(
    file:
      File,
  ) {
    if (
      objectUrlRef.current
    ) {
      URL.revokeObjectURL(
        objectUrlRef.current,
      );
    }

    const objectUrl =
      URL.createObjectURL(
        file,
      );

    objectUrlRef.current =
      objectUrl;

    setPreviewUrl(
      objectUrl,
    );
  }


  function clearLocalPreview() {
    if (
      objectUrlRef.current
    ) {
      URL.revokeObjectURL(
        objectUrlRef.current,
      );

      objectUrlRef.current =
        null;
    }
  }


  async function uploadFile(
    file:
      File,
  ) {
    const validationError =
      validateFile(
        file,
      );
    setMessage('');

    if (
      validationError
    ) {
      setError(
        validationError,
      );

      return;
    }

    const previousLogoUrl =
      logoUrl;

    setError(
      '',
    );

    setProgress(
      0,
    );

    replaceLocalPreview(
      file,
    );

    setUploading(
      true,
    );

    try {
      const preparedFile =
        await prepareLogoUpload(
          file,
          {
            maxOutputBytes:
              4 * 1024 * 1024,
            maxDimension: 1024,
            square: false,
            label: 'Tournament logo',
          },
        );

      const body =
        new FormData();

      body.append(
        'logo',
        preparedFile,
      );

      const response =
        await authenticatedUpload<{
          success: true;

          data: {
            message:
              string;

            logoUrl:
              string;
          };

          error: null;
        }>(
          `/tournaments/${tournamentId}/logo`,
          body,
          (
            nextProgress,
          ) =>
            setProgress(
              nextProgress,
            ),
        );

      clearLocalPreview();

      setLogoUrl(
        response
          .data
          .logoUrl,
      );
      onUploaded?.(response.data.logoUrl);

      setPreviewUrl(
        response
          .data
          .logoUrl,
      );

      setProgress(
        100,
      );
      setMessage('Tournament logo uploaded.');
    } catch (
      err
    ) {
      clearLocalPreview();

      setLogoUrl(
        previousLogoUrl,
      );

      setPreviewUrl(
        previousLogoUrl,
      );

      setError(
        err instanceof Error
          ? err.message
          : 'Unable to upload Tournament logo.',
      );
    } finally {
      setUploading(
        false,
      );
    }
  }


  async function removeLogo() {
    if (
      uploading ||
      removing
    ) {
      return;
    }

    if (
      !(await confirmAction(
        { title: 'Remove tournament logo?', description: 'Remove the current tournament logo? You can upload a new logo later.', confirmLabel: 'Remove logo', destructive: true },
      ))
    ) {
      return;
    }

    setRemoving(
      true,
    );
    setMessage('');

    setError(
      '',
    );

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/logo`,
        {
          method:
            'DELETE',
        },
      );

      clearLocalPreview();

      setLogoUrl(
        null,
      );
      onUploaded?.(null);

      setPreviewUrl(
        null,
      );

      setProgress(
        0,
      );
      setMessage('Tournament logo removed.');
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to remove Tournament logo.',
      );
    } finally {
      setRemoving(
        false,
      );
    }
  }


  function chooseFile() {
    if (
      uploading ||
      removing
    ) {
      return;
    }

    inputRef.current
      ?.click();
  }


  return (
    <section className="fc-logo-upload">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="theme-text text-sm font-bold">
            Tournament Logo
          </p>

          <p className="theme-muted mt-1 text-xs leading-5">
            Square image recommended, 512 × 512 px or larger.
          </p>
        </div>

        <span className="theme-muted rounded-full border border-[var(--theme-border)] bg-[var(--theme-secondary-background)] px-2.5 py-1 text-[10px] font-semibold tracking-wide">
          PNG · JPG · WEBP
        </span>
      </div>


      <input
        ref={
          inputRef
        }
        type="file"
        aria-label="Choose tournament logo"
        accept="image/png,image/jpeg,image/webp,image/*,.png,.jpg,.jpeg,.webp"
        className="sr-only"
        onChange={
          (
            event,
          ) => {
            const file =
              event
                .target
                .files?.[0];

            event.target.value =
              '';

            if (
              file
            ) {
              void uploadFile(
                file,
              );
            }
          }
        }
      />


      {previewUrl ? (
        <div
          className="fc-upload-preview mt-3 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-secondary-background)] p-4 sm:p-5"
          aria-busy={uploading || removing}
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-5">
            <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] shadow-sm sm:h-32 sm:w-32">
              <img
                src={
                  previewUrl
                }
                alt="Tournament logo preview"
                className="h-full w-full object-cover"
              />

              {uploading ? (
                <div className="absolute inset-0 grid place-items-center bg-[#0c1722]/70 text-xs font-bold text-white backdrop-blur-sm">
                  {progress}%
                </div>
              ) : null}
            </div>


            <div className="min-w-0 flex-1">
              <p className="theme-text text-sm font-semibold">
                Logo Preview
              </p>

              <p className="theme-muted mt-1 text-xs leading-5">
                Displayed across tournament cards, standings, fixtures, and award races.
              </p>


              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={
                    uploading ||
                    removing
                  }
                  onClick={
                    chooseFile
                  }
                  className="theme-secondary-button min-h-11 rounded-xl border border-[var(--theme-border)] px-4 text-sm font-semibold transition active:scale-[0.98] disabled:opacity-40"
                >
                  {uploading
                    ? 'Uploading...'
                    : 'Change Logo'}
                </button>

                <button
                  type="button"
                  disabled={
                    uploading ||
                    removing
                  }
                  onClick={() =>
                    void removeLogo()
                  }
                  className="min-h-11 rounded-xl border border-[var(--theme-danger)]/35 bg-[var(--theme-danger-soft)] px-4 text-sm font-semibold text-[var(--theme-danger)] transition active:scale-[0.98] disabled:opacity-40"
                >
                  {removing
                    ? 'Removing...'
                    : 'Remove Logo'}
                </button>
              </div>
            </div>
          </div>


          {uploading ? (
            <div className="mt-4">
              <progress className="fc-upload-progress" value={progress} max={100} aria-label="Tournament logo upload progress" />
              <p role="status" className="theme-muted mt-2 text-xs">Uploading tournament logo · {progress}%</p>
            </div>
          ) : null}
        </div>
      ) : (
        <button
          type="button"
          disabled={
            uploading ||
            removing
          }
          onClick={
            chooseFile
          }
          onDragEnter={
            (
              event,
            ) => {
              event.preventDefault();

              setDragging(
                true,
              );
            }
          }
          onDragOver={
            (
              event,
            ) => {
              event.preventDefault();

              event.dataTransfer.dropEffect =
                'copy';

              setDragging(
                true,
              );
            }
          }
          onDragLeave={
            (
              event,
            ) => {
              event.preventDefault();

              setDragging(
                false,
              );
            }
          }
          onDrop={
            (
              event,
            ) => {
              event.preventDefault();

              setDragging(
                false,
              );

              const file =
                event
                  .dataTransfer
                  .files?.[0];

              if (
                file
              ) {
                void uploadFile(
                  file,
                );
              }
            }
          }
          className={`mt-3 flex min-h-[168px] w-full flex-col items-center justify-center rounded-2xl border border-dashed px-5 py-7 text-center transition duration-150 active:scale-[0.99] ${
            dragging
              ? 'border-[var(--theme-primary)] bg-[var(--theme-primary)]/10'
              : 'border-[var(--theme-border)] bg-[var(--theme-secondary-background)] hover:border-[var(--theme-primary)]/60'
          }`}
        >
          <span className="grid h-12 w-12 place-items-center rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] text-2xl font-medium text-[var(--theme-text)] shadow-sm">
            +
          </span>

          <span className="theme-text mt-3.5 text-sm font-semibold">
            Upload Logo
          </span>

          <span className="theme-muted mt-1.5 max-w-sm text-xs leading-5">
            Tap to pick an image from your device, or drag and drop on desktop.
          </span>

          <span className="theme-muted mt-2.5 text-[11px] font-medium">
            Maximum file size: 15 MB
          </span>
        </button>
      )}


      <div className={error || message ? 'mt-3' : ''}><FcNotice tone="error">{error}</FcNotice><FcNotice>{message}</FcNotice></div>
    </section>
  );
}
