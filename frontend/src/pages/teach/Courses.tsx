import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageHeader } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { Markdown } from '../../components/Markdown';
import { PillSelect } from '../../components/Manage';
import { Button, confirmDialog, Empty, ErrorBox, Field, IconButton, Modal, Spinner, useToast } from '../../components/ui';
import { api, errorText, mediaUrl, pollJob, uploadLabel, type ClassInfo, type ItemType } from '../../lib/api';
import { useAsync } from '../../lib/hooks';
import { chapterNo, lessonNo, lessonNumbers, stripNo } from '../../lib/numbering';
import { Pager, usePaged } from '../../components/Pager';
import { SearchBox, Toolbar, FilterPills } from '../../components/Manage';
import { Link, navigate } from '../../lib/router';
import { TYPE_ICON, TYPE_LABEL } from '../Learn';
import { ManualCreateDialog } from '../../components/ManualCreateDialog';
import { LessonScopePicker, QuestionPicker, type PickChapter } from '../../components/QuestionPicker';

interface AdminItem { item_id: string; type: ItemType; title: string; position: number; video_id: string | null; document_id: string | null; meta: any; has_content: boolean }
interface AdminLesson { lesson_id: string; code: string; title: string; description?: string; items: AdminItem[] }
interface AdminCourse {
  course_id: string;
  code: string;
  title: string;
  description?: string;
  class_id: string | null;
  class_ids?: string[];
  cover_url?: string | null;
  created_by?: string | null;
  can_manage?: boolean;
  chapters: { chapter_id: string; title: string; lessons: AdminLesson[] }[];
}
interface CourseRow {
  course_id: string;
  code: string;
  title: string;
  class_id: string | null;
  class_ids?: string[];
  cover_url?: string | null;
  created_by?: string | null;
  can_manage?: boolean;
  chapters: number;
  items: number;
}
interface CurrentUser { user_id: string; role: string }
interface VideoRow { video_id: string; title: string; has_file: boolean; transcript: { version: number } | null; questions: { approved: number; draft: number } }
interface DocRow { document_id: string; title: string; source_type: string; status: string; lesson_id: string | null }

// Kiểu dữ liệu câu hỏi trong ngân hàng đề thi
interface BankQuestionItem {
  item_id: string;
  question: string;
  options: string[];
  answer?: string;
  explanation?: string;
  difficulty?: string | null;
  status: string;
  lesson_id: string | null;
}

function resolveCanManage(
  target: { created_by?: string | null; can_manage?: boolean } | null | undefined,
  me: CurrentUser | null | undefined,
): boolean {
  if (!target) return false;
  if (typeof target.can_manage === 'boolean') return target.can_manage;
  if (!me) return false;
  if (me.role === 'admin') return true;
  return me.role === 'teacher' && Boolean(target.created_by) && target.created_by === me.user_id;
}

function curriculumTitle(title: string): string {
  if (!title || title !== title.toLocaleUpperCase('vi-VN')) return title;
  return title.toLocaleLowerCase('vi-VN').replace(/(^|\s)\S/g, (part) => part.toLocaleUpperCase('vi-VN'));
}

/** Tên chương/bài kèm số tự động ("Chương 1: …", "Bài 3: …"), bỏ qua nếu tên đã tự ghi số. */
function numberedChapter(title: string, index: number): string {
  return `${chapterNo(title, index)}: ${curriculumTitle(stripNo(title, 'chương'))}`;
}
function numberedLesson(title: string, n: number | undefined): string {
  const no = lessonNo(title, n);
  return no ? `${no}: ${stripNo(title, 'bài')}` : title;
}

// ---------------------------------------------------------------- Ảnh bìa

const COVER_ACCEPT = 'image/png,image/jpeg,image/webp';
const COVER_MAX_BYTES = 5 * 1024 * 1024;

/** Trả về thông báo lỗi nếu file không hợp lệ làm ảnh bìa, hoặc null nếu hợp lệ. */
function coverError(file: File): string | null {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return 'Ảnh bìa phải là PNG, JPG hoặc WEBP.';
  if (file.size > COVER_MAX_BYTES) return 'Ảnh bìa vượt quá 5 MB.';
  return null;
}

function uploadCover(courseId: string, file: File) {
  const fd = new FormData(); fd.append('file', file);
  return api<AdminCourse>(`/ai/courses/${courseId}/cover`, { form: fd });
}

/** Ảnh bìa khóa học; chưa có ảnh thì hiện nền màu kèm biểu tượng. */
function CourseCover({ url, tone = 'var(--brand)', className = '' }: { url?: string | null; tone?: string; className?: string }) {
  return (
    <span className={`cover ${className}`} style={url ? undefined : { background: tone }}>
      {url ? <img src={mediaUrl(url)} alt="" /> : <Icon name="list" size={40} />}
    </span>
  );
}

