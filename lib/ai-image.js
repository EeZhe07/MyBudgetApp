// Receipts and statement screenshots stay legible at 2000 px on the longest side,
// and a JPEG of that size uploads quickly over mobile data.
export const AI_IMAGE_MAX_SIDE = 2000;

// Returns the size to scale an image to before sending it to the AI, or null to keep it as is.
export function aiImageSize(width, height, maxSide = AI_IMAGE_MAX_SIDE) {
  if (!(width > 0) || !(height > 0)) return null;
  const longest = Math.max(width, height);
  if (longest <= maxSide) return null;
  const scale = maxSide / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}
