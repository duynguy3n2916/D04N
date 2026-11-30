"""Giáo viên quản lý cấu trúc khóa học: khóa → chương → bài → mục (video / slide / bài đọc / kiểm tra)."""
import re

from sqlalchemy import and_, func
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.core.security import Principal, ensure_class_access
from app.core.utils import generate_code, parse_uuid
from app.models.documents import AIDocument
from app.models.learning import Chapter, Course, Lesson, LessonItem, MediaVideo
from app.models.transcript import VideoTranscript
from app.models.video_question import QuestionBankItem
from app.services.courses.learning import ITEM_TYPES, cover_url, ensure_can_manage_course
from app.services.media.object_store import get_store
from app.services.media.storage import safe_extension, save_upload, sha256_text
from app.services.rag.ingestion import create_document, find_duplicate
from app.services.system import jobs

COVER_EXT = ("png", "jpg", "jpeg", "webp")
COVER_MAX_MB = 5

_CODE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


def _check_code(code: str) -> str:
    code = (code or "").strip()
    if not _CODE.match(code):
        raise AppError(400, "INVALID_CODE", "Mã chỉ gồm chữ, số, dấu chấm, gạch ngang, gạch dưới (tối đa 128 ký tự).")
    return code


def _next_pos(items) -> int:
    return (max((i.position for i in items), default=-1) + 1)


def admin_tree(course: Course) -> dict:
    """Cấu trúc đầy đủ cho màn hình soạn khóa học (không có trạng thái học)."""
    return {
        "course_id": str(course.id), "code": course.code, "title": course.title, "description": course.description,
        "class_id": course.class_id, "cover_url": cover_url(course),
        "created_by": course.created_by,
        "chapters": [{
            "chapter_id": str(ch.id), "title": ch.title, "position": ch.position,
            "lessons": [{
                "lesson_id": str(ls.id), "code": ls.code, "title": ls.title, "description": ls.description,
                "position": ls.position,
                "items": [{"item_id": str(it.id), "type": it.type, "title": it.title, "position": it.position,
                           "video_id": it.video_id, "document_id": str(it.document_id) if it.document_id else None,
                           "meta": it.meta, "has_content": bool(it.content_md)} for it in ls.items],
            } for ls in ch.lessons],
        } for ch in course.chapters],
    }


def create_course(db: Session, user: Principal, code: str | None, title: str, description: str | None,
                  class_id: str | None) -> Course:
    ensure_class_access(user, class_id)
    code = _check_code(code) if code and code.strip() else generate_code("KH")
    if db.query(Course).filter(Course.code == code).first():
        raise AppError(409, "DUPLICATE_CODE", f"Mã khóa học {code} đã tồn tại.")
    c = Course(code=code, title=title.strip(), description=description, class_id=class_id, created_by=user.user_id)
    db.add(c)
    db.commit()
    return c


def update_course(db: Session, user: Principal, course: Course, data: dict) -> Course:
    ensure_can_manage_course(user, course)
    if "class_id" in data:
        next_class_id = (data["class_id"] or "").strip() or None
        ensure_class_access(user, next_class_id)
        course.class_id = next_class_id
    for k in ("title", "description"):
        if data.get(k) is not None:
            setattr(course, k, data[k])
    db.commit()
    return course


def set_cover(db: Session, course: Course, file) -> Course:
    """Thay ảnh bìa: lưu file mới trước, xóa file cũ sau khi commit thành công."""
    ext = safe_extension(file.filename, COVER_EXT)
    key, _, _ = save_upload(file, "covers", ext, COVER_MAX_MB)
    old = course.cover_path
    course.cover_path = key
    db.commit()
    if old:
        get_store().delete(old)
    return course


def clear_cover(db: Session, course: Course) -> Course:
    old = course.cover_path
    course.cover_path = None
    db.commit()
    if old:
        get_store().delete(old)
    return course


def add_chapter(db: Session, course: Course, title: str) -> Chapter:
    ch = Chapter(course_id=course.id, title=title.strip(), position=_next_pos(course.chapters))
    db.add(ch)
    db.commit()
    return ch


def add_lesson(db: Session, chapter: Chapter, code: str | None, title: str, description: str | None) -> Lesson:
    code = _check_code(code) if code and code.strip() else generate_code("BH")
    if db.query(Lesson).filter(Lesson.code == code).first():
        raise AppError(409, "DUPLICATE_CODE", f"Mã bài học {code} đã tồn tại.")
    ls = Lesson(chapter_id=chapter.id, code=code, title=title.strip(), description=description,
                position=_next_pos(chapter.lessons))
    db.add(ls)
    db.commit()
    return ls