/** Chọn ảnh bìa khi tạo khóa học: chỉ giữ file trong form, tải lên sau khi khóa học được tạo. */
function CoverPicker({ file, onChange }: { file: File | null; onChange: (f: File | null) => void }) {
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <div className="col" style={{ gap: 8 }}>
      <span style={{ fontWeight: 800, fontSize: 14 }}>Ảnh bìa <span className="muted">(tùy chọn)</span></span>
      <div className="cover-pick">
        {preview ? <img src={preview} alt="Xem trước ảnh bìa" /> : <span className="muted small">Chưa có ảnh · PNG, JPG hoặc WEBP, tối đa 5 MB</span>}
      </div>
      <div className="row">
        <input ref={ref} type="file" hidden accept={COVER_ACCEPT} onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const bad = coverError(f);
          if (bad) toast(bad, 'error'); else onChange(f);
        }} />
        <Button type="button" size="sm" variant="soft" icon="upload" onClick={() => ref.current?.click()}>{file ? 'Đổi ảnh' : 'Chọn ảnh'}</Button>
        {file && <Button type="button" size="sm" variant="ghost" icon="trash" onClick={() => onChange(null)}>Bỏ ảnh</Button>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Danh sách khóa học

export function Courses() {
  const toast = useToast();
  const list = useAsync((s) => api<CourseRow[]>('/ai/courses', { signal: s }), [], 'teach/courses');
  const classes = useAsync((s) => api<ClassInfo[]>('/ai/classes', { signal: s }), [], 'teach/classes');
  const myClasses = (classes.data || []).filter((c) => c.is_active !== false);
  const me = useAsync((s) => api<CurrentUser>('/ai/learn/me', { signal: s }), [], 'learn/me-profile');
  const className = (cid: string) => { const k = classes.data?.find((x) => x.class_id === cid); return k?.name && k.name !== cid ? k.name : cid; };
  const [kw, setKw] = useState('');
  const [who, setWho] = useState<'' | 'all-classes' | 'mine'>('');
  const classesOf = (c: CourseRow) => (c.class_ids?.length ? c.class_ids : c.class_id ? [c.class_id] : []);
  const isMine = (c: CourseRow) => !!me.data && !!c.created_by && c.created_by === me.data.user_id;
  const allCourses = list.data || [];
  const shown = allCourses.filter((c) => (!who || (who === 'mine' ? isMine(c) : classesOf(c).length === 0))
    && (!kw.trim() || `${c.title} ${c.code}`.toLowerCase().includes(kw.trim().toLowerCase())));
  const paged = usePaged(shown, 12, [kw, who]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', class_id: '' });
  const [cover, setCover] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const create = async () => {
    setBusy(true); setErr(null);
    try {
      const c = await api<AdminCourse>('/ai/courses', { json: { ...form, class_id: form.class_id || null } });
      if (cover) {
        try { await uploadCover(c.course_id, cover); } catch (e) { toast(`Đã tạo khóa học nhưng chưa lưu được ảnh bìa: ${errorText(e)}`, 'error'); }
      }
      navigate(`/teach/courses/${c.course_id}`);
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader title="Khóa học" sub="Soạn lộ trình: chương → bài → mục học (video, slide, bài đọc, kiểm tra)."
        actions={<Button icon="plus" onClick={() => { if (!form.class_id && myClasses.length === 1) setForm((f) => ({ ...f, class_id: myClasses[0].class_id })); setOpen(true); }}>Tạo khóa học</Button>} />
      {list.loading && !list.data && <Spinner />}
      {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
      {list.data && !list.data.length && <Empty title="Chưa có khóa học nào">Bấm “Tạo khóa học” để bắt đầu.</Empty>}
      {!!allCourses.length && <Toolbar>
        <SearchBox value={kw} onChange={setKw} placeholder="Tìm khóa học…" />
        <FilterPills<'' | 'all-classes' | 'mine'> label="Lọc khóa học" value={who} onChange={setWho} options={[
          { id: '', label: 'Tất cả', count: allCourses.length },
          { id: 'all-classes', label: 'Mọi lớp', count: allCourses.filter((c) => !classesOf(c).length).length },
          { id: 'mine', label: 'Của tôi', count: allCourses.filter(isMine).length }]} />
      </Toolbar>}
      {!!allCourses.length && !shown.length && <Empty title="Không có khóa học nào khớp">Thử bỏ bớt bộ lọc hoặc từ khóa.</Empty>}
      <div className="course-grid">
        {paged.items.map((c) => (
          <Link key={c.course_id} to={`/teach/courses/${c.course_id}`} className="course-card">
            <CourseCover url={c.cover_url} />
            <span className="course-card-body">
              <strong>{c.title}</strong>
              <span className="muted small">{classesOf(c).length ? `Lớp ${classesOf(c).map(className).join(', ')}` : 'Mọi lớp'}</span>
              <span className="course-card-foot">
                <span className="muted small" style={{ fontWeight: 800 }}>{c.chapters} chương · {c.items} mục học</span>
                <Icon name="chevronRight" />
              </span>
            </span>
          </Link>
        ))}
      </div>
      <Pager {...paged} unit="khóa học" />
      <Modal open={open} onClose={() => setOpen(false)} title="Tạo khóa học">
        <div className="modal-body">
          <CoverPicker file={cover} onChange={setCover} />
          <Field label="Tên khóa học"><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Lớp học" hint={myClasses.length ? 'Chọn lớp sẽ học khóa này. Thêm lớp khác sau trong Cài đặt khóa học.' : 'Bạn chưa phụ trách lớp nào, khóa học sẽ dùng chung cho mọi lớp. Tạo lớp ở mục Học sinh & lớp.'}>
            {classes.loading && !classes.data ? <Spinner /> : (
              <select value={form.class_id} onChange={(e) => setForm({ ...form, class_id: e.target.value })}>
                <option value="">Mọi lớp (không giới hạn)</option>
                {myClasses.map((c) => <option key={c.class_id} value={c.class_id}>{c.name && c.name !== c.class_id ? `${c.name} (${c.class_id})` : c.class_id}</option>)}
              </select>
            )}
          </Field>
          <Field label="Mô tả"><textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          {err && <ErrorBox message={err} />}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setOpen(false)}>Hủy</Button>
            <Button loading={busy} disabled={!form.title.trim()} onClick={create}>Tạo</Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

// ---------------------------------------------------------------- Soạn khóa học

type Dialog =
  | { kind: 'chapter'; chapterId?: string; title?: string }
  | { kind: 'lesson'; chapterId: string; lesson?: AdminLesson }
  | { kind: 'item'; lesson: AdminLesson; item?: AdminItem }
  | { kind: 'course' };
type Sel = { kind: 'course' } | { kind: 'chapter' | 'lesson' | 'item'; id: string };

export function CourseEditor({ courseId }: { courseId: string }) {
  const toast = useToast();
  const me = useAsync((s) => api<CurrentUser>('/ai/learn/me', { signal: s }), [], 'learn/me-profile');
  const tree = useAsync((s) => api<AdminCourse>(`/ai/courses/${courseId}`, { signal: s }), [courseId], `teach/course/${courseId}`);
  const [dlg, setDlg] = useState<Dialog | null>(null);
  const [addQuizLesson, setAddQuizLesson] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [courseSettings, setCourseSettings] = useState(false);
  const [treeScrolling, setTreeScrolling] = useState(false);
  const treeScrollTimer = useRef<ReturnType<typeof window.setTimeout> | null>(null);

  useEffect(() => () => {
    if (treeScrollTimer.current !== null) window.clearTimeout(treeScrollTimer.current);
  }, []);

  const handleTreeScroll = () => {
    setTreeScrolling(true);
    if (treeScrollTimer.current !== null) window.clearTimeout(treeScrollTimer.current);
    treeScrollTimer.current = window.setTimeout(() => setTreeScrolling(false), 650);
  };

  const c = tree.data;
  const canManage = resolveCanManage(c, me.data);

  useEffect(() => {
    if (c && !canManage) setCourseSettings(false);
  }, [c, canManage]);

  const run = async (p: Promise<AdminCourse>, msg?: string) => {
    try { tree.setData(await p); if (msg) toast(msg, 'success'); } catch (e) { toast(errorText(e), 'error'); }
  };
  const move = (kind: 'chapters' | 'lessons' | 'items', id: string, direction: number) => {
    if (!canManage) return;
    run(api<AdminCourse>(`/ai/${kind}/${id}/move`, { json: { direction } }));
  };
  const del = async (kind: 'chapters' | 'lessons' | 'items', id: string, label: string) => {
    if (!canManage) return;
    if (!await confirmDialog(`Xóa ${label}? Tiến độ học sinh của phần này cũng bị xóa.`, { danger: true, okLabel: 'Xóa' })) return;
    run(api<AdminCourse>(`/ai/${kind}/${id}`, { method: 'DELETE' }), 'Đã xóa');
  };
  const delCourse = async () => {
    if (!canManage) return;
    if (!await confirmDialog('Xóa toàn bộ khóa học này?', { danger: true, okLabel: 'Xóa' })) return;
    try { await api(`/ai/courses/${courseId}`, { method: 'DELETE' }); navigate('/teach/courses'); } catch (e) { toast(errorText(e), 'error'); }
  };

  return (
    <>
      <div className="page-head ce-course-header">
        <IconButton icon="chevronLeft" label="Tất cả khóa học" onClick={() => navigate('/teach/courses')} />
        <div className="ce-course-heading-text">
          <div className="ce-course-title-line">
            <h1>{c?.title || 'Đang tải…'}</h1>
            {c && !me.loading && !canManage && <span className="ce-readonly"><Icon name="lock" size={13} />Chỉ xem</span>}
          </div>
        </div>
        {c && <div className="row">
          {canManage && <div className="seg" role="tablist" aria-label="Phần của khóa học">
            {/* Hai tab ngang hàng thay cho nút bánh răng / nút quay lại: luôn thấy mình đang ở đâu và bấm sang được */}
            <button type="button" role="tab" aria-selected={!courseSettings} className={!courseSettings ? 'on' : ''} onClick={() => setCourseSettings(false)}>Nội dung</button>
            <button type="button" role="tab" aria-selected={courseSettings} className={courseSettings ? 'on' : ''} onClick={() => setCourseSettings(true)}>Cài đặt</button>
          </div>}
          <Button variant="ghost" icon="play" onClick={() => navigate(`/learn/${c.course_id}`)}>Xem như học sinh</Button>
        </div>}
      </div>
      {tree.loading && !c && <Spinner />}
      {tree.error && <ErrorBox message={tree.error} onRetry={tree.reload} />}
      {c && (() => {
        // Tìm nút đang chọn trong cây; mặc định là bài đầu tiên.
        const chapters = c.chapters;
        const lessonNums = lessonNumbers(chapters);
        const lessonName = (ls: AdminLesson) => numberedLesson(ls.title, lessonNums.get(ls.lesson_id));
        const findLesson = (id: string) => { for (const ch of chapters) { const i = ch.lessons.findIndex((l) => l.lesson_id === id); if (i >= 0) return { ch, ls: ch.lessons[i], li: i }; } return null; };
        const findItem = (id: string) => { for (const ch of chapters) for (const ls of ch.lessons) { const i = ls.items.findIndex((x) => x.item_id === id); if (i >= 0) return { ch, ls, it: ls.items[i], ii: i }; } return null; };
        const first = chapters.find((ch) => ch.lessons.length)?.lessons[0];
        let s: Sel = sel || (first ? { kind: 'lesson', id: first.lesson_id } : chapters[0] ? { kind: 'chapter', id: chapters[0].chapter_id } : { kind: 'course' });
        // Bỏ màn chi tiết mục học: chọn mục thì xem bài chứa mục đó.
        if (s.kind === 'item') { const hit = findItem(s.id); s = hit ? { kind: 'lesson', id: hit.ls.lesson_id } : { kind: 'course' }; }
        if ((s.kind === 'lesson' && !findLesson(s.id)) || (s.kind === 'item' && !findItem(s.id)) || (s.kind === 'chapter' && !chapters.some((x) => x.chapter_id === (s as { id: string }).id))) s = { kind: 'course' };
        const on = (k: Sel['kind'], id?: string) => s.kind === k && (k === 'course' || (s as { id: string }).id === id);

        const itemRow = (ls: AdminLesson, it: AdminItem, ii: number) => {
          const isQuiz = it.type === 'quiz';
          const requiredCount = it.meta?.count ?? 5;
          const currentCount = it.meta?.bank_count ?? 0;
          const isQuizFull = currentCount >= requiredCount;
          const displayTitle = itemDisplayTitle(ls, it);
          return (
            <div key={it.item_id} className="tree-item">
              <span className={`type-ico type-${it.type}`}><Icon name={TYPE_ICON[it.type]} size={18} /></span>
              <button type="button" className="ce-link" onClick={() => { if (canManage) setDlg({ kind: 'item', lesson: ls, item: it }); }}>
                <strong>{displayTitle}</strong>
                <span className="td-sub">{displayTitle === it.title ? `${TYPE_LABEL[it.type]} · ${itemMeta(it)}` : itemMeta(it)}</span>
              </button>
              <div className="ce-item-actions">
                {canManage && <Reorder onUp={() => move('items', it.item_id, -1)} onDown={() => move('items', it.item_id, 1)} first={ii === 0} last={ii === ls.items.length - 1} />}
                {isQuiz && canManage && <span title={isQuizFull ? 'Số lượng câu hỏi của bài kiểm tra đã đủ' : `Thêm câu hỏi (${currentCount}/${requiredCount})`}>
                  <IconButton icon="plus" label="Thêm câu hỏi" disabled={isQuizFull} onClick={() => setAddQuizLesson(ls.code)} />
                </span>}
                {it.type === 'video' && it.video_id && <IconButton icon="question" label="Quản lý câu hỏi video" onClick={() => navigate(`/teach/videos/${encodeURIComponent(it.video_id!)}`)} />}
                {canManage && <>
                  <IconButton icon="edit" label="Sửa mục" onClick={() => setDlg({ kind: 'item', lesson: ls, item: it })} />
                  <IconButton icon="trash" label="Xóa mục" onClick={() => del('items', it.item_id, `mục “${it.title}”`)} />
                </>}
              </div>
            </div>
          );
        };

        let detail: ReactNode = null;
        if (courseSettings) {
          detail = (<>
            <CoverEditor course={c} canManage={canManage} onChanged={tree.setData} />
            <CourseInfoEditor course={c} canManage={canManage} onChanged={tree.setData} />
            <CourseClasses course={c} canManage={canManage} onChanged={tree.setData} />
            {canManage && <div className="row"><span className="grow" /><Button variant="danger-ghost" icon="trash" onClick={delCourse}>Xóa khóa học</Button></div>}
          </>);
        } else if (s.kind === 'course') {
          detail = null; // khóa chưa có chương: chỉ hiện dòng hướng dẫn bên dưới; thông tin khóa nằm trong Cài đặt
        } else if (s.kind === 'chapter') {
          const ci = chapters.findIndex((x) => x.chapter_id === s.id); const ch = chapters[ci];
          detail = (<>
            <div className="ce-chapter-title-line">
              <div className="ce-head ce-chapter-head"><h2>{numberedChapter(ch.title, ci)}</h2></div>
              {canManage && <details className="ce-action-menu">
                <summary aria-label="Thao tác chương" title="Thao tác chương"><Icon name="moreHorizontal" size={20} /></summary>
                <div className="ce-action-menu-popover">
                  <button type="button" onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); setDlg({ kind: 'chapter', chapterId: ch.chapter_id, title: ch.title }); }}><Icon name="edit" size={16} />Đổi tên</button>
                  <button type="button" disabled={ci === 0} onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); move('chapters', ch.chapter_id, -1); }}><Icon name="arrowUp" size={16} />Di chuyển lên</button>
                  <button type="button" disabled={ci === chapters.length - 1} onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); move('chapters', ch.chapter_id, 1); }}><Icon name="arrowDown" size={16} />Di chuyển xuống</button>
                  <button type="button" className="danger" onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); del('chapters', ch.chapter_id, `chương “${ch.title}”`); }}><Icon name="trash" size={16} />Xóa chương</button>
                </div>
              </details>}
            </div>
            <div className="ce-list">
              {ch.lessons.map((ls, li) => (
                <div key={ls.lesson_id} className="tree-item">
                  <button type="button" className="ce-link" onClick={() => setSel({ kind: 'lesson', id: ls.lesson_id })}><strong>{lessonName(ls)}</strong></button>
                  {canManage && (
                    <div className="ce-lesson-row-actions">
                      <Reorder onUp={() => move('lessons', ls.lesson_id, -1)} onDown={() => move('lessons', ls.lesson_id, 1)} first={li === 0} last={li === ch.lessons.length - 1} />
                      <IconButton icon="edit" label="Sửa bài học" className="ce-row-icon-action" onClick={() => setDlg({ kind: 'lesson', chapterId: ch.chapter_id, lesson: ls })} />
                      <IconButton icon="trash" label="Xóa bài học" className="ce-row-icon-action ce-row-icon-danger" onClick={() => del('lessons', ls.lesson_id, `bài “${ls.title}”`)} />
                    </div>
                  )}
                </div>
              ))}
              {!ch.lessons.length && <p className="muted" style={{ padding: '8px 12px' }}>Chương chưa có bài.</p>}
            </div>
            {canManage && <div className="ce-resource-actions">
              <Button size="sm" variant="soft" icon="plus" onClick={() => setDlg({ kind: 'chapter' })}>Thêm chương</Button>
              <Button size="sm" icon="plus" onClick={() => setDlg({ kind: 'lesson', chapterId: ch.chapter_id })}>Thêm bài học</Button>
            </div>}
          </>);
        } else if (s.kind === 'lesson') {
          const { ch, ls, li } = findLesson(s.id)!;
          detail = (<>
            <div className="ce-head ce-lesson-head">
              <div className="ce-lesson-title-line">
                <h2>{lessonName(ls)}</h2>
                <div className="ce-lesson-toolbar">
                  <button type="button" className="ce-question-action" onClick={() => navigate(`/teach/questions?lesson=${encodeURIComponent(ls.code)}`)}>
                    <Icon name="question" size={16} />Câu hỏi của bài
                  </button>
                  {canManage && <details className="ce-action-menu">
                    <summary aria-label="Thao tác bài học" title="Thao tác bài học"><Icon name="moreHorizontal" size={20} /></summary>
                    <div className="ce-action-menu-popover">
                      <button type="button" onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); setDlg({ kind: 'lesson', chapterId: ch.chapter_id, lesson: ls }); }}><Icon name="edit" size={16} />Sửa bài</button>
                      <button type="button" disabled={li === 0} onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); move('lessons', ls.lesson_id, -1); }}><Icon name="arrowUp" size={16} />Di chuyển lên</button>
                      <button type="button" disabled={li === ch.lessons.length - 1} onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); move('lessons', ls.lesson_id, 1); }}><Icon name="arrowDown" size={16} />Di chuyển xuống</button>
                      <button type="button" className="danger" onClick={(e) => { e.currentTarget.closest('details')?.removeAttribute('open'); del('lessons', ls.lesson_id, `bài “${ls.title}”`); }}><Icon name="trash" size={16} />Xóa bài</button>
                    </div>
                  </details>}
                </div>
              </div>
              {ls.description && <p className="muted">{ls.description}</p>}
            </div>
            <div className="ce-list ce-resource-list">
              {ls.items.map((it, ii) => itemRow(ls, it, ii))}
              {!ls.items.length && <p className="muted" style={{ padding: '8px 12px' }}>Chưa có nội dung.</p>}
            </div>
            {canManage && <div className="ce-resource-actions">
              <Button size="sm" icon="plus" onClick={() => setDlg({ kind: 'item', lesson: ls })}>Thêm mục học</Button>
            </div>}
          </>);
        }

        return (
          <div className={`ce-layout${courseSettings ? ' ce-layout-settings' : ''}`}>
            {!courseSettings && <nav className={`card ce-tree${treeScrolling ? ' is-scrolling' : ''}`} aria-label="Cấu trúc khóa học" onScroll={handleTreeScroll}>
              {chapters.map((ch, ci) => (
                <div key={ch.chapter_id} className="ce-group">
                  <button type="button" className={`ce-node ce-chapter ${on('chapter', ch.chapter_id) ? 'on' : ''}`} onClick={() => setSel({ kind: 'chapter', id: ch.chapter_id })}>
                    {numberedChapter(ch.title, ci)}</button>
                  {ch.lessons.map((ls) => (
                    <div key={ls.lesson_id}>
                      <button type="button" className={`ce-node ce-lesson ${on('lesson', ls.lesson_id) ? 'on' : ''}`} onClick={() => setSel({ kind: 'lesson', id: ls.lesson_id })}>{lessonName(ls)}</button>
                    </div>
                  ))}
                </div>
              ))}
              {canManage && <div className="ce-tree-footer"><Button size="sm" variant="soft" icon="plus" onClick={() => setDlg({ kind: 'chapter' })}>Thêm chương</Button></div>}
            </nav>}
            <div className="ce-detail">
              {!courseSettings && !chapters.length && s.kind === 'course' && <Empty title="Khóa học chưa có chương nào">{canManage ? 'Bấm “Thêm chương” ở cột trái, sau đó thêm bài và các mục học.' : 'Khóa học hiện chưa có nội dung chương bài.'}</Empty>}
              {detail}

            </div>
          </div>
        );
      })()}

      {c && canManage && dlg?.kind === 'course' && <CourseDialog course={c} onClose={() => setDlg(null)} onSaved={(t) => { tree.setData(t); setDlg(null); }} onCoverChanged={tree.setData} />}
      {c && canManage && dlg?.kind === 'chapter' && (
        <TitleDialog title={dlg.chapterId ? 'Đổi tên chương' : 'Thêm chương'} initial={dlg.title || ''} onClose={() => setDlg(null)}
          onSave={async (title) => {
            const t = dlg.chapterId
              ? await api<AdminCourse>(`/ai/chapters/${dlg.chapterId}`, { method: 'PATCH', json: { title } })
              : await api<AdminCourse>(`/ai/courses/${c.course_id}/chapters`, { json: { title } });
            tree.setData(t); setDlg(null);
          }} />
      )}
      {c && canManage && dlg?.kind === 'lesson' && <LessonDialog chapterId={dlg.chapterId} lesson={dlg.lesson} onClose={() => setDlg(null)} onSaved={(t) => { tree.setData(t); setDlg(null); }} />}
      {c && canManage && dlg?.kind === 'item' && <ItemDialog course={c} lesson={dlg.lesson} item={dlg.item} onClose={() => setDlg(null)} onSaved={(t) => { tree.setData(t); setDlg(null); toast('Đã lưu mục học', 'success'); }} />}

      {canManage && addQuizLesson && (
          <ManualCreateDialog
            defaultLesson={addQuizLesson}
            onClose={() => setAddQuizLesson(null)}
            onSaved={() => {
              setAddQuizLesson(null);
              tree.reload();
              toast('Đã thêm câu hỏi vào ngân hàng đề thi!', 'success');
            }}
          />
        )}
    </>
  );
}

