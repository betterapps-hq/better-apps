/** A one-page PDF with a title, padded to a size so it lists like a real file. */
export function samplePdf(title: string, size: number): Uint8Array<ArrayBuffer> {
  const text = title.replace(/[()\\]/g, "\\$&")
  const drawing = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
  ]
  let body = "%PDF-1.4\n"
  const offsets = objects.map((object, index) => {
    const offset = body.length
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  // Readers skip comments, so one makes up the size.
  body += `%${" ".repeat(Math.max(0, size - body.length - 260))}\n`
  const table = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")
  const size1 = objects.length + 1
  const end = `xref\n0 ${size1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${size1} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`
  return new TextEncoder().encode(body + end)
}
