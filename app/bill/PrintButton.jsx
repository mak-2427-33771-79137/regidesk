'use client';
// Opens the browser's own print panel, where the bill can also be saved as PDF.
export default function PrintButton() {
  return <button className="primary sm" onClick={() => window.print()}>Print or save PDF</button>;
}