function CoverEditor({ course, canManage, onChanged }: { course: AdminCourse; canManage: boolean; onChanged: (c: AdminCourse) => void }) {
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const run = async (p: Promise<AdminCourse>, msg: string) => {
    setBusy(true);
    try { onChanged(await p); toast(msg, 'success'); } catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <section className="card cover-edit" aria-label="Ảnh bìa khóa học">
      <CourseCover url={course.cover_url} />
      <div className="col" style={{ gap: 8 }}>
        <strong style={{ fontSize: 16 }}>Ảnh bìa</strong>
        <span className="muted small">PNG, JPG hoặc WEBP, tối đa 5 MB.</span>
        {canManage && (
          <div className="row">
            <input ref={ref} type="file" hidden accept={COVER_ACCEPT} onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              const bad = coverError(f);
              if (bad) toast(bad, 'error'); else run(uploadCover(course.course_id, f), 'Đã cập nhật ảnh bìa');
            }} />
            <Button type="button" size="sm" variant="soft" icon="upload" loading={busy} onClick={() => ref.current?.click()}>{course.cover_url ? 'Đổi ảnh' : 'Tải ảnh lên'}</Button>
            {course.cover_url && (
              <Button type="button" size="sm" variant="danger-ghost" icon="trash" disabled={busy}
                onClick={() => run(api<AdminCourse>(`/ai/courses/${course.course_id}/cover`, { method: 'DELETE' }), 'Đã gỡ ảnh bìa')}>Gỡ ảnh</Button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** ISO (UTC) -> giá trị cho ô datetime-local theo giờ máy người dùng. */
function toLocalInput(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function itemMeta(it: AdminItem) {
  if (it.type === 'video') return it.video_id ? 'Đã gắn video' : 'Chưa gắn video';
  if (it.type === 'slide') return it.document_id ? `${it.meta?.pages ? `${it.meta.pages} trang` : 'tài liệu'}` : 'chưa gắn file';
  if (it.type === 'reading') return it.has_content ? 'đã có nội dung' : 'chưa có nội dung';
  return `${it.meta?.count ?? 5} câu · qua ${Math.round((it.meta?.pass_ratio ?? 0.8) * 100)}%${it.meta?.time_limit_minutes ? ` · ${it.meta.time_limit_minutes} phút` : ''}`;
}

function itemDisplayTitle(lesson: AdminLesson, item: AdminItem) {
  if (item.title.trim().toLocaleLowerCase('vi-VN') !== lesson.title.trim().toLocaleLowerCase('vi-VN')) return item.title;
  if (item.type === 'video') return 'Video bài học';
  if (item.type === 'slide') return 'Slide bài học';
  return item.title;
}

function Reorder({ onUp, onDown, first, last }: { onUp: () => void; onDown: () => void; first: boolean; last: boolean }) {
  return (
    <>
      <IconButton icon="arrowUp" label="Lên trên" onClick={onUp} disabled={first} />
      <IconButton icon="arrowDown" label="Xuống dưới" onClick={onDown} disabled={last} />
    </>
  );
}

function FormModal({ title, onClose, children, onSave, canSave = true, wide, saveLabel = 'Lưu' }: {
  title: string; onClose: () => void; children: ReactNode; onSave: () => Promise<void>; canSave?: boolean; wide?: boolean; saveLabel?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    try { await onSave(); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={title} wide={wide} dismissable={!busy}>
      <form className="modal-body" onSubmit={(e) => { e.preventDefault(); if (canSave) save(); }}>
        {children}
        {err && <ErrorBox message={err} />}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="submit" loading={busy} disabled={!canSave}>{saveLabel}</Button>
        </div>
      </form>
    </Modal>
  );
}

function TitleDialog({ title, initial, onClose, onSave }: { title: string; initial: string; onClose: () => void; onSave: (t: string) => Promise<void> }) {
  const [v, setV] = useState(initial);
  return (
    <FormModal title={title} onClose={onClose} onSave={() => onSave(v.trim())} canSave={!!v.trim()}>
      <Field label="Tên"><input autoFocus value={v} onChange={(e) => setV(e.target.value)} /></Field>
    </FormModal>
  );
}

/** Tên + mô tả khóa học sửa ngay trong màn cài đặt; nút Lưu chỉ hiện khi có thay đổi. */
function CourseInfoEditor({ course, canManage, onChanged }: { course: AdminCourse; canManage: boolean; onChanged: (c: AdminCourse) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ title: course.title, description: course.description || '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { setF({ title: course.title, description: course.description || '' }); }, [course.course_id, course.title, course.description]);
  const dirty = f.title.trim() !== course.title || f.description !== (course.description || '');
  const save = async () => {
    setBusy(true);
    try { onChanged(await api<AdminCourse>(`/ai/courses/${course.course_id}`, { method: 'PATCH', json: { title: f.title.trim(), description: f.description } })); toast('Đã lưu thông tin khóa học', 'success'); }
    catch (e) { toast(errorText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <section className="card col" style={{ gap: 10, marginBottom: 14 }}>
      <strong>Thông tin khóa học</strong>
      <Field label="Tên khóa học"><input value={f.title} disabled={!canManage} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Mô tả"><textarea value={f.description} disabled={!canManage} placeholder="Giới thiệu ngắn về khóa học cho học sinh…" onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      {canManage && dirty && <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setF({ title: course.title, description: course.description || '' })}>Hủy</Button>
        <Button size="sm" icon="check" loading={busy} disabled={!f.title.trim()} onClick={save}>Lưu</Button>
      </div>}
    </section>
  );
}

/** Gắn một khóa học cho nhiều lớp: giáo viên chỉ thêm được lớp mình phụ trách. */
function CourseClasses({ course, canManage, onChanged }: { course: AdminCourse; canManage: boolean; onChanged: (c: AdminCourse) => void }) {
  const toast = useToast();
  const mine = useAsync((s) => api<ClassInfo[]>('/ai/classes', { signal: s }), [], 'teach/classes');
  const [pick, setPick] = useState('');
  const linked = course.class_ids?.length ? course.class_ids : (course.class_id ? [course.class_id] : []);
  const addable = (mine.data || []).filter((c) => !linked.includes(c.class_id));
  const add = async () => {
    if (!pick || !canManage) return;
    try { onChanged(await api<AdminCourse>(`/ai/courses/${course.course_id}/classes`, { json: { class_id: pick } })); setPick(''); toast('Đã thêm lớp', 'success'); }
    catch (e) { toast(errorText(e), 'error'); }
  };
  const remove = async (cid: string) => {
    if (!canManage) return;
    if (linked.length === 1 && !await confirmDialog(`Gỡ lớp ${cid}? Khóa học sẽ dùng chung cho mọi lớp cho tới khi bạn thêm lớp khác.`, { okLabel: 'Gỡ lớp' })) return;
    try { onChanged(await api<AdminCourse>(`/ai/courses/${course.course_id}/classes/${encodeURIComponent(cid)}`, { method: 'DELETE' })); toast('Đã gỡ lớp', 'success'); }
    catch (e) { toast(errorText(e), 'error'); }
  };
  return (
    <section className="card col" style={{ gap: 10, marginBottom: 14 }}>
      <strong>Lớp được học khóa này</strong>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {linked.length === 0 && <span className="muted small">Khóa học dùng chung cho mọi lớp.</span>}
        {linked.map((cid) => {
          const k = mine.data?.find((x) => x.class_id === cid);
          return (
            <span key={cid} className="chip">
              {k?.name && k.name !== cid ? `${k.name} (${cid})` : cid}
              {canManage && <button className="chip-x" aria-label={`Gỡ lớp ${cid}`} title="Gỡ lớp" onClick={() => remove(cid)}>×</button>}
            </span>
          );
        })}
      </div>
      {canManage && !!addable.length && (
        <div className="row" style={{ gap: 8 }}>
          <PillSelect label="Chọn lớp để thêm" value={pick} onChange={setPick}>
            <option value="">Chọn lớp của bạn…</option>
            {addable.map((c) => <option key={c.class_id} value={c.class_id}>{c.class_id} · {c.name}</option>)}
          </PillSelect>
          <Button size="sm" variant="soft" disabled={!pick} onClick={add}>Thêm lớp</Button>
        </div>
      )}
    </section>
  );
}

function CourseDialog({ course, onClose, onSaved, onCoverChanged }: { course: AdminCourse; onClose: () => void; onSaved: (c: AdminCourse) => void; onCoverChanged: (c: AdminCourse) => void }) {
  const [f, setF] = useState({ title: course.title, description: course.description || '', class_id: course.class_id || '' });
  return (
    <FormModal title="Thông tin khóa học" onClose={onClose} canSave={!!f.title.trim()}
      onSave={async () => {
        const payload = {
          title: f.title.trim(),
          description: f.description,
          class_id: f.class_id.trim() || null,
        };
        onSaved(await api<AdminCourse>(`/ai/courses/${course.course_id}`, { method: 'PATCH', json: payload }));
      }}>
      <CoverEditor course={course} canManage={true} onChanged={onCoverChanged} />
      <Field label="Tên khóa học"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Lớp chính" hint="Để trống = mọi lớp. Gắn thêm lớp khác ở phần 'Lớp được học khóa này'."><input value={f.class_id} onChange={(e) => setF({ ...f, class_id: e.target.value })} /></Field>
      <Field label="Mô tả"><textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
    </FormModal>
  );
}

function LessonDialog({ chapterId, lesson, onClose, onSaved }: { chapterId: string; lesson?: AdminLesson; onClose: () => void; onSaved: (c: AdminCourse) => void }) {
  const [f, setF] = useState({ title: lesson?.title || '', description: lesson?.description || '' });
  return (
    <FormModal title={lesson ? 'Sửa bài học' : 'Thêm bài học'} onClose={onClose} canSave={!!f.title.trim()}
      onSave={async () => onSaved(lesson
        ? await api<AdminCourse>(`/ai/lessons/${lesson.lesson_id}`, { method: 'PATCH', json: { title: f.title, description: f.description } })
        : await api<AdminCourse>(`/ai/chapters/${chapterId}/lessons`, { json: f }))}>
      <Field label="Tên bài"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
      <Field label="Mô tả ngắn"><textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
    </FormModal>
  );
}

function ItemDialog({ course, lesson, item, onClose, onSaved }: { course: AdminCourse; lesson: AdminLesson; item?: AdminItem; onClose: () => void; onSaved: (c: AdminCourse) => void }) {
  const toast = useToast();
  const [type, setType] = useState<ItemType>(item?.type || 'video');
  const [title, setTitle] = useState(item?.title || '');
  const [videoId, setVideoId] = useState(item?.video_id || '');
  const [docId, setDocId] = useState(item?.document_id || '');
  const [notes, setNotes] = useState(item?.meta?.notes || '');
  const [count, setCount] = useState<number>(item?.meta?.count ?? 5);
  const [passPct, setPassPct] = useState<number>(Math.round((item?.meta?.pass_ratio ?? 0.8) * 100));
  const [timeLimit, setTimeLimit] = useState<number>(item?.meta?.time_limit_minutes ?? 0);
  const [openAt, setOpenAt] = useState<string>(toLocalInput(item?.meta?.open_at));
  const [closeAt, setCloseAt] = useState<string>(toLocalInput(item?.meta?.close_at));
  const [preview, setPreview] = useState(false);
  const full = useAsync((s) => (item ? api<{ content_md: string | null }>(`/ai/items/${item.item_id}`, { signal: s }) : Promise.resolve({ content_md: '' })), [item?.item_id]);
  const [md, setMd] = useState<string | null>(null);
  const content = md ?? full.data?.content_md ?? '';
  const videos = useAsync((s) => (type === 'video' ? api<VideoRow[]>('/ai/media/videos', { signal: s }) : Promise.resolve([] as VideoRow[])), [type]);
  const docs = useAsync((s) => (type === 'slide' ? api<DocRow[]>(`/ai/documents?lesson_id=${encodeURIComponent(lesson.code)}`, { signal: s }) : Promise.resolve([] as DocRow[])), [type]);
  const [upload, setUpload] = useState<string | null>(null);

  const [quizTab, setQuizTab] = useState<'general' | 'questions'>('general');
  const bank = useAsync((s) => (type === 'quiz' ? api<BankQuestionItem[]>('/ai/teacher/question-bank?status=approved', { signal: s }) : Promise.resolve([] as BankQuestionItem[])), [type]);
  // Cách lấy câu: ngẫu nhiên từ các bài nguồn (mặc định bài này), hoặc giáo viên tự chọn từng câu.
  const [pickMode, setPickMode] = useState<'random' | 'manual'>(item?.meta?.pick_mode === 'manual' ? 'manual' : 'random');
  const [sourceLessons, setSourceLessons] = useState<string[]>(item?.meta?.source_lessons?.length ? item.meta.source_lessons : [lesson.code]);
  const [questionIds, setQuestionIds] = useState<string[]>(item?.meta?.question_ids || []);
  const pickChapters: PickChapter[] = course.chapters.map((ch) => ({ title: ch.title, lessons: ch.lessons.map((l) => ({ code: l.code, title: l.title })) }));
  const courseCodes = new Set(pickChapters.flatMap((ch) => ch.lessons.map((l) => l.code)));
  // chỉ câu đã duyệt thuộc các bài của khóa này
  const courseQuestions = (bank.data || []).filter((q) => q.status === 'approved' && !!q.lesson_id && courseCodes.has(q.lesson_id));
  const countOf = (code: string) => courseQuestions.filter((q) => q.lesson_id === code).length;
  const poolSize = sourceLessons.reduce((n, c) => n + countOf(c), 0);
  const pickedCount = questionIds.filter((id) => courseQuestions.some((q) => q.item_id === id)).length;

  const [uploadingVideo, setUploadingVideo] = useState(false);
  const videoFileRef = useRef<HTMLInputElement>(null);

  const mdFileRef = useRef<HTMLInputElement>(null);
  const [uploadingMd, setUploadingMd] = useState(false);

  const uploadVideoInline = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    if (course.class_id) fd.append('class_id', course.class_id);
    if (title) fd.append('title', title);

    setUploadingVideo(true);
    setUpload(uploadLabel(0, file.size, 'Đang tải video lên'));
    try {
      const res = await api<VideoRow>('/ai/media/videos/inline-upload', { method: 'POST', form: fd, onProgress: (f) => setUpload(uploadLabel(f, file.size, 'Đang tải video lên')) });
      toast('Tải video lên thành công!', 'success');
      await videos.reload();
      setVideoId(res.video_id);
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, ''));
      setUpload(null);
    } catch (e) {
      toast('Lỗi tải video: ' + errorText(e), 'error');
      setUpload('Lỗi tải lên.');
    } finally {
      setUploadingVideo(false);
      if (videoFileRef.current) videoFileRef.current.value = '';
    }
  };

  const uploadMarkdownInline = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    setUploadingMd(true);
    try {
      const res = await api<{ content_md: string }>('/ai/media/parse-markdown', { method: 'POST', form: fd });
      setMd(res.content_md);
      setPreview(false);
      toast('Đã nạp nội dung từ file Markdown', 'success');
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, ''));
    } catch (e) {
      toast('Lỗi đọc file: ' + errorText(e), 'error');
    } finally {
      setUploadingMd(false);
      if (mdFileRef.current) mdFileRef.current.value = '';
    }
  };

  const uploadSlide = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file); fd.append('lesson_id', lesson.code); fd.append('course_id', course.code);
    if (course.class_id) fd.append('class_id', course.class_id);
    setUpload(uploadLabel(0, file.size));
    try {
      const r = await api<{ document_id: string; job_id?: string; duplicate?: boolean; message?: string }>('/ai/documents/index', { form: fd, onProgress: (f) => setUpload(uploadLabel(f, file.size)) });
      let noText = false;
      if (r.job_id) {
        const j = await pollJob(r.job_id, (j) => setUpload(`Đang xử lý… ${j.progress != null ? Math.round(j.progress * 100) + '%' : ''} ${j.message || ''}`));
        if (j.status === 'failed') throw new Error(j.error || 'Xử lý tài liệu thất bại');
        noText = j.result?.chunks === 0;
      }
      setDocId(r.document_id);
      setUpload(r.duplicate ? 'File này đã có sẵn, đã chọn bản cũ.'
        : noText ? 'Đã tải lên. Slide toàn ảnh nên học sinh vẫn xem được, nhưng Tutor AI không đọc được nội dung.'
        : 'Đã tải lên và nạp vào Knowledge Base.');
      if (!title) setTitle(file.name.replace(/\.[^.]+$/, ''));
      docs.reload();
    } catch (e) { setUpload('Lỗi: ' + errorText(e)); }
  };

  const valid = !!title.trim() && (type !== 'video' || !!videoId) && (type !== 'slide' || !!docId) && (type !== 'reading' || content.trim().length >= 20)
    && (type !== 'quiz' || (pickMode === 'manual' ? (bank.data ? pickedCount : questionIds.length) > 0 : sourceLessons.length > 0));
  const save = async () => {
    const body: any = { type, title: title.trim() };
    if (type === 'video') body.video_id = videoId;
    if (type === 'slide') { body.document_id = docId; body.notes = notes; }
    if (type === 'reading') body.content_md = content;
    if (type === 'quiz') {
      body.pick_mode = pickMode;
      if (pickMode === 'manual') body.question_ids = bank.data ? questionIds.filter((id) => courseQuestions.some((q) => q.item_id === id)) : questionIds; else { body.source_lessons = sourceLessons; body.count = count; }
    }
    if (type === 'quiz') { body.pass_ratio = passPct / 100; body.time_limit_minutes = timeLimit; body.open_at = openAt ? new Date(openAt).toISOString() : ''; body.close_at = closeAt ? new Date(closeAt).toISOString() : ''; }
    onSaved(item
      ? await api<AdminCourse>(`/ai/items/${item.item_id}`, { method: 'PATCH', json: body })
      : await api<AdminCourse>(`/ai/lessons/${lesson.lesson_id}/items`, { json: body }));
  };

  return (
    <FormModal title={item ? `Sửa mục · ${TYPE_LABEL[type]}` : `Thêm mục vào “${lesson.title}”`} onClose={onClose} onSave={save} canSave={valid} wide={type === 'reading' || (type === 'quiz' && quizTab === 'questions')}>
      {!item && (
        <div className="seg" role="group" aria-label="Loại mục" style={{ alignSelf: 'flex-start' }}>
          {(['video', 'slide', 'reading', 'quiz'] as ItemType[]).map((t) => (
            <button type="button" key={t} className={type === t ? 'on' : ''} aria-pressed={type === t} onClick={() => setType(t)}>
              <Icon name={TYPE_ICON[t]} size={16} /> {TYPE_LABEL[t]}
            </button>
          ))}
        </div>
      )}

      {/* Nút Toggle giữa Tổng quát và Danh sách câu hỏi cho Quiz */}
      {type === 'quiz' && (
        <div
          className="seg"
          role="group"
          style={{
            alignSelf: 'flex-start',
            width: 'fit-content',
            display: 'inline-flex',
            marginBottom: 8
          }}
        >
          <button
            type="button"
            className={quizTab === 'general' ? 'on' : ''}
            onClick={() => setQuizTab('general')}
          >
            Tổng quát
          </button>
          <button
            type="button"
            className={quizTab === 'questions' ? 'on' : ''}
            onClick={() => setQuizTab('questions')}
          >
            Chọn câu hỏi ({pickMode === 'manual' ? `${questionIds.length} câu chọn sẵn` : `ngẫu nhiên ${count}/${poolSize}`})
          </button>
        </div>
      )}

      {/* Hiển thị tiêu đề khi không ở tab danh sách câu hỏi */}
      {(type !== 'quiz' || quizTab === 'general') && (
        <Field label="Tiêu đề"><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="VD: Video bài giảng — Lớp và đối tượng" /></Field>
      )}

      {type === 'video' && (
        <>
        <Field label="Video" hint="Chọn video đã có, hoặc tải video mới ngay bên dưới. Câu hỏi giữa video quản lý theo video.">
          {videos.loading ? <Spinner /> : (
            <select value={videoId} onChange={(e) => setVideoId(e.target.value)}>
              <option value="">— Chọn video —</option>
              {videos.data?.map((v) => (
                <option key={v.video_id} value={v.video_id}>
                  {v.title} ({v.video_id}){!v.has_file ? ' · chưa có file' : ''}{v.transcript ? '' : ' · chưa có transcript'} · {v.questions.approved} câu hỏi
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="…hoặc tải video mới (MP4, WebM)">
          <input ref={videoFileRef} type="file" accept="video/*" disabled={uploadingVideo}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadVideoInline(f); }} />
        </Field>
        {upload && <p className="small" style={{ fontWeight: 700 }} aria-live="polite">{upload}</p>}
        </>
      )}

      {type === 'slide' && (
        <>
          <Field label="Tài liệu slide của bài" hint="PDF và PPTX đều hiển thị đúng thiết kế gốc (PPTX được máy chủ chuyển sang PDF). Slide toàn ảnh vẫn tải lên được.">
            <select value={docId} onChange={(e) => setDocId(e.target.value)}>
              <option value="">— Chọn tài liệu —</option>
              {docs.data?.filter((d) => ['pdf', 'pptx'].includes(d.source_type)).map((d) => (
                <option key={d.document_id} value={d.document_id}>{d.title} · {d.source_type.toUpperCase()} · {d.status}</option>
              ))}
            </select>
          </Field>
          <Field label="…hoặc tải file mới (PDF/PPTX)">
            <input type="file" accept=".pdf,.pptx" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadSlide(f); }} />
          </Field>
          {upload && <p className="small" style={{ fontWeight: 700 }} aria-live="polite">{upload}</p>}
          <Field label="Ghi chú của giảng viên (hiện dưới slide)"><textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        </>
      )}

      {type === 'reading' && (
        <>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="field-label" style={{ fontWeight: 800, fontSize: 14 }}>Nội dung (Markdown)</span>
            <div className="seg" role="group" aria-label="Chế độ soạn">
              <button type="button" className={!preview ? 'on' : ''} onClick={() => setPreview(false)}>Soạn</button>
              <button type="button" className={preview ? 'on' : ''} onClick={() => setPreview(true)}>Xem trước</button>
            </div>
          </div>
          {full.loading ? <Spinner /> : preview
            ? <div className="card" style={{ maxHeight: 420, overflow: 'auto' }}><Markdown source={content} /></div>
            : <textarea className="input" style={{ minHeight: 360, fontFamily: 'var(--mono)', fontSize: 14 }} value={content} onChange={(e) => setMd(e.target.value)}
                placeholder={'# Tiêu đề\n\n## Mục 1\nNội dung…\n\n```java\nclass A {}\n```'} aria-label="Nội dung Markdown" />}
          <Field label="…hoặc nhập nội dung từ file Markdown (.md)">
            <input ref={mdFileRef} type="file" accept=".md,text/markdown" disabled={uploadingMd}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadMarkdownInline(f); }} />
          </Field>
          <span className="field-hint">Khi lưu, bài đọc được nạp vào Knowledge Base để Tutor trả lời và trích nguồn.</span>
        </>
      )}

      {/* QUIZ - TAB TỔNG QUÁT */}
      {type === 'quiz' && quizTab === 'general' && (
        <>
          <div className="form-grid">
            <Field label="Ngưỡng qua bài (%)"><input type="number" min={10} max={100} step={5} value={passPct} onChange={(e) => setPassPct(Number(e.target.value))} /></Field>
            <Field label="Giới hạn thời gian (phút)" hint="0 = không giới hạn. Hết giờ bài tự nộp."><input type="number" min={0} max={240} value={timeLimit} onChange={(e) => setTimeLimit(Number(e.target.value))} /></Field>
          </div>
          <div className="form-grid">
            <Field label="Mở lúc" hint="Để trống = mở ngay."><input type="datetime-local" value={openAt} onChange={(e) => setOpenAt(e.target.value)} /></Field>
            <Field label="Đóng lúc" hint="Để trống = không hạn chót."><input type="datetime-local" value={closeAt} onChange={(e) => setCloseAt(e.target.value)} /></Field>
          </div>
          <p className="muted small" style={{ fontWeight: 700 }}>
            {pickMode === 'manual'
              ? <>Đề gồm đúng <b>{questionIds.length} câu</b> bạn đã chọn; học sinh làm đủ các câu, thứ tự được xáo.</>
              : <>Mỗi lượt lấy ngẫu nhiên <b>{count} câu</b> trong {poolSize} câu đã duyệt của {sourceLessons.length === 1 && sourceLessons[0] === lesson.code ? 'bài này' : `${sourceLessons.length} bài đã chọn`}.</>}
            {' '}<button type="button" className="linkbtn" onClick={() => setQuizTab('questions')}>Đổi cách chọn câu</button>
          </p>
        </>
      )}

      {/* QUIZ - TAB CHỌN CÂU HỎI */}
      {type === 'quiz' && quizTab === 'questions' && (
        <div className="col" style={{ gap: 12 }}>
          <div className="seg" role="group" aria-label="Cách lấy câu hỏi" style={{ alignSelf: 'flex-start' }}>
            <button type="button" className={pickMode === 'random' ? 'on' : ''} aria-pressed={pickMode === 'random'} onClick={() => setPickMode('random')}>Ngẫu nhiên mỗi lượt</button>
            <button type="button" className={pickMode === 'manual' ? 'on' : ''} aria-pressed={pickMode === 'manual'} onClick={() => setPickMode('manual')}>Tự chọn câu</button>
          </div>
          {bank.loading && !bank.data && <Spinner />}
          {bank.error && <ErrorBox message={bank.error} onRetry={bank.reload} />}
          {bank.data && pickMode === 'random' && <>
            <p className="small muted" style={{ margin: 0 }}>Mỗi học sinh nhận một bộ câu khác nhau, lấy ngẫu nhiên từ các câu <b>đã duyệt</b> của những bài được tick (ưu tiên câu học sinh hay sai). Tick cả chương để ôn tập chương.</p>
            <div className="form-grid">
              <Field label="Số câu mỗi lượt" hint={poolSize < count ? `Phạm vi chỉ có ${poolSize} câu, học sinh sẽ làm ${poolSize} câu.` : `Phạm vi đang có ${poolSize} câu đã duyệt.`}>
                <input type="number" min={1} max={30} value={count} onChange={(e) => setCount(Number(e.target.value))} />
              </Field>
            </div>
            <LessonScopePicker chapters={pickChapters} value={sourceLessons} onChange={setSourceLessons} countOf={countOf} />
            {!sourceLessons.length && <p className="small" style={{ color: 'var(--red-text)' }}>Chọn ít nhất một bài.</p>}
          </>}
          {bank.data && pickMode === 'manual' && <>
            <p className="small muted" style={{ margin: 0 }}>Tick đúng những câu muốn đưa vào đề (lấy được từ mọi bài trong khóa). Có thể bấm “Chọn” để máy chọn ngẫu nhiên hộ rồi sửa lại.</p>
            <QuestionPicker chapters={pickChapters} questions={courseQuestions} value={questionIds} onChange={setQuestionIds} />
            {pickedCount < questionIds.length && <p className="small muted">{questionIds.length - pickedCount} câu đã chọn trước đây không còn ở trạng thái đã duyệt và sẽ bị bỏ khi lưu.</p>}
          </>}
        </div>
      )}
    </FormModal>
  );
}
