import random
from typing import Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from sqlalchemy.sql import func

from app.core.errors import AppError
from app.core.security import Principal, ensure_class_access, require_teacher
from app.core.utils import clean_id, parse_uuid
from app.database import get_db
from app.models.learning import Lesson
from app.models.video_question import QuestionBankItem
from app.services.ai import question_gen
from app.services.ai.schemas import Difficulty, QuestionType
from app.services.courses import quiz_export

router = APIRouter(prefix="/ai", tags=["teacher"])


class GenerateQuizRequest(BaseModel):
    lesson_id: str | None = None
    course_id: str | None = None
    class_id: str | None = None
    document_id: str | None = None
    document_ids: list[str] | None = Field(default=None, min_length=1, max_length=50)
    context_query: str | None = None
    count: int = Field(default=5, ge=1, le=20)
    question_types: list[QuestionType] | None = None
    difficulties: list[Difficulty] | None = None
    language: str = "vi"
    teacher_id: str | None = None  # bỏ qua, lấy từ token


class GenerateQuestionRequest(BaseModel):
    context_query: str | None = None
    lesson_id: str | None = None
    course_id: str | None = None
    document_id: str | None = None
    document_ids: list[str] | None = Field(default=None, min_length=1, max_length=50)
    type: QuestionType = "multiple_choice"
    difficulty: Difficulty = "medium"
    teacher_id: str | None = None

class ManualQuestionCreate(BaseModel):
    video_id: str | None = None
    lesson_id: str | None = None
    content: str = Field(..., description="Nội dung câu hỏi")
    type: Literal["multiple_choice", "true_false", "short_answer"] = "multiple_choice"
    options: list[str] | None = Field(None, description="Các lựa chọn (trắc nghiệm); đúng/sai tự dùng [Đúng, Sai]; tự luận để trống")
    answer: str = Field(..., description="Đáp án đúng (chính xác nội dung hoặc index)")
    explanation: str | None = Field(None, description="Giải thích đáp án")
    difficulty: Difficulty = Field(default="medium", description="Độ khó của câu hỏi")


def _ids(req) -> dict:
    return {"lesson_id": clean_id(req.lesson_id), "course_id": clean_id(req.course_id),
            "document_ids": [str(parse_uuid(d, "document_ids")) for d in req.document_ids] if req.document_ids is not None else None,
            "document_id": str(parse_uuid(req.document_id, "document_id")) if req.document_id else None}


@router.get("/teacher/sources")
def list_sources(lesson_id: str = Query(min_length=1), user: Principal = Depends(require_teacher),
                 db: Session = Depends(get_db)):
    return question_gen.teaching_sources(db, user, clean_id(lesson_id))


@router.post("/teacher/generate-quiz")
def generate_quiz(req: GenerateQuizRequest, user: Principal = Depends(require_teacher), db: Session = Depends(get_db)):
    ensure_class_access(user, clean_id(req.class_id))
    return question_gen.generate_quiz(db, user, count=req.count, question_types=req.question_types,
                                      difficulties=req.difficulties, class_id=clean_id(req.class_id),
                                      context_query=req.context_query, language=req.language, **_ids(req))


@router.post("/questions/generate")
def generate_single(req: GenerateQuestionRequest, user: Principal = Depends(require_teacher),
                    db: Session = Depends(get_db)):
    return question_gen.generate_quiz(db, user, count=1, question_types=[req.type], difficulties=[req.difficulty],
                                      context_query=req.context_query, generation_type="question", **_ids(req))

@router.post("/questions/manual", status_code=201)
def create_manual_question(
    req: ManualQuestionCreate,
    user: Principal = Depends(require_teacher),
    db: Session = Depends(get_db)
):
    """API cho phép giáo viên chủ động soạn câu hỏi mới vào Ngân hàng câu hỏi."""
    
    # 3 loại: trắc nghiệm (nhiều lựa chọn), đúng/sai (lựa chọn cố định), tự luận (đáp án mẫu, không có lựa chọn)
    answer = req.answer.strip()
    if not req.content.strip() or not answer:
        raise AppError(400, "BAD_REQUEST", "Cần nội dung câu hỏi và đáp án.")
    options: list[str] | None
    if req.type == "true_false":
        options = ["Đúng", "Sai"]
    elif req.type == "multiple_choice":
        options = [o.strip() for o in (req.options or []) if o and o.strip()]
        if len(options) < 2:
            raise AppError(400, "BAD_REQUEST", "Câu trắc nghiệm cần ít nhất 2 lựa chọn.")
    else:
        options = None
    if options is not None and answer not in options:
        raise AppError(400, "BAD_REQUEST", "Đáp án đúng phải là một trong các lựa chọn.")
    payload_data = {
        "question": req.content.strip(),
        "options": options,
        "correct_answer": answer,
        "correct_index": options.index(answer) if options is not None else None,
        "explanation": req.explanation.strip() if req.explanation else "",
        "type": req.type,
        "difficulty": req.difficulty,
    }
    
    # 2. Khởi tạo bản ghi QuestionBankItem chuẩn xác
    new_item = QuestionBankItem(
        lesson_id=req.lesson_id,
        teacher_id=user.user_id,
        payload=payload_data,
        original_payload=payload_data,
        status="approved",
        edited=False,
        reviewed_by=user.user_id,
        reviewed_at=func.now()
    )
        
    db.add(new_item)
    db.commit()
    db.refresh(new_item)
    
    return {
        "message": "Đã thêm câu hỏi thủ công thành công",
        "item_id": str(new_item.id),
        "status": new_item.status
    }