def _index_reading(db: Session, user: Principal, item: LessonItem) -> None:
    """Bài đọc được nạp vào Knowledge Base để Tutor trả lời được."""
    content = item.content_md or ""
    if len(content.strip()) < 20:
        return
    lesson = item.lesson
    class_id = lesson.chapter.course.class_id
    digest = sha256_text(content)
    dup = find_duplicate(db, digest, lesson.code, class_id)
    if dup:
        item.document_id = dup.id
        db.commit()
        return
    old = db.get(AIDocument, item.document_id) if item.document_id else None
    doc = create_document(db, title=item.title, source_type="lesson", file_path=None, content_hash=digest,
                          course_id=lesson.chapter.course.code, class_id=class_id, lesson_id=lesson.code,
                          uploaded_by=user.user_id, replaces=old)
    item.document_id = doc.id
    db.commit()
    jobs.submit(db, "ingest_document", {"document_id": str(doc.id), "text": content}, created_by=user.user_id)


def _iso_or_none(value) -> str | None:
    """Chuẩn hóa thời điểm ISO-8601 về UTC; nhận cả hậu tố 'Z' (Python 3.10 không tự hiểu)."""
    if not value:
        return None
    from datetime import datetime, timezone
    try:
        dt = datetime.fromisoformat(str(value).strip().replace("Z", "+00:00"))
    except ValueError:
        raise AppError(400, "INVALID_DATETIME", f"Thời điểm không hợp lệ: {value}")
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def _apply_item_fields(db: Session, item: LessonItem, data: dict) -> None:
    t = item.type
    if data.get("title") is not None:
        item.title = data["title"].strip()
    if t == "video" and data.get("video_id") is not None:
        vid = data["video_id"].strip()
        media = db.get(MediaVideo, vid)
        has_tr = db.query(VideoTranscript.id).filter(VideoTranscript.video_id == vid).first()
        if not media and not has_tr:
            raise AppError(400, "UNKNOWN_VIDEO", f"Chưa có video {vid}. Tải video lên ở mục Video trước.")
        item.video_id = vid
        if media and media.duration_seconds:
            item.duration_seconds = media.duration_seconds
    if t == "slide":
        if data.get("document_id") is not None:
            doc = db.get(AIDocument, data["document_id"])
            if not doc or doc.source_type not in ("pdf", "pptx"):
                raise AppError(400, "INVALID_SLIDE", "Slide phải là tài liệu PDF hoặc PPTX đã nạp.")
            item.document_id = doc.id
            meta = dict(item.meta or {})
            if doc.file_path:
                try:
                    with get_store().local_path(doc.file_path) as local:
                        if doc.source_type == "pdf":
                            from pypdf import PdfReader
                            meta["pages"] = len(PdfReader(local).pages)
                        else:
                            from pptx import Presentation
                            meta["pages"] = len(Presentation(local).slides)
                except Exception:
                    pass
            item.meta = meta
        if data.get("notes") is not None:
            item.meta = {**(item.meta or {}), "notes": data["notes"]}
    if t == "reading" and data.get("content_md") is not None:
        item.content_md = data["content_md"]
    if t == "quiz":
        meta = dict(item.meta or {"count": 5, "pass_ratio": 0.8})
        if data.get("count") is not None:
            meta["count"] = max(1, min(30, int(data["count"])))
        if data.get("pass_ratio") is not None:
            meta["pass_ratio"] = max(0.1, min(1.0, float(data["pass_ratio"])))
        for key in ("open_at", "close_at"):  # lịch làm bài; chuỗi rỗng = bỏ lịch
            if key in data:
                meta[key] = _iso_or_none(data.get(key))
        if meta.get("open_at") and meta.get("close_at") and meta["open_at"] >= meta["close_at"]:
            raise AppError(400, "INVALID_WINDOW", "Thời điểm đóng phải sau thời điểm mở.")
        if "time_limit_minutes" in data:  # 0 hoặc None = không giới hạn thời gian (kiểu đề thi)
            tl = data.get("time_limit_minutes") or 0
            meta["time_limit_minutes"] = max(1, min(240, int(tl))) if tl else None
        _apply_quiz_pick(db, item, meta, data)
        item.meta = meta


