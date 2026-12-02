import { useRef, useState, type FormEvent } from 'react';
import { PageHeader } from '../../components/AppShell';
import { Icon } from '../../components/Icon';
import { PasswordInput } from '../../components/PasswordInput';
import { Badge, Button, confirmDialog, Empty, ErrorBox, Field, IconButton, Modal, Spinner, useToast } from '../../components/ui';
import { api, errorText, type ClassInfo, type Role } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Avatar } from '../../components/Social';
import { FilterPills, PillSelect, SearchBox, StatusTag, Toolbar } from '../../components/Manage';
import { Pager, usePaged } from '../../components/Pager';
import { useAsync } from '../../lib/hooks';
import { Select } from '../../components/Select';

interface UserRow {
  user_id: string; name: string; display_name: string | null; email: string | null; role: Role; class_ids: string[];
  must_change_password: boolean; has_password: boolean; is_active: boolean; last_login_at: string | null; created_at: string | null;
}
interface ImportResult { created: { row: number; user_id: string; name: string | null; class_ids: string[]; password: string | null; temporary: boolean }[]; errors: { row: number; username: string; error: string }[]; total_rows: number }

const ROLE_LABEL: Record<Role, string> = { student: 'Học sinh', teacher: 'Giáo viên', admin: 'Quản trị' };
const ROLE_TONE: Record<Role, 'gray' | 'blue' | 'yellow'> = { student: 'gray', teacher: 'blue', admin: 'yellow' };

function copy(text: string, toast: (t: string, tone?: any) => void) {
  navigator.clipboard?.writeText(text).then(() => toast('Đã sao chép', 'success'), () => toast('Không sao chép được, hãy bôi đen để chép', 'error'));
}

