import { useState } from 'react';
import { PageHeader } from '../../components/AppShell';
import { Icon, type IconName } from '../../components/Icon';
import { Drawer, FilterPills, PillSelect, SearchBox, StatusTag, Toolbar } from '../../components/Manage';
import { Button, confirmDialog, Empty, ErrorBox, Field, Modal, Spinner, useToast } from '../../components/ui';
import { Select } from '../../components/Select';
import { Pager, usePaged } from '../../components/Pager';
import { PdfPreview } from '../../components/PdfPreview';
import { api, errorText, mediaUrl, pollJob, uploadLabel } from '../../lib/api';
import { useAsync } from '../../lib/hooks';
import { CourseScope, UNASSIGNED, knownLesson, scopeLessons, useCourseTrees, useScope, type ScopeCourse } from '../../components/CourseScope';

interface Doc { document_id: string; title: string; source_type: string; source_id: string | null; status: string; error: string | null; version: number; lesson_id: string | null; class_id: string | null; chunks: number; created_at: string }
interface Chunk { chunk_index: number; page: number | null; section: string | null; start_time: number | null; content: string }

const STATUS: Record<string, { tone: 'ok' | 'wait' | 'bad' | 'muted'; label: string }> = {
  ready: { tone: 'ok', label: 'Tutor đang dùng' }, paused: { tone: 'muted', label: 'Đã tắt cho Tutor' },
  processing: { tone: 'wait', label: 'Đang xử lý' }, pending: { tone: 'wait', label: 'Chờ xử lý' },
  failed: { tone: 'bad', label: 'Lỗi xử lý' }, deleted: { tone: 'muted', label: 'Đã xóa' },
};
/** Tài liệu toàn ảnh: học sinh vẫn xem được nhưng Tutor không có chữ để dùng. */
const statusOf = (d: Doc) => (d.status === 'ready' && d.chunks === 0 ? { tone: 'muted' as const, label: 'Chỉ hiển thị (không có chữ)' } : STATUS[d.status] || { tone: 'muted' as const, label: d.status });
const STATUS_HELP = 'Tutor đang dùng: AI được trích các đoạn của học liệu này để trả lời học sinh. Đã tắt: vẫn giữ, nhưng Tutor không dùng. Lỗi xử lý: bấm “Xử lý lại”.';
type Kind = '' | 'file' | 'lesson' | 'video';
const kindOf = (d: Doc): Kind => (d.source_type === 'video' ? 'video' : d.source_type === 'lesson' ? 'lesson' : 'file');
/** Bộ lọc loại chi tiết: PDF, PPTX, tài liệu khác, bài đọc, phụ đề video. */
type TypeFilter = '' | 'pdf' | 'pptx' | 'other' | 'lesson' | 'video';
const typeOf = (d: Doc): TypeFilter => (d.source_type === 'pdf' || d.source_type === 'pptx' || d.source_type === 'lesson' || d.source_type === 'video') ? d.source_type : 'other';
const KIND_ICON: Record<Exclude<Kind, ''>, IconName> = { file: 'doc', lesson: 'book', video: 'video' };
const typeLabel = (d: Doc) => (d.source_type === 'video' ? 'Phụ đề video' : d.source_type === 'lesson' ? 'Bài đọc' : d.source_type.toUpperCase());
const FILE_TYPES = ['pdf', 'pptx', 'docx', 'txt', 'md'];

