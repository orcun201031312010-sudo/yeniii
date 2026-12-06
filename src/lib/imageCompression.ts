/**
 * Client-side receipt screenshot compressor for AI Vision Verification.
 * Downscales images to max width 1280px at 0.85 JPEG quality using an offscreen canvas.
 * Keeps timestamps and payout figures sharp while keeping payloads under 250KB.
 */
export async function compressReceiptImage(file: File): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    if (typeof (file as any).arrayBuffer === 'function') {
      const buf = Buffer.from(await file.arrayBuffer());
      return `data:${file.type || 'image/jpeg'};base64,${buf.toString('base64')}`;
    }
    return '';
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read receipt screenshot.'));
    reader.onload = () => {
      const src = String(reader.result);
      const img = new Image();
      img.onerror = () => resolve(src);
      img.onload = () => {
        try {
          const maxWidth = 1280;
          let width = img.naturalWidth || img.width;
          let height = img.naturalHeight || img.height;

          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(src);
            return;
          }

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);

          const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
          resolve(dataUrl);
        } catch {
          resolve(src);
        }
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}