/** Quản lý người dùng & lớp: admin toàn quyền; giáo viên quản lý học sinh và lớp của mình. */
export function Users() {
  const { user } = useAuth();
  const admin = user?.role === 'admin';
  // '' = lưới thẻ lớp; ALL = mọi tài khoản; còn lại = mã lớp đang mở
  const [open, setOpenState] = useState(() => { try { return sessionStorage.getItem('mam.users.class') || ''; } catch { return ''; } });
  const setOpen = (v: string) => { setOpenState(v); try { sessionStorage.setItem('mam.users.class', v); } catch { /* bỏ qua */ } };
  const classes = useAsync((s) => api<ClassInfo[]>('/ai/classes', { signal: s }), [], 'classes');
  const [createClass, setCreateClass] = useState(false);
  const [rename, setRename] = useState<ClassInfo | null>(null);

  const toast = useToast();
  const list = classes.data || [];
  const cur = list.find((c) => c.class_id === open);
  const patch = async (c: ClassInfo, body: object, msg: string) => {
    try { await api(`/ai/classes/${encodeURIComponent(c.class_id)}`, { method: 'PATCH', json: body }); classes.reload(); toast(msg, 'success'); }
    catch (e) { toast(errorText(e), 'error'); }
  };
  const removeClass = async (c: ClassInfo) => {
    if (!await confirmDialog(`Xóa lớp “${c.name}”? Học sinh vẫn giữ tài khoản nhưng bị gỡ khỏi lớp, khóa học bỏ liên kết với lớp, các bài trên diễn đàn của lớp bị xóa. Không hoàn tác được.`,
      { title: 'Xóa lớp', okLabel: 'Xóa lớp', danger: true })) return;
    try { await api(`/ai/classes/${encodeURIComponent(c.class_id)}`, { method: 'DELETE' }); setOpen(''); classes.reload(); toast(`Đã xóa lớp ${c.name}`, 'success'); }
    catch (e) { toast(errorText(e), 'error'); }
  };
  const rotate = async (c: ClassInfo) => { if (await confirmDialog('Tạo mã vào lớp mới? Mã cũ sẽ không dùng được nữa.')) patch(c, { rotate_code: true }, 'Đã đổi mã vào lớp'); };
  const title = admin ? 'Người dùng & lớp' : 'Học sinh & lớp';
  const inside = open === ALL || !!cur;

  return (
    <>
      <PageHeader title={title}
        sub={admin ? 'Tạo tài khoản, phân quyền, cấp lại mật khẩu, quản lý lớp học.' : 'Chọn một lớp để thêm học sinh, chia sẻ mã vào lớp, cấp lại mật khẩu khi học sinh quên.'}
        actions={<Button icon="plus" onClick={() => setCreateClass(true)}>Tạo lớp</Button>} />
      {inside && (
        <nav className="cs-crumbs" aria-label="Vị trí">
          <button type="button" onClick={() => setOpen('')}>{title}</button>
          <Icon name="chevronRight" size={14} /><span>{cur ? cur.name : admin ? 'Tất cả tài khoản' : 'Tất cả học sinh'}</span>
        </nav>
      )}
      {!inside && (
        <>
          {classes.loading && !classes.data && <Spinner />}
          {classes.error && <ErrorBox message={classes.error} onRetry={classes.reload} />}
          <div className="course-grid">
            {list.map((c) => (
              <div key={c.class_id} role="button" tabIndex={0} className={`course-card class-card ${c.is_active ? '' : 'class-card-closed'}`}
                onClick={() => setOpen(c.class_id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(c.class_id); }}>
                <span className="course-card-body">
                  <span className="class-card-top">
                    <span className="oc-kicker">{c.class_id}{c.is_active ? '' : ' · đã đóng'}</span>
                    <IconButton icon="edit" label="Đổi tên lớp" onClick={() => setRename(c)} />
                  </span>
                  <strong>{c.name}</strong>
                  <span className="class-card-count"><b>{c.students ?? 0}</b> học sinh</span>
                  <span className="course-card-foot" onClick={(e) => e.stopPropagation()}>
                    <span className="class-card-code" title="Mã vào lớp">
                      <span className="code-chip">{c.join_code}</span>
                      <IconButton icon="copy" label="Sao chép mã vào lớp" onClick={() => copy(c.join_code || '', toast)} />
                    </span>
                    <Icon name="chevronRight" />
                  </span>
                </span>
              </div>
            ))}
            {classes.data && (
              <div role="button" tabIndex={0} className="course-card class-card class-card-all" onClick={() => setOpen(ALL)} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(ALL); }}>
                <span className="course-card-body">
                  <span className="oc-kicker">{admin ? 'Mọi vai trò' : 'Mọi lớp'}</span>
                  <strong>{admin ? 'Tất cả tài khoản' : 'Tất cả học sinh'}</strong>
                  <span className="muted small">Xem cả tài khoản chưa thuộc lớp nào.</span>
                  <span className="course-card-foot"><span /><Icon name="chevronRight" /></span>
                </span>
              </div>
            )}
          </div>
          {classes.data && !list.length && (
            <div className="card class-empty">
              <Icon name="school" size={28} />
              <div className="grow"><strong>Chưa có lớp nào</strong><p className="muted small">Tạo lớp đầu tiên, rồi thêm học sinh hoặc đưa mã vào lớp cho học sinh tự tham gia.</p></div>
              <Button icon="plus" onClick={() => setCreateClass(true)}>Tạo lớp</Button>
            </div>
          )}
        </>
      )}
      {cur && (
        <section className="card class-banner">
          <div className="grow" style={{ minWidth: 0 }}>
            <span className="oc-kicker">{cur.class_id}</span>
            <h2>{cur.name}</h2>
            <p className="muted">{cur.students ?? 0} học sinh · {cur.teachers ?? 0} giáo viên{cur.is_active ? '' : ' · lớp đã đóng'}</p>
            <div className="row" style={{ gap: 6, marginTop: 6 }}>
              <Button size="sm" variant="ghost" icon="edit" onClick={() => setRename(cur)}>Đổi tên</Button>
              <Button size="sm" variant="ghost" icon={cur.is_active ? 'lock' : 'check'} onClick={() => patch(cur, { is_active: !cur.is_active }, cur.is_active ? 'Đã đóng lớp' : 'Đã mở lại lớp')}>
                {cur.is_active ? 'Đóng lớp' : 'Mở lại lớp'}
              </Button>
              <Button size="sm" variant="danger-ghost" icon="trash" onClick={() => removeClass(cur)}>Xóa lớp</Button>
            </div>
          </div>
          <div className="join-code">
            <span className="oc-kicker">Mã vào lớp</span>
            <strong>{cur.join_code}</strong>
            <div className="row" style={{ gap: 6 }}>
              <Button size="sm" icon="copy" onClick={() => copy(cur.join_code || '', toast)}>Sao chép</Button>
              <Button size="sm" variant="ghost" icon="refresh" onClick={() => rotate(cur)}>Đổi mã</Button>
            </div>
          </div>
        </section>
      )}
      {inside && <UsersTab classes={list} classFilter={cur ? cur.class_id : ''} onCreateClass={() => setCreateClass(true)} />}
      {createClass && <ClassDialog onClose={() => setCreateClass(false)} onSaved={() => { setCreateClass(false); classes.reload(); toast('Đã tạo lớp', 'success'); }} />}
      {rename && <ClassDialog cls={rename} onClose={() => setRename(null)} onSaved={() => { setRename(null); classes.reload(); }} />}
    </>
  );
}
const ALL = '__all__';

