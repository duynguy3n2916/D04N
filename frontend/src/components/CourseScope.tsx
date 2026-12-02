import { useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useAsync } from '../lib/hooks';
import { ErrorBox, Spinner } from './ui';
import { Select } from './Select';

/** Phạm vi đang xem ở các trang giáo viên: một khóa học (hoặc nhóm "Chưa gắn bài") và có thể một bài. */
export interface Scope { course: string; lesson: string }
export const UNASSIGNED = '__none__';

export interface ScopeLesson { lesson_id: string; code: string; title: string; videoIds: string[] }
export interface ScopeChapter { title: string; lessons: ScopeLesson[] }
export interface ScopeCourse {
  course_id: string; code: string; title: string; chapters: ScopeChapter[];
  lessons: ScopeLesson[]; lessonCodes: Set<string>; videoIds: Set<string>;
}

interface TreeLesson { lesson_id: string; code: string; title: string; items: { video_id: string | null }[] }
interface Tree { course_id: string; code: string; title: string; chapters: { title: string; lessons: TreeLesson[] }[] }

/** Tải danh sách khóa học kèm cây chương → bài (để biết bài nào thuộc khóa nào, video nào nằm trong bài nào). */
export function useCourseTrees() {
  return useAsync(async (s) => {
    const list = await api<{ course_id: string }[]>('/ai/courses', { signal: s });
    const trees = await Promise.allSettled(list.map((c) => api<Tree>(`/ai/courses/${c.course_id}`, { signal: s })));
    return trees.flatMap((t): ScopeCourse[] => {
      if (t.status !== 'fulfilled') return [];
      const chapters = t.value.chapters.map((ch) => ({
        title: ch.title,
        lessons: ch.lessons.map((l) => ({ lesson_id: l.lesson_id, code: l.code, title: l.title, videoIds: l.items.map((i) => i.video_id).filter(Boolean) as string[] })),
      }));
      const lessons = chapters.flatMap((ch) => ch.lessons);
      return [{ course_id: t.value.course_id, code: t.value.code, title: t.value.title, chapters, lessons,
        lessonCodes: new Set(lessons.map((l) => l.code).filter(Boolean)), videoIds: new Set(lessons.flatMap((l) => l.videoIds)) }];
    });
  }, [], 'teach/course-trees');
}

/** Nhớ phạm vi đã chọn của từng trang trong phiên (quay lại không phải chọn lại). */
export function useScope(pageKey: string): [Scope, (s: Scope) => void] {
  const key = `mam.scope.${pageKey}`;
  const [scope, setScope] = useState<Scope>(() => {
    try { const v = JSON.parse(sessionStorage.getItem(key) || 'null'); if (v && typeof v.course === 'string') return { course: v.course, lesson: v.lesson || '' }; } catch { /* bỏ qua */ }
    return { course: '', lesson: '' };
  });
  const set = (s: Scope) => { setScope(s); try { sessionStorage.setItem(key, JSON.stringify(s)); } catch { /* bỏ qua */ } };
  return [scope, set];
}

/** Mã bài thuộc phạm vi đang chọn; null = chưa chọn khóa. */
export function scopeLessons(courses: ScopeCourse[] | null, scope: Scope): ScopeLesson[] | null {
  const c = courses?.find((x) => x.course_id === scope.course);
  if (!c) return null;
  return scope.lesson ? c.lessons.filter((l) => l.code === scope.lesson) : c.lessons;
}

/** Mã bài có thuộc khóa học nào không (dùng để xếp nội dung vào nhóm "Chưa gắn bài"). */
export function knownLesson(courses: ScopeCourse[] | null, code: string | null | undefined) {
  return !!code && !!courses?.some((c) => c.lessonCodes.has(code));
}

/**
 * Thanh lọc theo khóa học → bài học (hai ô chọn phụ thuộc nhau), luôn hiện ngay danh sách bên dưới.
 * Trước đây phải chọn khóa trong lưới "Tất cả khóa học" rồi mới thấy nội dung; giờ mặc định xem tất cả.
 */
export function CourseScope({ courses, loading, error, onRetry, scope, onChange, unit, countLesson, countCourse, unassigned = 0, children }: {
  courses: ScopeCourse[] | null; loading: boolean; error: string | null; onRetry: () => void;
  scope: Scope; onChange: (s: Scope) => void; unit: string;
  countLesson: (l: ScopeLesson) => number | null; countCourse?: (c: ScopeCourse) => number | null; unassigned?: number;
  compactLessons?: boolean; children: ReactNode;
}) {
  if (error && !courses) return <ErrorBox message={error} onRetry={onRetry} />;
  if (loading && !courses) return <Spinner />;
  const list = courses || [];
  const course = list.find((c) => c.course_id === scope.course);
  const none = scope.course === UNASSIGNED;
  const sum = (c: ScopeCourse) => countCourse ? countCourse(c) : c.lessons.reduce<number | null>((n, l) => { const v = countLesson(l); return v == null || n == null ? null : n + v; }, 0);
  const n = (v: number | null) => (v == null ? '' : ` (${v})`);
  // bộ lọc đã nhớ trỏ tới khóa không còn: coi như xem tất cả
  const courseValue = course || none ? scope.course : '';

  return (
    <>
      <div className="cs-filters" role="group" aria-label={`Lọc ${unit} theo khóa học và bài học`}>
        <Select variant="pill" value={courseValue} searchable aria-label="Khóa học"
          onChange={(v) => onChange({ course: v, lesson: '' })}>
          <option value="">Tất cả khóa học</option>
          {list.map((c) => <option key={c.course_id} value={c.course_id}>{c.title}{n(sum(c))}</option>)}
          {unassigned > 0 && <option value={UNASSIGNED}>Chưa gắn bài ({unassigned})</option>}
        </Select>
        <Select variant="pill" value={course ? scope.lesson : ''} searchable disabled={!course} aria-label="Bài học"
          onChange={(v) => onChange({ course: scope.course, lesson: v })}>
          <option value="">{course ? 'Tất cả bài trong khóa' : 'Chọn khóa để lọc theo bài'}</option>
          {course?.chapters.map((ch, i) => <optgroup key={`${ch.title}-${i}`} label={ch.title}>
            {ch.lessons.filter((l) => l.code).map((l) => <option key={l.lesson_id} value={l.code}>{l.title}{n(countLesson(l))}</option>)}
          </optgroup>)}
        </Select>
        {!list.length && <span className="muted small">Chưa có khóa học nào. Tạo khóa học ở trang Khóa học.</span>}
      </div>
      {children}
    </>
  );
}
