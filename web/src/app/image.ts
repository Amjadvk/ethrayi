/** Long side of the image sent for reading. Big enough for thermal-paper small print. */
const MAX_SIDE = 2000;

function toDataUrl(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't prepare the photo.");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** A photo from the library, downscaled to a JPEG data URL. */
export async function photoDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try { return toDataUrl(bitmap, bitmap.width, bitmap.height); } finally { bitmap.close(); }
}

/** The current camera frame, at the camera's full resolution, downscaled. */
export function frameDataUrl(video: HTMLVideoElement): string {
  return toDataUrl(video, video.videoWidth, video.videoHeight);
}
