// Shrinks an uploaded picture in the browser so saved site settings stay small
// (serverless requests are limited to a few MB). Returns a JPEG/WebP data URL.
export function compressImage(file, { maxSize = 1600, quality = 0.82 } = {}) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read failed"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("decode failed"));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(reader.result);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const webp = canvas.toDataURL("image/webp", quality);
        const out = webp.startsWith("data:image/webp") ? webp : canvas.toDataURL("image/jpeg", quality);
        resolve(out.length < String(reader.result).length ? out : reader.result);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
