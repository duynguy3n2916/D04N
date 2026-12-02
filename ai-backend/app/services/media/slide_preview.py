"""Chuyển PPTX sang PDF bằng LibreOffice để học sinh xem slide đúng thiết kế gốc (màu nền, ảnh, bố cục).

Trước đây PPTX chỉ hiển thị phần chữ trích ra từ từng slide nên trông khác hẳn file gốc.
Bản PDF xem trước được lưu cạnh file gốc trong kho, khóa ``<khóa file gốc>.preview.pdf``, không cần thêm cột DB.
Máy không cài LibreOffice thì bỏ qua: giao diện tự quay về chế độ hiển thị chữ như cũ.
"""
import glob
import logging
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

from app.services.media.object_store import get_store

log = logging.getLogger("app.slide_preview")
_lock = threading.Lock()  # LibreOffice không chạy song song tốt trên cùng một profile

_WINDOWS_PATHS = (r"C:\Program Files\LibreOffice\program\soffice.exe",
                  r"C:\Program Files (x86)\LibreOffice\program\soffice.exe")


def soffice_path() -> str | None:
    env = os.environ.get("SOFFICE_PATH")
    if env and Path(env).exists():
        return env
    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found
    for p in [*_WINDOWS_PATHS, *glob.glob("/Applications/LibreOffice.app/Contents/MacOS/soffice")]:
        if Path(p).exists():
            return p
    return None


def preview_key(file_path: str) -> str:
    return f"{file_path}.preview.pdf"


def has_preview(file_path: str | None) -> bool:
    if not file_path:
        return False
    try:
        return get_store().exists(preview_key(file_path))
    except Exception:
        return False


def can_preview(source_type: str | None, file_path: str | None) -> bool:
    """PPTX có (hoặc tạo được) bản PDF xem trước."""
    return source_type == "pptx" and bool(file_path) and (has_preview(file_path) or soffice_path() is not None)


def ensure_preview(file_path: str, timeout: int = 180) -> str | None:
    """Tạo bản PDF xem trước nếu chưa có. Trả về khóa PDF, hoặc None nếu không chuyển được."""
    key = preview_key(file_path)
    store = get_store()
    if store.exists(key):
        return key
    exe = soffice_path()
    if not exe:
        return None
    with _lock:
        if store.exists(key):
            return key
        with tempfile.TemporaryDirectory() as work, store.local_path(file_path) as src:
            local = Path(work) / ("slides" + Path(file_path).suffix)
            shutil.copyfile(src, local)
            profile = Path(work, "lo-profile").as_uri()
            cmd = [exe, f"-env:UserInstallation={profile}", "--headless", "--norestore",
                   "--convert-to", "pdf", "--outdir", work, str(local)]
            try:
                subprocess.run(cmd, check=True, timeout=timeout, capture_output=True)
            except Exception as e:  # noqa: BLE001 - chỉ là bản xem trước
                log.warning("Không chuyển được PPTX sang PDF: %s", e)
                return None
            out = Path(work) / "slides.pdf"
            if not out.exists() or out.stat().st_size == 0:
                log.warning("LibreOffice không tạo ra file PDF cho %s", file_path)
                return None
            store.put_file(key, str(out))
    return key
