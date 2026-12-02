// Đánh số tự động chương/bài trong một khóa học.
// Chương đánh số theo thứ tự trong khóa; bài đánh số liên tục qua các chương (Bài 1, 2, 3…).
// Số luôn tính lại theo vị trí hiện tại, nên di chuyển chương/bài lên xuống thì số đổi theo.
// Nếu giáo viên đã tự gõ "Chương 2:" / "Bài 05 -" ở đầu tên thì bỏ phần đó đi khi hiển thị, để không lệch số.

const prefix = (word: string) => new RegExp(`^\\s*${word}\\s*\\d+\\s*[:.\\-–—·)]?\\s*`, 'i');

/** Tên bỏ phần "Chương N:" / "Bài N:" giáo viên tự gõ ở đầu (nếu còn lại chữ). */
export function stripNo(title: string, word: 'chương' | 'bài'): string {
  const rest = (title || '').replace(prefix(word), '');
  return rest.trim() ? rest : title;
}

/** "Chương N" cho chương thứ index (đếm từ 0). */
export function chapterNo(_title: string, index: number): string {
  return `Chương ${index + 1}`;
}

/** Số thứ tự bài (đếm từ 1, liên tục qua các chương) theo lesson_id. */
export function lessonNumbers(chapters: { lessons: { lesson_id: string }[] }[]): Map<string, number> {
  const m = new Map<string, number>();
  let n = 0;
  for (const ch of chapters) for (const ls of ch.lessons) m.set(ls.lesson_id, ++n);
  return m;
}

/** "Bài N" (null nếu không biết số). */
export function lessonNo(_title: string, n: number | undefined): string | null {
  return n == null ? null : `Bài ${n}`;
}

/** "Chương N: Tên" */
export function numberedChapter(title: string, index: number): string {
  return `${chapterNo(title, index)}: ${stripNo(title, 'chương')}`;
}

/** "Bài N: Tên" */
export function numberedLesson(title: string, n: number | undefined): string {
  const no = lessonNo(title, n);
  return no ? `${no}: ${stripNo(title, 'bài')}` : title;
}
