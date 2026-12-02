"""Bài kiểm tra: giáo viên tự chọn câu, hoặc lấy ngẫu nhiên từ nhiều bài / cả chương; xuất đề ngẫu nhiên."""
from tests.conftest import token


def _course(client, teacher, code):
    """Khóa 1 chương, 2 bài; mỗi bài 3 câu đã duyệt (soạn thủ công). Bài 2 có một bài kiểm tra."""
    cid = client.post("/ai/courses", headers=teacher, json={"code": f"course-{code}", "title": "QP", "class_id": "lop-a"}).json()["course_id"]
    tree = client.post(f"/ai/courses/{cid}/chapters", headers=teacher, json={"title": "C1"}).json()
    ch = tree["chapters"][0]["chapter_id"]
    client.post(f"/ai/chapters/{ch}/lessons", headers=teacher, json={"code": f"{code}-b1", "title": "Bài 1"})
    tree = client.post(f"/ai/chapters/{ch}/lessons", headers=teacher, json={"code": f"{code}-b2", "title": "Bài 2"}).json()
    lessons = tree["chapters"][0]["lessons"]
    qids: dict[str, list[str]] = {}
    for ls in lessons:
        for n in range(3):
            r = client.post("/ai/questions/manual", headers=teacher, json={
                "lesson_id": ls["code"], "content": f"{ls['code']} câu {n}", "options": ["Đúng", "Sai"], "answer": "Đúng"})
            assert r.status_code == 201, r.text
            qids.setdefault(ls["code"], []).append(r.json()["item_id"])
    tree = client.post(f"/ai/lessons/{lessons[1]['lesson_id']}/items", headers=teacher,
                       json={"type": "quiz", "title": "KT", "count": 2, "pass_ratio": 0.5}).json()
    quiz = tree["chapters"][0]["lessons"][1]["items"][0]["item_id"]
    return cid, quiz, qids


def test_bank_list_has_lesson_and_chapter_titles(client, teacher):
    _, _, qids = _course(client, teacher, "qp0")
    rows = [r for r in client.get("/ai/teacher/question-bank", headers=teacher).json() if r["lesson_id"] == "qp0-b1"]
    assert len(rows) == 3
    assert rows[0]["lesson_title"] == "Bài 1" and rows[0]["chapter_title"] == "C1" and rows[0]["course_title"] == "QP"


def test_manual_quiz_uses_exactly_picked_questions(client, teacher):
    _, quiz, qids = _course(client, teacher, "qp1")
    picked = [qids["qp1-b1"][0], qids["qp1-b2"][2], qids["qp1-b2"][1]]
    r = client.patch(f"/ai/items/{quiz}", headers=teacher, json={"pick_mode": "manual", "question_ids": picked})
    assert r.status_code == 200, r.text
    item = r.json()["chapters"][0]["lessons"][1]["items"][0]
    assert item["meta"]["pick_mode"] == "manual" and item["meta"]["count"] == 3

    detail = client.get(f"/ai/learn/items/{quiz}", headers=teacher).json()["quiz"]
    assert detail["pick_mode"] == "manual" and detail["count"] == 3 and detail["available"] == 3
    sv = token(client, "sv-qp1", "student", ["lop-a"])
    start = client.post(f"/ai/learn/items/{quiz}/quiz/start", headers=sv).json()
    assert sorted(q["question_id"] for q in start["questions"]) == sorted(picked)


def test_manual_quiz_rejects_bad_picks(client, teacher):
    _, quiz, qids = _course(client, teacher, "qp2")
    _, _, other = _course(client, teacher, "qp2x")
    r = client.patch(f"/ai/items/{quiz}", headers=teacher, json={"pick_mode": "manual", "question_ids": []})
    assert r.status_code == 400 and r.json()["error"]["code"] == "NO_QUESTIONS_PICKED"
    r = client.patch(f"/ai/items/{quiz}", headers=teacher, json={"pick_mode": "manual", "question_ids": [other["qp2x-b1"][0]]})
    assert r.status_code == 400 and r.json()["error"]["code"] == "QUESTION_OTHER_COURSE"
    client.patch(f"/ai/question-bank/{qids['qp2-b1'][0]}", headers=teacher, json={"status": "rejected"})
    r = client.patch(f"/ai/items/{quiz}", headers=teacher, json={"pick_mode": "manual", "question_ids": [qids["qp2-b1"][0]]})
    assert r.status_code == 400 and r.json()["error"]["code"] == "QUESTION_NOT_APPROVED"


