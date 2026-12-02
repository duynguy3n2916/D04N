// Đánh số tự động chương/bài trong một khóa học.
// Chương đánh số theo thứ tự trong khóa; bài đánh số liên tục qua các chương (Bài 1, 2, 3…).
// Nếu giáo viên đã tự gõ "Chương …" / "Bài …" ở đầu tên thì không thêm số nữa để khỏi lặp.

const startsWithWord = (title: string, word: string) =>
  new RegExp(`^\\s*${word}(\\s|\\d|$)`, 'i').test(title || '');

export const hasChapterPrefix = (title: string) => startsWithWord(title, 'chương');
export const hasLessonPrefix = (title: string) => startsWithWord(title, 'bài');

/** Nhãn "Chương N" cho chương thứ index (đếm từ 0), hoặc null nếu tên đã có sẵn. */
export function chapterNo(title: string, index: number): string | null {
  return hasChapterPrefix(title) ? null : `Chương ${index + 1}`;
}

/** Số thứ tự bài (đếm từ 1, liên tục qua các chương) theo lesson_id. */
export function lessonNumbers(chapters: { lessons: { lesson_id: string }[] }[]): Map<string, number> {
  const m = new Map<string, number>();
  let n = 0;
  for (const ch of chapters) for (const ls of ch.lessons) m.set(ls.lesson_id, ++n);
  return m;
}

/** Nhãn "Bài N", hoặc null nếu tên đã có sẵn chữ "Bài …". */
export function lessonNo(title: string, n: number | undefined): string | null {
  return n == null || hasLessonPrefix(title) ? null : `Bài ${n}`;
}