@router.get("/teacher/generations")
def list_generations(lesson_id: str | None = None, user: Principal = Depends(require_teacher),
                     db: Session = Depends(get_db)):
    return question_gen.list_generations(db, user, lesson_id=clean_id(lesson_id))


class GenerationStatus(BaseModel):
    status: str


@router.patch("/teacher/generations/{generation_id}")
def update_generation_status(generation_id: str, status: str | None = Query(default=None),
                             body: GenerationStatus | None = None, user: Principal = Depends(require_teacher),
                             db: Session = Depends(get_db)):
    """Duyệt / từ chối toàn bộ câu hỏi của một lần sinh (status qua query hoặc body)."""
    return question_gen.set_generation_status(db, user, parse_uuid(generation_id, "generation_id"),
                                              status or (body.status if body else ""))


@router.get("/teacher/question-bank")
def list_question_bank(lesson_id: str | None = None, status: str | None = None,
                       user: Principal = Depends(require_teacher), db: Session = Depends(get_db)):
    return question_gen.list_bank(db, user, lesson_id=clean_id(lesson_id), status=status, limit=2000)


@router.get("/teacher/question-bank/export")
def export_question_bank(lesson_id: str | None = None, ids: str | None = None,
                         status: str = Query(default="approved", pattern="^(approved|draft|rejected|all)$"),
                         format: str = Query(default="docx", pattern="^(docx|html)$"),
                         answers: bool = True, variants: int = Query(default=1, ge=1, le=4), shuffle: bool = False,
                         duration: int | None = Query(default=None, ge=1, le=300),
                         title: str | None = Query(default=None, max_length=200),
                         pick: int | None = Query(default=None, ge=1, le=200),
                         user: Principal = Depends(require_teacher), db: Session = Depends(get_db)):
    """Xuất đề kiểm tra: DOCX, hoặc HTML để in / lưu PDF. Mặc định lấy các câu đã duyệt của bài.

    lesson_id có thể là nhiều mã bài cách nhau bằng dấu phẩy (cả chương); ids = các câu giáo viên tự chọn;
    pick = lấy ngẫu nhiên đúng chừng ấy câu từ phạm vi trên.
    """
    codes = [c for c in (clean_id(x.strip()) for x in (lesson_id or "").split(",")) if c]
    item_ids = [parse_uuid(x.strip(), "ids") for x in (ids or "").split(",") if x.strip()]
    if not codes and not item_ids:
        raise AppError(400, "INVALID_EXPORT", "Cần lesson_id hoặc danh sách ids câu hỏi.")
    payloads = question_gen.bank_payloads(db, user, lesson_ids=codes or None, item_ids=item_ids or None,
                                          status=None if status == "all" else status)
    if not payloads:
        raise AppError(404, "NO_QUESTIONS", "Không có câu hỏi phù hợp để xuất (cần duyệt câu hỏi trước).")
    if pick:
        if pick > len(payloads):
            raise AppError(400, "NOT_ENOUGH_QUESTIONS", f"Chỉ có {len(payloads)} câu phù hợp, không đủ {pick} câu.")
        payloads = random.sample(payloads, pick)
    lesson = db.query(Lesson).filter(Lesson.code == codes[0]).first() if len(codes) == 1 else None
    doc_title = title or (f"Đề kiểm tra: {lesson.title}" if lesson else "Đề kiểm tra")
    content, media_type, ext = quiz_export.export(payloads, title=doc_title, fmt=format, include_answers=answers,
                                                  variants=variants, shuffle=shuffle, duration_minutes=duration)
    ascii_name = f"de-kiem-tra.{ext}"
    utf8_name = quote(f"{doc_title}.{ext}")
    return Response(content, media_type=media_type, headers={
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{utf8_name}"})


class BankItemUpdate(BaseModel):
    question: str | None = None
    type: QuestionType | None = None
    difficulty: Difficulty | None = None
    options: list[str] | None = None
    correct_answer: str | None = None
    explanation: str | None = None
    status: str | None = None


@router.patch("/question-bank/{item_id}")
def update_question_bank_item(item_id: str, req: BankItemUpdate, user: Principal = Depends(require_teacher),
                              db: Session = Depends(get_db)):
    changes = req.model_dump(exclude_none=True)
    status = changes.pop("status", None)
    return question_gen.update_bank_item(db, user, parse_uuid(item_id, "item_id"), changes or None, status)


@router.get("/teacher/stats")
def teacher_stats(user: Principal = Depends(require_teacher), db: Session = Depends(get_db)):
    return question_gen.acceptance_stats(db, user)
