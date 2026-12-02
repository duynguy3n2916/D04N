"""Pipeline ingest học liệu: parse -> chunk (LangChain text splitter) -> embed (LangChain Embeddings) -> lưu.
Chạy trong job nền."""
import logging
import uuid

from sqlalchemy.orm import Session

from app.config import settings
from app.core.errors import AppError
from app.models.documents import AIChunk, AIDocument
from app.services.media.object_store import get_store
from app.services.rag.chunking import split_documents
from app.services.rag.embedding import embed_batched
from app.services.rag.parsers import extract, extract_plain_text
from app.services.system import jobs

log = logging.getLogger("app.ingestion")

SLIDE_TYPES = ("pdf", "pptx")
NO_TEXT_NOTE = "Slide không có chữ (toàn ảnh): vẫn hiển thị cho học sinh, nhưng Tutor AI không đọc được nội dung."


def find_duplicate(db: Session, content_hash: str, lesson_id: str | None, class_id: str | None) -> AIDocument | None:
    q = db.query(AIDocument).filter(AIDocument.content_hash == content_hash, AIDocument.is_active.is_not(False),
                                    AIDocument.status.in_(["pending", "processing", "ready"]))
    q = q.filter(AIDocument.lesson_id == lesson_id) if lesson_id else q.filter(AIDocument.lesson_id.is_(None))
    q = q.filter(AIDocument.class_id == class_id) if class_id else q.filter(AIDocument.class_id.is_(None))
    return q.first()


def create_document(db: Session, *, title: str, source_type: str, file_path: str | None, content_hash: str,
                    course_id=None, class_id=None, lesson_id=None, uploaded_by=None,
                    replaces: AIDocument | None = None) -> AIDocument:
    doc = AIDocument(
        title=title, source_type=source_type, file_path=file_path, content_hash=content_hash,
        course_id=course_id, class_id=class_id, lesson_id=lesson_id, uploaded_by=uploaded_by,
        status="pending", is_active=True, version=(replaces.version or 1) + 1 if replaces else 1,
        replaces_id=replaces.id if replaces else None,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return doc


def _chunk_sections(sections: list[dict]) -> list[dict]:
    docs = split_documents(sections, settings.rag_chunk_size, settings.rag_chunk_overlap)
    return [{"content": d.page_content, "section": d.metadata.get("section"), "page": d.metadata.get("page")}
            for d in docs]


def index_document(db: Session, doc: AIDocument, sections: list[dict], ctx: "jobs.JobContext | None" = None) -> int:
    doc.status = "processing"
    doc.error_message = None
    db.commit()
    all_chunks = _chunk_sections(sections)
    if not all_chunks:
        if doc.source_type in SLIDE_TYPES:
            # Slide toàn ảnh (vd. xuất từ Canva/PowerPoint dạng hình): vẫn dùng được để hiển thị cho học sinh,
            # chỉ là Tutor không có chữ để trích dẫn. Không coi là lỗi.
            db.query(AIChunk).filter(AIChunk.document_id == doc.id).delete()
            doc.status = "ready"
            doc.error_message = NO_TEXT_NOTE
            _deactivate_replaced(db, doc)
            db.commit()
            return 0
        raise AppError(422, "NO_TEXT", "Không trích xuất được văn bản nào (file scan ảnh hoặc rỗng?).")
    if ctx:
        ctx.progress(0.2, f"Đã chia {len(all_chunks)} chunk, đang tạo embedding…")
    embeddings = embed_batched([c["content"] for c in all_chunks])
    db.query(AIChunk).filter(AIChunk.document_id == doc.id).delete()
    for idx, (c, emb) in enumerate(zip(all_chunks, embeddings)):
        db.add(AIChunk(document_id=doc.id, content=c["content"], chunk_index=idx, page=c.get("page"),
                       section=(c.get("section") or None) and c["section"][:500], embedding=emb))
    doc.status = "ready"
    _deactivate_replaced(db, doc)
    db.commit()
    return len(all_chunks)


def _deactivate_replaced(db: Session, doc: AIDocument) -> None:
    """Phiên bản mới sẵn sàng -> vô hiệu bản cũ."""
    if doc.replaces_id:
        old = db.get(AIDocument, doc.replaces_id)
        if old and old.id != doc.id:
            old.is_active = False


@jobs.register("ingest_document")
def ingest_document_job(ctx: "jobs.JobContext", document_id: str, text: str | None = None) -> dict:
    db = ctx.db
    doc = db.get(AIDocument, uuid.UUID(document_id))
    if doc is None:
        raise AppError(404, "NOT_FOUND", "Tài liệu không tồn tại.")
    try:
        ctx.progress(0.05, "Đang trích xuất văn bản…")
        if text is not None:
            sections = extract_plain_text(text)
        else:
            with get_store().local_path(doc.file_path) as local:
                sections = extract(local, doc.source_type)
        n = index_document(db, doc, sections, ctx)
        if doc.source_type == "pptx" and doc.file_path:
            # tạo sẵn bản PDF xem trước để học sinh thấy slide đúng thiết kế (bỏ qua nếu chưa cài LibreOffice)
            from app.services.media import slide_preview
            if slide_preview.soffice_path():
                ctx.progress(0.9, "Đang tạo bản xem trước slide…")
                try:
                    slide_preview.ensure_preview(doc.file_path)
                except Exception as e:  # noqa: BLE001 - bản xem trước không bắt buộc
                    log.warning("Tạo bản xem trước thất bại: %s", e)
    except Exception as e:
        db.rollback()
        doc = db.get(AIDocument, uuid.UUID(document_id))
        doc.status = "failed"
        doc.error_message = str(getattr(e, "detail", None) or e)[:2000]
        db.commit()
        raise
    return {"document_id": document_id, "chunks": n, "status": "ready"}


def reembed_all(db: Session) -> int:
    """Tạo lại embedding cho toàn bộ chunk (sau khi đổi model embedding)."""
    total = 0
    while True:
        rows = db.query(AIChunk).filter(AIChunk.embedding.is_(None)).limit(256).all()
        if not rows:
            break
        embs = embed_batched([r.content for r in rows])
        for r, e in zip(rows, embs):
            r.embedding = e
        db.commit()
        total += len(rows)
    return total