def _apply_quiz_pick(db: Session, item: LessonItem, meta: dict, data: dict) -> None:
    """Cách lấy câu hỏi của bài kiểm tra.

    - random (mặc định): mỗi lượt lấy ngẫu nhiên `count` câu đã duyệt từ các bài trong `source_lessons`
      (để trống = chỉ bài chứa bài kiểm tra). Giáo viên có thể chọn cả chương hoặc nhiều bài của khóa.
    - manual: giáo viên tự chọn đúng các câu trong `question_ids`; học sinh làm đủ các câu đó (xáo thứ tự).
    """
    mode = data.get("pick_mode")
    if mode is None and data.get("question_ids") is None and data.get("source_lessons") is None:
        return
    mode = mode or meta.get("pick_mode") or "random"
    if mode not in ("random", "manual"):
        raise AppError(400, "INVALID_PICK_MODE", "pick_mode phải là random hoặc manual.")
    course_codes = {ls.code for ch in item.lesson.chapter.course.chapters for ls in ch.lessons}
    meta["pick_mode"] = mode
    if mode == "random":
        src = data["source_lessons"] if data.get("source_lessons") is not None else meta.get("source_lessons") or []
        codes = [c for c in dict.fromkeys(src) if c]
        bad = [c for c in codes if c not in course_codes]
        if bad:
            raise AppError(400, "INVALID_SOURCE_LESSON", f"Bài {', '.join(bad)} không thuộc khóa học này.")
        meta["source_lessons"] = codes if codes and codes != [item.lesson.code] else []
        meta.pop("question_ids", None)
        return
    raw = data.get("question_ids") if data.get("question_ids") is not None else meta.get("question_ids") or []
    ids = list(dict.fromkeys(str(x) for x in raw))
    if not ids:
        raise AppError(400, "NO_QUESTIONS_PICKED", "Hãy chọn ít nhất một câu hỏi cho bài kiểm tra.")
    if len(ids) > 100:
        raise AppError(400, "TOO_MANY_QUESTIONS", "Một bài kiểm tra tối đa 100 câu.")
    uuids = [parse_uuid(x, "question_ids") for x in ids]
    found = {str(q.id): q for q in db.query(QuestionBankItem).filter(QuestionBankItem.id.in_(uuids)).all()}
    missing = [x for x in ids if x not in found]
    if missing:
        raise AppError(400, "UNKNOWN_QUESTION", f"Không tìm thấy {len(missing)} câu hỏi đã chọn.")
    if any(q.status != "approved" for q in found.values()):
        raise AppError(400, "QUESTION_NOT_APPROVED", "Chỉ chọn được câu hỏi đã duyệt.")
    if any(q.lesson_id not in course_codes for q in found.values()):
        raise AppError(400, "QUESTION_OTHER_COURSE", "Câu hỏi đã chọn phải thuộc một bài của khóa học này.")
    meta["question_ids"] = ids
    meta["count"] = len(ids)
    meta.pop("source_lessons", None)


def link_video_sources(db: Session, video_id: str, lesson: Lesson) -> None:
    """Gắn phụ đề của video (transcript + tài liệu trong Knowledge Base) vào bài đang chứa video.

    Phụ đề được tạo lúc phiên âm, nên nếu video được gắn vào bài sau đó thì lesson_id vẫn trống
    và giáo viên không chọn được phụ đề làm nguồn soạn câu hỏi. Chỉ điền các bản ghi chưa có bài.
    """
    course = lesson.chapter.course
    for model, cond in ((VideoTranscript, VideoTranscript.video_id == video_id),
                        (AIDocument, and_(AIDocument.source_type == "video", AIDocument.source_id == video_id))):
        db.query(model).filter(cond, model.lesson_id.is_(None)).update(
            {model.lesson_id: lesson.code,
             model.course_id: func.coalesce(model.course_id, course.code),
             model.class_id: func.coalesce(model.class_id, course.class_id)},
            synchronize_session=False)


def add_item(db: Session, user: Principal, lesson: Lesson, data: dict) -> LessonItem:
    t = data.get("type")
    if t not in ITEM_TYPES:
        raise AppError(400, "INVALID_TYPE", f"type phải là một trong {ITEM_TYPES}")
    item = LessonItem(lesson_id=lesson.id, type=t, title=(data.get("title") or "").strip() or t,
                      position=_next_pos(lesson.items), meta={"count": 5, "pass_ratio": 0.8} if t == "quiz" else None)
    db.add(item)
    db.flush()
    db.refresh(item)
    _apply_item_fields(db, item, data)
    if t == "video" and not item.video_id:
        raise AppError(400, "VIDEO_REQUIRED", "Mục video cần video_id.")
    if t == "slide" and not item.document_id:
        raise AppError(400, "DOCUMENT_REQUIRED", "Mục slide cần document_id (PDF/PPTX đã nạp).")
    if t == "video":
        link_video_sources(db, item.video_id, lesson)
    db.commit()
    if t == "reading":
        _index_reading(db, user, item)
    return item


def update_item(db: Session, user: Principal, item: LessonItem, data: dict) -> LessonItem:
    before = item.content_md
    _apply_item_fields(db, item, data)
    if item.type == "video" and item.video_id:
        link_video_sources(db, item.video_id, item.lesson)
    db.commit()
    if item.type == "reading" and item.content_md != before:
        _index_reading(db, user, item)
    return item


def move(db: Session, obj, siblings: list, direction: int) -> None:
    ordered = sorted(siblings, key=lambda x: x.position)
    idx = next(i for i, x in enumerate(ordered) if x.id == obj.id)
    j = idx + direction
    if 0 <= j < len(ordered):
        ordered[idx], ordered[j] = ordered[j], ordered[idx]
        for pos, x in enumerate(ordered):
            x.position = pos
        db.commit()
