import { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '../lib/api';
import { loadPdfjs, PageCanvas } from '../pages/items/SlideItem';
import { ErrorBox, Spinner } from './ui';

/** Xem trước PDF bằng pdf.js (vẽ từng trang vào canvas). Không dùng iframe vì một số trình duyệt
 *  để trống khung PDF nhúng (tắt trình xem PDF, chặn plugin, hoặc tải file về thay vì hiển thị). */
export function PdfPreview({ path, title }: { path: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    let cancelled = false; let loaded: any = null;
    setDoc(null); setErr(null);
    loadPdfjs().then((pdfjs) => pdfjs.getDocument({ url: mediaUrl(path) }).promise)
      .then((d: any) => { loaded = d; if (!cancelled) setDoc(d); })
      .catch((e: any) => { if (!cancelled) setErr(e?.status === 404 || /404|Missing/i.test(String(e?.message)) ? 'Chưa có bản xem trước cho tài liệu này.' : 'Không mở được tài liệu để xem trước.'); });
    return () => { cancelled = true; loaded?.destroy?.(); };
  }, [path]);

  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(0, el.clientWidth - 24)));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  return (
    <div ref={box} className="doc-preview pdf-preview" aria-label={`Xem trước ${title}`}>
      {!doc && !err && <Spinner label="Đang mở tài liệu…" />}
      {err && <ErrorBox message={err} />}
      {doc && width > 0 && Array.from({ length: doc.numPages }, (_, i) => (
        <PageCanvas key={i} doc={doc} pageNo={i + 1} width={width} lazy={i > 1} />
      ))}
    </div>
  );
}
