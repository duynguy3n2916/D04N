import { useEffect, useState } from 'react';
import { Icon } from './Icon';

/* Phân trang dùng chung cho các danh sách quản lý: hiện "1–20 / 57 kết quả" và nút chuyển trang.
   resetKey đổi (vd. đổi bộ lọc, từ khóa) thì quay về trang 1. */

export function usePaged<T>(rows: T[], pageSize = 20, resetKey: unknown = '') {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  useEffect(() => { setPage(1); }, [JSON.stringify(resetKey)]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = Math.min(page, pages);
  return { page: cur, pages, setPage, pageSize, total: rows.length, items: rows.slice((cur - 1) * pageSize, cur * pageSize) };
}

export function Pager({ page, pages, total, pageSize, setPage, unit = 'kết quả' }: {
  page: number; pages: number; total: number; pageSize: number; setPage: (p: number) => void; unit?: string;
}) {
  if (!total) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  // tối đa 7 nút: 1 … (p-1) p (p+1) … N
  const nums: (number | '…')[] = [];
  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || Math.abs(i - page) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== '…') nums.push('…');
  }
  return (
    <nav className="pager" aria-label="Phân trang">
      <span className="pager-info">{pages > 1 ? `${from}–${to} / ` : ''}<b>{total}</b> {unit}</span>
      {pages > 1 && (
        <span className="pager-btns">
          <button type="button" className="pager-btn" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Trang trước"><Icon name="chevronLeft" size={16} /></button>
          {nums.map((n, i) => n === '…'
            ? <span key={`gap-${i}`} className="pager-gap">…</span>
            : <button key={n} type="button" className={`pager-btn ${n === page ? 'on' : ''}`} aria-current={n === page ? 'page' : undefined} onClick={() => setPage(n)}>{n}</button>)}
          <button type="button" className="pager-btn" disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Trang sau"><Icon name="chevronRight" size={16} /></button>
        </span>
      )}
    </nav>
  );
}
