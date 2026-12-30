export async function boundedText(request: Request | Response) {
  const reader = request.body?.getReader();
  if (!reader) return;
  const bytes = new Uint8Array(32768);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > bytes.length) {
      await reader.cancel();
      return;
    }
    bytes.set(value, length);
    length += value.length;
  }
  return new TextDecoder().decode(bytes.subarray(0, length));
}
