/** A file's size, such as "1.2 MB". */
export function fileSize(bytes: number): string {
  const kilobytes = bytes / 1024
  return kilobytes < 1000 ? `${Math.max(1, Math.round(kilobytes))} KB` : `${Number((kilobytes / 1024).toFixed(1))} MB`
}
