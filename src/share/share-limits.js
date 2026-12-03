export const MAX_SHARE_BYTES = 16 * 1024 * 1024;
export const MAX_SHARE_CHARS = 1 + Math.ceil(MAX_SHARE_BYTES * 4 / 3);
export const checkShareSize = (length, max = MAX_SHARE_BYTES) => {
  if (length > max) throw Error("El enlace compartido supera el límite de tamaño (16 MiB de datos)");
};
export const transformLimited = async (data, stream, max = MAX_SHARE_BYTES) => {
  let position = 0;
  const source = new ReadableStream({ pull(controller) {
    if (position === data.length) { controller.close(); return; }
    const end = Math.min(position + 16384, data.length);
    controller.enqueue(data.subarray(position, end));
    position = end;
  } });
  const reader = source.pipeThrough(stream).getReader();
  const parts = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      checkShareSize(total + value.byteLength, max);
      total += value.byteLength;
      parts.push(value);
    }
  } catch (error) {
    try { await reader.cancel(); } catch {}
    throw error;
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
};
export const createShareWriter = () => {
  let bytes = new Uint8Array(1024);
  let length = 0;
  const reserve = (count) => {
    const end = length + count;
    checkShareSize(end);
    if (end > bytes.length) {
      const next = new Uint8Array(Math.min(MAX_SHARE_BYTES, Math.max(end, bytes.length * 2)));
      next.set(bytes);
      bytes = next;
    }
  };
  return {
    push(value) { reserve(1); bytes[length++] = value; },
    append(value) { reserve(value.length); bytes.set(value, length); length += value.length; },
    finish() { return bytes.subarray(0, length); }
  };
};
