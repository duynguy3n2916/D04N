import { useState } from 'react';
import { Button } from './ui';
import { SearchBox } from './Manage';
import { Select } from './Select';

/** Câu hỏi đã duyệt trong ngân hàng (chỉ những trường cần để chọn đề). */
export interface PickQuestion { item_id: string; question: string; lesson_id: string | null; difficulty?: string | null; status?: string }
export interface PickChapter { title: string; lessons: { code: string; title: string }[] }

const DIFF: Record<string, string> = { easy: 'Dễ', medium: 'Vừa', hard: 'Khó' };

/** Lấy ngẫu nhiên n phần tử khác nhau. */
export function sampleIds(ids: string[], n: number): string[] {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, Math.max(0, n));
}

/** Chọn phạm vi bài để lấy câu ngẫu nhiên: tick cả chương hoặc từng bài, kèm số câu đã duyệt của mỗi bài. */
export function LessonScopePicker({ chapters, value, onChange, countOf }: {
  chapters: PickChapter[]; value: string[]; onChange: (codes: string[]) => void; countOf: (code: string) => number;
}) {
  const on = new Set(value);
  const set = (codes: string[], checked: boolean) => {
    const next = new Set(on);
    codes.forEach((c) => (checked ? next.add(c) : next.delete(c)));
    onChange([...next]);
  };
  return (
    <div className="qp-scope">
      {chapters.map((ch, i) => {
        const codes = ch.lessons.map((l) => l.code).filter(Boolean);
        if (!codes.length) return null;
        const all = codes.every((c) => on.has(c));
        const n = codes.reduce((s, c) => s + countOf(c), 0);
        return (
          <div key={`${ch.title}-${i}`} className="qp-scope-ch">
            <label className="check qp-scope-head">
              <input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = !all && codes.some((c) => on.has(c)); }}
                onChange={(e) => set(codes, e.target.checked)} />
              <span>Cả chương: {ch.title}</span><span className="muted small">{n} câu</span>
            </label>
            {ch.lessons.filter((l) => l.code).map((l) => (
              <label key={l.code} className="check qp-scope-lesson">
                <input type="checkbox" checked={on.has(l.code)} onChange={(e) => set([l.code], e.target.checked)} />
                <span>{l.title}</span><span className="muted small">{countOf(l.code)} câu</span>
              </label>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Tự chọn câu hỏi cho đề: câu được nhóm theo chương → bài, lọc theo bài và từ khóa,
 * tick cả bài một lần, hoặc bấm “Chọn ngẫu nhiên” để máy chọn hộ N câu trong phần đang lọc.
 */
export function QuestionPicker({ chapters, questions, value, onChange }: {
  chapters: PickChapter[]; questions: PickQuestion[]; value: string[]; onChange: (ids: string[]) => void;
}) {
  const [lessonF, setLessonF] = useState('');
  const [q, setQ] = useState('');
  const [n, setN] = useState(5);
  const on = new Set(value);
  const match = (x: PickQuestion) => (!lessonF || x.lesson_id === lessonF) && (!q || x.question.toLowerCase().includes(q.toLowerCase()));
  const visible = questions.filter(match);
  const toggle = (ids: string[], checked: boolean) => {
    const next = value.filter((id) => !ids.includes(id));
    onChange(checked ? [...next, ...ids] : next);
  };
  const groups = chapters.flatMap((ch) => ch.lessons.filter((l) => l.code).map((l) => ({ ch: ch.title, ...l, qs: visible.filter((x) => x.lesson_id === l.code) })))
    .filter((g) => g.qs.length);
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
        <SearchBox value={q} onChange={setQ} placeholder="Tìm câu hỏi…" />
        <Select value={lessonF} onChange={setLessonF} variant="compact" aria-label="Lọc theo bài">
          <option value="">Tất cả bài</option>
          {chapters.map((ch, i) => <optgroup key={`${ch.title}-${i}`} label={ch.title}>
            {ch.lessons.filter((l) => l.code).map((l) => <option key={l.code} value={l.code}>{l.title}</option>)}
          </optgroup>)}
        </Select>
      </div>
      <div className="row qp-random" style={{ gap: 8, alignItems: 'center' }}>
        <span className="small">Chọn ngẫu nhiên</span>
        <input type="number" min={1} max={Math.max(1, visible.length)} value={n} onChange={(e) => setN(Number(e.target.value))} style={{ width: 72 }} aria-label="Số câu chọn ngẫu nhiên" />
        <span className="small">câu {lessonF ? 'trong bài đang lọc' : 'từ danh sách bên dưới'}</span>
        <Button type="button" size="sm" variant="soft" disabled={!visible.length || n < 1} onClick={() => onChange(sampleIds(visible.map((x) => x.item_id), n))}>Chọn</Button>
        <span style={{ flex: 1 }} />
        <span className="small" style={{ fontWeight: 700 }}>Đã chọn {value.length} câu</span>
        {!!value.length && <button type="button" className="linkbtn small" onClick={() => onChange([])}>Bỏ chọn hết</button>}
      </div>
      {!questions.length && <p className="small muted">Khóa học chưa có câu hỏi nào đã duyệt. Soạn và duyệt câu hỏi ở mục Ngân hàng câu hỏi trước.</p>}
      {!!questions.length && !groups.length && <p className="small muted">Không có câu nào khớp bộ lọc.</p>}
      <div className="qp-list">
        {groups.map((g) => {
          const ids = g.qs.map((x) => x.item_id);
          const all = ids.every((id) => on.has(id));
          return (
            <div key={g.code} className="qp-group">
              <label className="check qp-group-head">
                <input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = !all && ids.some((id) => on.has(id)); }}
                  onChange={(e) => toggle(ids, e.target.checked)} />
                <span><span className="muted small">{g.ch} · </span>{g.title}</span>
                <span className="muted small">{ids.filter((id) => on.has(id)).length}/{ids.length}</span>
              </label>
              {g.qs.map((x) => (
                <label key={x.item_id} className={`check qp-q ${on.has(x.item_id) ? 'on' : ''}`}>
                  <input type="checkbox" checked={on.has(x.item_id)} onChange={(e) => toggle([x.item_id], e.target.checked)} />
                  <span className="qp-q-text">{x.question}</span>
                  {x.difficulty && <span className="muted small">{DIFF[x.difficulty] || x.difficulty}</span>}
                </label>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