// ---------------------------------------------------------------- Tài khoản

function UsersTab({ classes, classFilter, onCreateClass }: { classes: ClassInfo[]; classFilter: string; onCreateClass: () => void }) {
  const { user } = useAuth();
  const admin = user?.role === 'admin';
  const toast = useToast();
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const params = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(role && { role }), ...(classFilter && { class_id: classFilter }), ...(status && { active: status }) });
  const list = useAsync((s) => api<UserRow[]>(`/ai/users?${params}`, { signal: s }), [params.toString()], `teach/users?${params}`);
  const paged = usePaged(list.data || [], 20, params.toString());
  const [edit, setEdit] = useState<UserRow | 'new' | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [secret, setSecret] = useState<{ user: string; password: string; title: string } | null>(null);

  const reset = async (u: UserRow) => {
    if (!await confirmDialog(`Cấp mật khẩu tạm mới cho ${u.name}? Mật khẩu cũ và mọi phiên đăng nhập của tài khoản này sẽ mất hiệu lực.`)) return;
    try {
      const r = await api<{ temporary_password: string }>(`/ai/users/${encodeURIComponent(u.user_id)}/reset-password`, { method: 'POST' });
      setSecret({ user: u.user_id, password: r.temporary_password, title: 'Mật khẩu tạm mới' }); list.reload();
    } catch (e) { toast(errorText(e), 'error'); }
  };
  const toggleActive = async (u: UserRow) => {
    if (u.is_active && !await confirmDialog(`Khóa tài khoản ${u.name}? Người này sẽ bị đăng xuất và không đăng nhập được nữa.`, { danger: true, okLabel: 'Khóa' })) return;
    try { await api(`/ai/users/${encodeURIComponent(u.user_id)}`, { method: 'PATCH', json: { is_active: !u.is_active } }); list.reload(); }
    catch (e) { toast(errorText(e), 'error'); }
  };

  const noClass = !admin && classes.length === 0;
  return (
    <>
      <Toolbar>
        <SearchBox value={q} onChange={setQ} placeholder="Tìm tên, tên đăng nhập, email…" />
        {admin && (
          <PillSelect label="Vai trò" value={role} onChange={setRole}>
            <option value="">Mọi vai trò</option><option value="student">Học sinh</option><option value="teacher">Giáo viên</option><option value="admin">Quản trị</option>
          </PillSelect>
        )}
        <FilterPills label="Trạng thái" value={status} onChange={setStatus}
          options={[{ id: '', label: 'Tất cả' }, { id: 'true', label: 'Đang hoạt động' }, { id: 'false', label: 'Đã khóa' }]} />
        <span className="grow" />
        <Button variant="ghost" icon="upload" disabled={noClass} title={noClass ? 'Tạo lớp trước rồi mới thêm học sinh' : undefined} onClick={() => setImportOpen(true)}>Nhập từ CSV</Button>
        <Button icon="plus" disabled={noClass} title={noClass ? 'Tạo lớp trước rồi mới thêm học sinh' : undefined} onClick={() => setEdit('new')}>{admin ? 'Thêm tài khoản' : 'Thêm học sinh'}</Button>
      </Toolbar>
      {noClass && (
        <div className="notice row" style={{ marginBottom: 14, justifyContent: 'space-between', gap: 12 }}>
          <span>Bạn chưa có lớp nào. Bấm “Tạo lớp” để tạo lớp đầu tiên, rồi thêm học sinh vào lớp.</span>
          <Button size="sm" icon="plus" onClick={onCreateClass}>Tạo lớp</Button>
        </div>
      )}
      {list.loading && !list.data && <Spinner />}
      {list.error && <ErrorBox message={list.error} onRetry={list.reload} />}
      {list.data && !list.data.length && <Empty title="Không có tài khoản nào khớp" />}
      {!!list.data?.length && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Người dùng</th><th>Vai trò</th><th>Lớp</th><th>Đăng nhập gần nhất</th><th>Trạng thái</th><th /></tr></thead>
            <tbody>
              {paged.items.map((u) => (
                <tr key={u.user_id} className={u.is_active ? '' : 'row-dim'}>
                  <td className="td-main"><span className="doc-cell"><Avatar name={u.name} id={u.user_id} size={34} /><span style={{ minWidth: 0 }}><strong>{u.name}</strong><span className="td-sub">@{u.user_id}{u.email ? ` · ${u.email}` : ''}</span></span></span></td>
                  <td><Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge></td>
                  <td className="td-num">{u.class_ids.join(', ') || '—'}</td>
                  <td><span className="td-sub">{u.last_login_at ? new Date(u.last_login_at).toLocaleString('vi-VN') : 'Chưa đăng nhập'}</span></td>
                  <td>
                    {!u.is_active ? <StatusTag tone="bad">Đã khóa</StatusTag> : u.must_change_password ? <StatusTag tone="wait">Chờ đổi mật khẩu</StatusTag> : <StatusTag tone="ok">Hoạt động</StatusTag>}
                  </td>
                  <td className="td-actions">
                    <IconButton icon="edit" label="Sửa" onClick={() => setEdit(u)} />
                    {u.user_id !== user?.user_id && <IconButton icon="key" label="Cấp lại mật khẩu" onClick={() => reset(u)} />}
                    {u.user_id !== user?.user_id && <IconButton icon={u.is_active ? 'lock' : 'check'} label={u.is_active ? 'Khóa tài khoản' : 'Mở khóa tài khoản'} onClick={() => toggleActive(u)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager {...paged} unit="tài khoản" />
      {edit && <UserDialog row={edit === 'new' ? null : edit} classes={classes} defaultClass={classFilter} onClose={() => setEdit(null)}
        onSaved={(pw, uid) => { setEdit(null); list.reload(); if (pw) setSecret({ user: uid, password: pw, title: 'Đã tạo tài khoản' }); else toast('Đã lưu', 'success'); }} />}
      {importOpen && <ImportDialog classes={classes} defaultClass={classFilter} onClose={() => { setImportOpen(false); list.reload(); }} />}
      {secret && (
        <Modal open onClose={() => setSecret(null)} title={secret.title}>
          <div className="modal-body">
            <p style={{ fontWeight: 600 }}>Gửi thông tin này cho người dùng. Mật khẩu chỉ hiện <b>một lần</b>; họ sẽ phải đổi mật khẩu ở lần đăng nhập đầu.</p>
            <div className="col" style={{ gap: 6 }}>
              <span className="muted small" style={{ fontWeight: 600 }}>Tên đăng nhập</span><div className="secret">{secret.user}</div>
              <span className="muted small" style={{ fontWeight: 600 }}>Mật khẩu tạm</span><div className="secret">{secret.password}</div>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="ghost" icon="copy" onClick={() => copy(`Tên đăng nhập: ${secret.user}\nMật khẩu tạm: ${secret.password}`, toast)}>Sao chép</Button>
              <Button onClick={() => setSecret(null)}>Xong</Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

function ClassPicker({ classes, value, onChange }: { classes: ClassInfo[]; value: string[]; onChange: (v: string[]) => void }) {
  if (!classes.length) return <p className="muted small">Chưa có lớp nào.</p>;
  return (
    <div className="row" style={{ gap: '6px 16px' }} role="group" aria-label="Lớp">
      {classes.map((c) => (
        <label key={c.class_id} className="check">
          <input type="checkbox" checked={value.includes(c.class_id)}
            onChange={(e) => onChange(e.target.checked ? [...value, c.class_id] : value.filter((x) => x !== c.class_id))} />
          {c.class_id}<span className="muted small">{c.name !== c.class_id ? ` · ${c.name}` : ''}</span>
        </label>
      ))}
    </div>
  );
}

function UserDialog({ row, classes, defaultClass, onClose, onSaved }: {
  row: UserRow | null; classes: ClassInfo[]; defaultClass: string; onClose: () => void; onSaved: (tempPassword: string | null, userId: string) => void;
}) {
  const { user } = useAuth();
  const admin = user?.role === 'admin';
  const [f, setF] = useState({
    username: row?.user_id || '', display_name: row?.display_name || '', email: row?.email || '', role: (row?.role || 'student') as Role,
    class_ids: row ? row.class_ids.filter((c) => admin || classes.some((x) => x.class_id === c)) : (defaultClass ? [defaultClass] : classes.length === 1 ? [classes[0].class_id] : []),
    password: '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const valid = (row || /^[a-z0-9][a-z0-9._-]{2,63}$/.test(f.username.trim().toLowerCase())) && (admin || f.class_ids.length > 0);

  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (row) {
        await api(`/ai/users/${encodeURIComponent(row.user_id)}`, { method: 'PATCH', json: {
          display_name: f.display_name, email: f.email, class_ids: f.class_ids, ...(admin && { role: f.role }) } });
        onSaved(null, row.user_id);
      } else {
        const r = await api<{ temporary_password: string | null; user: UserRow }>('/ai/users', { json: {
          username: f.username.trim().toLowerCase(), display_name: f.display_name, email: f.email || null, role: f.role,
          class_ids: f.class_ids, password: f.password || null } });
        onSaved(r.temporary_password || (f.password ? f.password : null), r.user.user_id);
      }
    } catch (e2) { setErr(errorText(e2)); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={row ? `Sửa ${row.name}` : admin ? 'Thêm tài khoản' : 'Thêm học sinh'} dismissable={!busy}>
      <form className="modal-body" onSubmit={save}>
        <div className="form-grid">
          <Field label="Tên đăng nhập" hint={row ? 'Không đổi được' : 'Chữ thường không dấu, số, . _ -  (vd: mã học sinh)'}>
            <input value={f.username} disabled={!!row} onChange={(e) => setF({ ...f, username: e.target.value })} autoCapitalize="none" spellCheck={false} />
          </Field>
          <Field label="Họ và tên"><input value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></Field>
        </div>
        <div className="form-grid">
          <Field label="Email (tùy chọn)"><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          {admin && (
            <Field label="Vai trò">
              <Select value={f.role} disabled={row?.user_id === user?.user_id} onChange={(v) => setF({ ...f, role: v as Role })}>
                <option value="student">Học sinh</option><option value="teacher">Giáo viên</option><option value="admin">Quản trị</option>
              </Select>
            </Field>
          )}
        </div>
        <fieldset style={{ border: 'none', padding: 0, margin: 0 }} className="col">
          <legend className="field-label" style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>{f.role === 'teacher' ? 'Lớp dạy' : 'Lớp'}</legend>
          <ClassPicker classes={classes} value={f.class_ids} onChange={(v) => setF({ ...f, class_ids: v })} />
        </fieldset>
        {!row && (
          <Field label="Mật khẩu (tùy chọn)" hint="Để trống: hệ thống tạo mật khẩu tạm. Dù đặt hay không, người dùng sẽ phải đổi ở lần đăng nhập đầu.">
            <PasswordInput value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
          </Field>
        )}
        {err && <ErrorBox message={err} />}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="submit" loading={busy} disabled={!valid}>{row ? 'Lưu' : 'Tạo tài khoản'}</Button>
        </div>
      </form>
    </Modal>
  );
}

const SAMPLE_CSV = 'username,display_name,class_ids,email\nhs001,Nguyễn Văn An,CS101,an@example.com\nhs002,Trần Thị Bình,CS101,\n';

function ImportDialog({ classes, defaultClass, onClose }: { classes: ClassInfo[]; defaultClass: string; onClose: () => void }) {
  const { user } = useAuth();
  const [text, setText] = useState('');
  const [cls, setCls] = useState(defaultClass || (classes.length === 1 ? classes[0].class_id : ''));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<ImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const run = async () => {
    setBusy(true); setErr(null);
    try { setRes(await api<ImportResult>('/ai/users/import', { json: { csv: text, default_class_id: cls || null } })); }
    catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const download = () => {
    if (!res) return;
    const lines = ['username,display_name,class_ids,password', ...res.created.map((c) => [c.user_id, c.name || '', c.class_ids.join(';'), c.temporary ? c.password || '' : '(đã đặt)'].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `tai-khoan-${cls || 'moi'}.csv`; a.click();
  };

  return (
    <Modal open onClose={onClose} title="Nhập danh sách từ CSV" wide dismissable={!busy}>
      <div className="modal-body">
        {!res ? (
          <>
            <p className="small" style={{ fontWeight: 600 }}>
              Dòng đầu là tên cột: <code>username</code> (bắt buộc — có thể đặt là <code>mssv</code> / <code>ten_dang_nhap</code>), <code>display_name</code> (<code>ho_ten</code>),
              <code> class_ids</code> (<code>lop</code>, nhiều lớp cách nhau bằng dấu ;), <code>email</code>{user?.role === 'admin' ? <>, <code>role</code></> : null}, <code>password</code>.
              Thiếu mật khẩu thì hệ thống tạo mật khẩu tạm. Xuất từ Excel bằng “CSV UTF-8”.
            </p>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} />
              <Button variant="ghost" icon="upload" onClick={() => fileRef.current?.click()}>Chọn file CSV</Button>
              <Button variant="ghost" onClick={() => setText(SAMPLE_CSV)}>Dùng mẫu</Button>
              <span style={{ flex: 1 }} />
              <Field label="Lớp mặc định (dòng không ghi lớp)">
                <Select value={cls} onChange={(v) => setCls(v)}>
                  <option value="">— Không —</option>
                  {classes.map((c) => <option key={c.class_id} value={c.class_id}>{c.class_id} · {c.name}</option>)}
                </Select>
              </Field>
            </div>
            <textarea className="input" style={{ minHeight: 220, fontFamily: 'var(--mono)', fontSize: 13 }} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={SAMPLE_CSV} aria-label="Nội dung CSV" />
            {err && <ErrorBox message={err} />}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="ghost" onClick={onClose} disabled={busy}>Hủy</Button>
              <Button icon="upload" loading={busy} disabled={!text.trim()} onClick={run}>Nhập</Button>
            </div>
          </>
        ) : (
          <>
            <div className="stat-tiles">
              <div className="tile"><strong style={{ color: 'var(--green)' }}>{res.created.length}</strong><span>Tài khoản đã tạo</span></div>
              <div className="tile"><strong style={{ color: res.errors.length ? 'var(--red)' : undefined }}>{res.errors.length}</strong><span>Dòng lỗi</span></div>
            </div>
            {!!res.created.length && (
              <div className="notice">Mật khẩu tạm chỉ hiện lần này. Hãy <b>tải danh sách</b> và gửi cho học sinh trước khi đóng.</div>
            )}
            {!!res.created.length && (
              <div className="table-wrap" style={{ maxHeight: 280, overflow: 'auto' }}>
                <table className="table">
                  <thead><tr><th>Dòng</th><th>Tên đăng nhập</th><th>Họ tên</th><th>Lớp</th><th>Mật khẩu tạm</th></tr></thead>
                  <tbody>{res.created.map((c) => (
                    <tr key={c.user_id}><td>{c.row}</td><td className="mono">{c.user_id}</td><td>{c.name}</td><td>{c.class_ids.join(', ')}</td>
                      <td className="mono">{c.temporary ? c.password : <span className="muted">(đặt trong file)</span>}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {!!res.errors.length && (
              <div className="col" style={{ gap: 4 }}>
                <strong>Dòng bị bỏ qua</strong>
                {res.errors.map((e) => <span key={e.row} className="small" style={{ color: 'var(--red-text)', fontWeight: 600 }}>Dòng {e.row}{e.username ? ` (${e.username})` : ''}: {e.error}</span>)}
              </div>
            )}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              {!!res.created.length && <Button variant="blue" icon="arrowDown" onClick={download}>Tải danh sách (CSV)</Button>}
              <Button variant="ghost" onClick={() => { setRes(null); setText(''); }}>Nhập tiếp</Button>
              <Button onClick={async () => { if (!res.created.length || await confirmDialog('Đã lưu danh sách mật khẩu chưa? Đóng lại sẽ không xem được nữa.')) onClose(); }}>Xong</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

function ClassDialog({ cls, onClose, onSaved }: { cls?: ClassInfo; onClose: () => void; onSaved: () => void }) {
  const { refresh } = useAuth();
  const [id, setId] = useState(cls?.class_id || '');
  const [name, setName] = useState(cls?.name || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (cls) await api(`/ai/classes/${encodeURIComponent(cls.class_id)}`, { method: 'PATCH', json: { name } });
      else { await api('/ai/classes', { json: { class_id: id.trim(), name } }); await refresh(); }
      onSaved();
    } catch (e2) { setErr(errorText(e2)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={cls ? 'Đổi tên lớp' : 'Tạo lớp'} dismissable={!busy}>
      <form className="modal-body" onSubmit={save}>
        <Field label="Mã lớp" hint={cls ? 'Không đổi được' : 'Ngắn gọn, không dấu. Ví dụ: CS101, 12A1-2026'}>
          <input value={id} disabled={!!cls} onChange={(e) => setId(e.target.value)} autoFocus={!cls} />
        </Field>
        <Field label="Tên lớp"><input value={name} onChange={(e) => setName(e.target.value)} autoFocus={!!cls} placeholder="Ví dụ: Lập trình hướng đối tượng - K66" /></Field>
        {err && <ErrorBox message={err} />}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Hủy</Button>
          <Button type="submit" loading={busy} disabled={!id.trim()}>{cls ? 'Lưu' : 'Tạo lớp'}</Button>
        </div>
      </form>
    </Modal>
  );
}

