import { useCallback, useEffect, useState } from 'react';

import { ShipIPC } from 'renderer/stores/ipc';

export interface IuseStorage {
  canUpload: boolean;
  /** why uploads can't work, when they can't */
  why?: string;
  upload: (file: File, bucket?: string) => Promise<string>;
  uploadDefault: (file: File) => Promise<string>;
  uploading: boolean;
  promptUpload: (elem: HTMLElement) => Promise<File>;
}

function base64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      resolve(s.slice(s.indexOf(',') + 1));
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/**
 * Uploads go through the main process (ShipService.uploadFile), which picks
 * the ship's own S3 or Tlon's hosted storage as Tlon's app does; no storage
 * keys reach this window.
 */
export const useStorage = ({ accept = '*' } = { accept: '*' }): IuseStorage => {
  const [uploading, setUploading] = useState(false);
  const [status, setStatus] = useState<{ canUpload: boolean; why?: string }>();

  useEffect(() => {
    if (status) return;
    ShipIPC.storageStatus()
      .then(setStatus)
      .catch(() => setStatus({ canUpload: false }));
  }, [status]);

  const upload = useCallback(async (file: File): Promise<string> => {
    setUploading(true);
    try {
      const result = await ShipIPC.uploadFile({
        source: 'buffer',
        content: await base64(file),
        contentType: file.type,
        fileName: file.name,
      });
      if (!result || result.error || !result.Location) {
        throw new Error(result?.error || 'The upload failed.');
      }
      return result.Location;
    } finally {
      setUploading(false);
    }
  }, []);

  const uploadDefault = useCallback((file: File) => upload(file), [upload]);

  const promptUpload = useCallback(
    async (elem: HTMLElement): Promise<File> => {
      return await new Promise((resolve, reject) => {
        const fileSelector = document.createElement('input');
        fileSelector.setAttribute('type', 'file');
        fileSelector.setAttribute('accept', accept);
        fileSelector.style.visibility = 'hidden';
        fileSelector.addEventListener('change', () => {
          const files = fileSelector.files;
          if (!files || files.length <= 0) {
            reject();
          } else {
            elem.removeChild(fileSelector);
            resolve(files[0]);
          }
        });
        elem.appendChild(fileSelector);
        fileSelector.click();
      });
    },
    [accept]
  );

  return {
    canUpload: Boolean(status?.canUpload),
    why: status?.why,
    upload,
    uploadDefault,
    uploading,
    promptUpload,
  };
};