/** Học liệu trong Knowledge Base: tài liệu, bài đọc, phụ đề video đã được chia đoạn để Tutor truy xuất. */
export function Documents() {
  const toast = useToast();
  const trees = useCourseTrees();
  const [scope, setScope] = useScope('docs');
  const docs = useAsync((s) => api<Doc[]>('/ai/documents', { signal: s }), [], 'teach/docs');
  const [view, setView] = useState<Doc | null>(null);
  const [adding, setAdding] = useState(false);
  const setEnabled = async (d: Doc, enabled: boolean) => {
    try { await api(`/ai/documents/${d.document_id}`, { method: 'PATCH', json: { enabled } }); toast(enabled ? 'Tutor sẽ dùng học liệu này' : 'Đã tắt học liệu này cho Tutor', 'success'); docs.reload(); }
    catch (e) { toast(errorText(e), 'error'); }
  };
  const reindex = async (d: Doc) => {
    try {
      const r = await api<{ job_id?: string }>(`/ai/documents/${d.document_id}/reindex`, { method: 'POST' });
      toast('Đang xử lý lại…', 'info'); docs.reload();
      if (r.job_id) { const j = await pollJob(r.job_id); toast(j.status === 'failed' ? (j.error || 'Xử lý lại thất bại') : 'Đã xử lý lại xong', j.status === 'failed' ? 'error' : 'success'); }
    } catch (e) { toast(errorText(e), 'error'); }
    finally { docs.reload(); }
  };
  const remove = async (d: Doc) => {
    if (!await confirmDialog(`Xóa “${d.title}” khỏi Knowledge Base?`, { danger: true, okLabel: 'Xóa' })) return;
    try { await api(`/ai/documents/${d.document_id}`, { method: 'DELETE' }); docs.reload(); } catch (e) { toast(errorText(e), 'error'); }
  };

  const [q, setQ] = useState('');
  const [kind, setKind] = useState<TypeFilter>('');
  const everything = docs.data || [];
  // học liệu thuộc bài nào: theo mã bài (lesson_id của tài liệu = mã bài, vd. BH-000001)
  const inScope = scopeLessons(trees.data, scope);
  const codes = inScope ? new Set(inScope.map((l) => l.code)) : null;
  const all = scope.course === UNASSIGNED ? everything.filter((d) => !knownLesson(trees.data, d.lesson_id))
    : codes ? everything.filter((d) => !!d.lesson_id && codes.has(d.lesson_id)) : everything;
  const lessonTitle = new Map((trees.data || []).flatMap((c) => c.lessons.map((l) => [l.code, l.title] as const)));
  const ql = q.trim().toLowerCase();
  const rows = all.filter((d) => (!kind || typeOf(d) === kind) && (!ql || d.title.toLowerCase().includes(ql) || (d.lesson_id && (lessonTitle.get(d.lesson_id) || '').toLowerCase().includes(ql))));
  const paged = usePaged(rows, 20, [scope, kind, q]);
  const count = (k: TypeFilter) => all.filter((d) => typeOf(d) === k).length;
  const failed = all.filter((d) => d.status === 'failed').length;

  return (
    <>
      <PageHeader title="Học liệu" sub="Những gì Tutor AI được phép dùng để trả lời: tài liệu, bài đọc và phụ đề video của từng bài."
        actions={<Button icon="plus" disabled={!trees.data?.length} onClick={() => setAdding(true)}>Thêm học liệu</Button>} />
      <CourseScope courses={trees.data} loading={trees.loading || docs.loading} error={trees.error || docs.error} onRetry={() => { trees.reload(); docs.reload(); }}
        scope={scope} onChange={setScope} unit="học liệu"
        compactLessons
        countLesson={(l) => everything.filter((d) => d.lesson_id === l.code).length}
        unassigned={everything.filter((d) => !knownLesson(trees.data, d.lesson_id)).length}>
      <Toolbar>
        <SearchBox value={q} onChange={setQ} placeholder="Tìm học liệu…" />
        <PillSelect label="Loại học liệu" value={kind} onChange={(v) => setKind(v as TypeFilter)}>
          <option value="">Mọi loại ({all.length})</option>
          <option value="pdf">PDF ({count('pdf')})</option>
          <option value="pptx">PPTX ({count('pptx')})</option>
          <option value="other">DOCX, TXT, MD ({count('other')})</option>
          <option value="lesson">Bài đọc ({count('lesson')})</option>
          <option value="video">Phụ đề video ({count('video')})</option>
        </PillSelect>
        <span className="grow" />
        {failed > 0 && <StatusTag tone="bad">{failed} học liệu lỗi</StatusTag>}
      </Toolbar>
      {docs.data && !all.length && <Empty title={scope.lesson ? 'Bài này chưa có học liệu' : 'Chưa có học liệu ở đây'}>Bấm “Thêm học liệu” để tải tài liệu hoặc soạn bài đọc. Bài đọc và phụ đề video được thêm tự động.</Empty>}
      {!!all.length && !rows.length && <Empty title="Không có học liệu nào khớp">Thử bỏ bớt bộ lọc hoặc từ khóa.</Empty>}
      {!!rows.length && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Tên</th><th>Bài</th><th><span title={STATUS_HELP} style={{ cursor: 'help', borderBottom: '1px dotted currentColor' }}>Trạng thái trong Tutor</span></th><th>Số đoạn</th><th className="td-actions"><span className="sr-only">Thao tác</span></th></tr></thead>
            <tbody>
              {paged.items.map((d) => (
                <tr key={d.document_id} className={`row-click ${view?.document_id === d.document_id ? 'row-on' : ''}`} onClick={() => setView(d)}>
                  <td className="td-main">
                    <span className="doc-cell"><span className={`doc-ico doc-${kindOf(d)}`}><Icon name={KIND_ICON[kindOf(d) as Exclude<Kind, ''>]} size={18} /></span>
                      <span style={{ minWidth: 0 }}><strong>{d.title}</strong><span className="td-sub">{typeLabel(d)}{d.version > 1 ? ` · phiên bản ${d.version}` : ''}</span></span></span>
                  </td>
                  <td>{d.lesson_id ? (lessonTitle.get(d.lesson_id) || d.lesson_id) : '—'}</td>
                  <td><StatusTag tone={statusOf(d).tone}>{statusOf(d).label}</StatusTag>{d.error && <span className="td-sub" style={{ color: d.status === 'failed' ? 'var(--red-text)' : undefined }}>{d.error}</span>}</td>
                  <td className="td-num">{d.chunks}</td>
                  <td className="td-actions" onClick={(e) => e.stopPropagation()}>
                    <details className="ce-action-menu">
                      <summary aria-label="Thao tác học liệu" title="Thao tác"><Icon name="moreHorizontal" size={20} /></summary>
                      <div className="ce-action-menu-popover" onClick={(e) => (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open')}>
                        <button type="button" onClick={() => setView(d)}><Icon name="eye" size={16} />Xem chi tiết</button>
                        {FILE_TYPES.includes(d.source_type) && <a href={mediaUrl(`/ai/documents/${d.document_id}/file`)} target="_blank" rel="noreferrer"><Icon name="external" size={16} />Mở file gốc</a>}
                        {d.status === 'ready' && d.chunks > 0 && <button type="button" onClick={() => setEnabled(d, false)}><Icon name="eyeOff" size={16} />Tắt cho Tutor</button>}
                        {d.status === 'paused' && <button type="button" onClick={() => setEnabled(d, true)}><Icon name="check" size={16} />Bật lại cho Tutor</button>}
                        {FILE_TYPES.includes(d.source_type) && (d.status === 'failed' || d.status === 'ready' || d.status === 'paused') && <button type="button" onClick={() => reindex(d)}><Icon name="refresh" size={16} />Xử lý lại</button>}
                        <button type="button" className="danger" onClick={() => remove(d)}><Icon name="trash" size={16} />Xóa</button>
                      </div>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager {...paged} unit="học liệu" />
      </CourseScope>
      {adding && trees.data && <AddMaterialDialog courses={trees.data} initialCourse={scope.course !== UNASSIGNED ? scope.course : ''} initialLesson={scope.lesson}
        onClose={() => setAdding(false)} onDone={() => { setAdding(false); docs.reload(); }} />}
      {view && <DocDrawer key={view.document_id} doc={view} lessonName={view.lesson_id ? lessonTitle.get(view.lesson_id) : undefined} onClose={() => setView(null)} />}
    </>
  );
}

/** Popup "Thêm học liệu": cùng các trường như thêm mục ở trang Khóa học (khóa → bài, tiêu đề, file hoặc bài đọc). */
function AddMaterialDialog({ courses, initialCourse, initialLesson, onClose, onDone }: {
  courses: ScopeCourse[]; initialCourse: string; initialLesson: string; onClose: () => void; onDone: () => void;
}) {
  const toast = useToast();
  const [courseId, setCourseId] = useState(courses.some((c) => c.course_id === initialCourse) ? initialCourse : (courses.length === 1 ? courses[0].course_id : ''));
  const course = courses.find((c) => c.course_id === courseId);
  const [lessonCode, setLessonCode] = useState(course?.lessons.some((l) => l.code === initialLesson) ? initialLesson : '');
  const lesson = course?.lessons.find((l) => l.code === lessonCode);
  const [mode, setMode] = useState<'file' | 'reading'>('file');
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const valid = !!lesson && (mode === 'file' ? !!file : !!title.trim() && content.trim().length >= 20);
  const submit = async () => {
    if (!lesson) return;
    setBusy(true); setErr(null);
    try {
      if (mode === 'reading') {
        await api(`/ai/lessons/${lesson.lesson_id}/items`, { json: { type: 'reading', title: title.trim(), content_md: content } });
        toast('Đã thêm bài đọc vào bài học', 'success');
      } else {
        const f = file!;
        const named = title.trim() && !f.name.startsWith(title.trim()) ? new File([f], `${title.trim()}.${f.name.split('.').pop()}`, { type: f.type }) : f;
        const fd = new FormData(); fd.append('file', named); fd.append('lesson_id', lesson.code);
        setMsg(uploadLabel(0, f.size));
        const r = await api<{ job_id?: string; duplicate?: boolean; message?: string }>('/ai/documents/index', { form: fd, onProgress: (p) => setMsg(uploadLabel(p, f.size)) });
        if (r.duplicate) toast(r.message || 'Tài liệu đã có', 'info');
        else if (r.job_id) {
          const j = await pollJob(r.job_id, (x) => setMsg(`Đang xử lý ${f.name}… ${x.progress != null ? Math.round(x.progress * 100) + '%' : ''}`));
          if (j.status === 'failed') throw new Error(j.error || 'Xử lý thất bại');
          toast('Đã nạp tài liệu vào Knowledge Base', 'success');
        }
      }
      onDone();
    } catch (e) { setErr(errorText(e)); setMsg(null); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title="Thêm học liệu" dismissable={!busy} wide={mode === 'reading'}>
      <form className="modal-body" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) submit(); }}>
        <Field label="Khóa học">
          <Select value={courseId} disabled={busy} onChange={(v) => { setCourseId(v); setLessonCode(''); }}>
            <option value="">— Chọn khóa học —</option>
            {courses.map((c) => <option key={c.course_id} value={c.course_id}>{c.title}</option>)}
          </Select>
        </Field>
        {course && (
          <Field label="Bài học">
            <Select value={lessonCode} disabled={busy} onChange={setLessonCode}>
              <option value="">— Chọn bài học —</option>
              {course.chapters.map((ch, i) => <optgroup key={i} label={ch.title}>
                {ch.lessons.filter((l) => l.code).map((l) => <option key={l.lesson_id} value={l.code}>{l.title}</option>)}
              </optgroup>)}
            </Select>
          </Field>
        )}
        {course && !course.lessons.length && <p className="small muted">Khóa học chưa có bài. Thêm chương và bài học trong mục Khóa học trước.</p>}
        <FilterPills<'file' | 'reading'> label="Loại học liệu" value={mode} onChange={setMode}
          options={[{ id: 'file', label: 'Tài liệu (PDF, PPTX, DOCX…)' }, { id: 'reading', label: 'Bài đọc' }]} />
        <Field label="Tiêu đề" hint={mode === 'file' ? 'Để trống thì dùng tên file.' : undefined}>
          <input value={title} disabled={busy} onChange={(e) => setTitle(e.target.value)} placeholder={mode === 'file' ? 'VD: Slide chương 1' : 'VD: Tóm tắt lớp và đối tượng'} />
        </Field>
        {mode === 'file' ? (
          <Field label="File (PDF, PPTX, DOCX, TXT, MD)">
            <input type="file" disabled={busy} accept=".pdf,.docx,.pptx,.txt,.md" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </Field>
        ) : (
          <Field label="Nội dung (Markdown)" hint="Ít nhất 20 ký tự. Bài đọc được thêm vào bài học và Tutor dùng được ngay.">
            <textarea rows={12} value={content} disabled={busy} onChange={(e) => setContent(e.target.value)} placeholder="## Ý chính&#10;..." />
          </Field>
        )}
        {msg && <div className="notice" aria-live="polite">{msg}</div>}
        {err && <ErrorBox message={err} />}
        <div className="modal-actions">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="submit" disabled={!valid} loading={busy}>{mode === 'file' ? 'Tải lên' : 'Thêm bài đọc'}</Button>
        </div>
      </form>
    </Modal>
  );
}

/** Ngăn bên phải: xem trước file PDF và các đoạn Tutor dùng để trả lời. */
function DocDrawer({ doc, lessonName, onClose }: { doc: Doc; lessonName?: string; onClose: () => void }) {
  const isPdf = doc.source_type === 'pdf' || doc.source_type === 'pptx';
  const [tab, setTab] = useState<'preview' | 'chunks'>(isPdf ? 'preview' : 'chunks');
  const r = useAsync((s) => api<{ chunks: Chunk[] }>(`/ai/documents/${doc.document_id}/chunks?limit=200`, { signal: s }), [doc.document_id]);
  return (
    <Drawer title={doc.title} onClose={onClose} wide={isPdf && tab === 'preview'}>
      <div className="row" style={{ gap: 8 }}>
        <StatusTag tone={statusOf(doc).tone}>{statusOf(doc).label}</StatusTag>
        <span className="muted small">{typeLabel(doc)} · {doc.chunks} đoạn{doc.lesson_id ? ` · ${lessonName || `bài ${doc.lesson_id}`}` : ''}</span>
      </div>
      {isPdf && <FilterPills label="Chế độ xem" value={tab} onChange={setTab} options={[{ id: 'preview', label: 'Xem trước' }, { id: 'chunks', label: 'Các đoạn cho Tutor' }]} />}
      {tab === 'preview' && isPdf ? (
        <PdfPreview title={doc.title} path={`/ai/documents/${doc.document_id}/${doc.source_type === 'pdf' ? 'file' : 'preview.pdf'}`} />
      ) : (
        <>
          <p className="muted small chunk-help">
            Tutor không đọc cả tài liệu một lúc. Hệ thống chia học liệu thành các đoạn ngắn dưới đây; khi học sinh hỏi,
            Tutor tìm vài đoạn khớp nhất với câu hỏi rồi trả lời dựa trên chúng và ghi nguồn (trang, mục, mốc thời gian).
            Đoạn nào sai hoặc thiếu thì sửa tài liệu gốc rồi tải lại.
          </p>
          {r.data && !r.data.chunks.length && <Empty title="Không có đoạn nào">Tài liệu này không có chữ để Tutor dùng (vd. slide toàn ảnh). Học sinh vẫn xem được.</Empty>}
          {r.loading && <Spinner />}
          {r.error && <ErrorBox message={r.error} />}
          {r.data?.chunks.map((c) => (
            <div key={c.chunk_index} className="chunk">
              <span className="td-sub">
                Đoạn {c.chunk_index + 1}{c.page ? ` · trang ${c.page}` : ''}{c.section ? ` · ${c.section}` : ''}{c.start_time != null ? ` · ${Math.floor(c.start_time / 60)}:${String(Math.floor(c.start_time % 60)).padStart(2, '0')}` : ''}
              </span>
              <p>{c.content}</p>
            </div>
          ))}
        </>
      )}
    </Drawer>
  );
}