def test_random_quiz_from_whole_chapter(client, teacher):
    _, quiz, qids = _course(client, teacher, "qp3")
    # mặc định: chỉ ngân hàng của bài chứa bài kiểm tra
    assert client.get(f"/ai/learn/items/{quiz}", headers=teacher).json()["quiz"]["available"] == 3
    r = client.patch(f"/ai/items/{quiz}", headers=teacher,
                     json={"pick_mode": "random", "source_lessons": ["qp3-b1", "qp3-b2"], "count": 5})
    assert r.status_code == 200, r.text
    detail = client.get(f"/ai/learn/items/{quiz}", headers=teacher).json()["quiz"]
    assert detail["pick_mode"] == "random" and detail["available"] == 6 and detail["count"] == 5
    sv = token(client, "sv-qp3", "student", ["lop-a"])
    start = client.post(f"/ai/learn/items/{quiz}/quiz/start", headers=sv).json()
    got = {q["question_id"] for q in start["questions"]}
    assert len(got) == 5 and got <= set(qids["qp3-b1"] + qids["qp3-b2"])

    r = client.patch(f"/ai/items/{quiz}", headers=teacher, json={"pick_mode": "random", "source_lessons": ["khong-co"]})
    assert r.status_code == 400 and r.json()["error"]["code"] == "INVALID_SOURCE_LESSON"
    # chuyển từ tự chọn về ngẫu nhiên với [] = lại chỉ bài hiện tại
    client.patch(f"/ai/items/{quiz}", headers=teacher, json={"pick_mode": "manual", "question_ids": [qids["qp3-b1"][0]]})
    client.patch(f"/ai/items/{quiz}", headers=teacher, json={"pick_mode": "random", "source_lessons": [], "count": 2})
    detail = client.get(f"/ai/learn/items/{quiz}", headers=teacher).json()["quiz"]
    assert detail["pick_mode"] == "random" and detail["available"] == 3 and detail["count"] == 2


def test_export_random_pick_across_lessons(client, teacher):
    _, _, qids = _course(client, teacher, "qp4")
    r = client.get("/ai/teacher/question-bank/export?lesson_id=qp4-b1,qp4-b2&pick=4&format=html&answers=false", headers=teacher)
    assert r.status_code == 200
    html = r.text
    assert sum(html.count(f"qp4-b{b} câu {n}") for b in (1, 2) for n in range(3)) == 4
    r = client.get("/ai/teacher/question-bank/export?lesson_id=qp4-b1&pick=9&format=html", headers=teacher)
    assert r.status_code == 400 and r.json()["error"]["code"] == "NOT_ENOUGH_QUESTIONS"


def test_manual_question_types(client, teacher):
    _course(client, teacher, "qp9")
    tf = client.post("/ai/questions/manual", headers=teacher, json={
        "lesson_id": "qp9-b1", "content": "Java có đa kế thừa lớp?", "type": "true_false", "answer": "Sai"})
    assert tf.status_code == 201, tf.text
    sa = client.post("/ai/questions/manual", headers=teacher, json={
        "lesson_id": "qp9-b1", "content": "Đóng gói là gì?", "type": "short_answer", "answer": "Ẩn dữ liệu sau phương thức"})
    assert sa.status_code == 201, sa.text
    bad = client.post("/ai/questions/manual", headers=teacher, json={
        "lesson_id": "qp9-b1", "content": "x?", "type": "multiple_choice", "options": ["A", "B"], "answer": "C"})
    assert bad.status_code in (400, 422)
    rows = {r["item_id"]: r for r in client.get("/ai/teacher/question-bank", headers=teacher).json()}
    assert rows[tf.json()["item_id"]]["type"] == "true_false"
    assert rows[tf.json()["item_id"]]["options"] == ["Đúng", "Sai"]
    assert rows[sa.json()["item_id"]]["type"] == "short_answer"
    assert not rows[sa.json()["item_id"]]["options"]
